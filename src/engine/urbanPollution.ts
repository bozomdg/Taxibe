/**
 * Pollution dynamique : registre spatial des déchets/flaques, vent, particules (échappement,
 * poussière de latérite, éclaboussures, feux), sachets plastiques et réactions des piétons.
 * Tout est préalloué : aucune allocation dans les mises à jour.
 */
import * as THREE from 'three';
import type { ArticulatedPersonRig } from './malagasyCharacters';
import { type Quartier, quartierAt, type TanaSectors } from './tanaGeo';
import type { RoadQuery } from './vehiclePhysics';

// ---------------------------------------------------------------------------
// Registre spatial
// ---------------------------------------------------------------------------
export interface TrashZone {
  x: number;
  z: number;
  radius: number;
  type: 'trash' | 'puddle';
  /** décalage latéral signé par rapport à l'axe de la route */
  off: number;
}

export interface SmokeSource {
  x: number;
  y: number;
  z: number;
}

/** Premier index dont z >= zMin (liste triée par z). */
export function firstFrom(list: { z: number }[], zMin: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].z < zMin) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ---------------------------------------------------------------------------
// Vent
// ---------------------------------------------------------------------------
export interface Wind {
  x: number;
  z: number;
  gust: number;
}

/** Vent lent + rafales + turbulence locale. `strength` = weather.state.wind (0,5 à 11). */
export function sampleWind(t: number, strength: number, x: number, z: number, out: Wind): Wind {
  const a = 0.9 + Math.sin(t * 0.031) * 0.8 + Math.sin(t * 0.0113) * 0.6;
  const gust = Math.max(0, Math.sin(t * 0.37) * Math.sin(t * 0.23 + 1.3) + Math.sin(t * 0.91) * 0.3);
  const speed = (0.35 + strength * 0.22) * (1 + gust * 1.6);
  const turb = speed * 0.35;
  out.x = Math.sin(a) * speed + Math.sin(t * 2.3 + x * 0.7 + z * 0.31) * turb;
  out.z = Math.cos(a) * speed + Math.cos(t * 1.7 + x * 0.43 - z * 0.53) * turb;
  out.gust = gust;
  return out;
}

// ---------------------------------------------------------------------------
// Particules : un seul THREE.Points, pool circulaire fixe
// ---------------------------------------------------------------------------
const MAX_FX = 1500;
const HAZARDS = 40;

function puffTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d')!;
  // amas de taches douces : silhouette irrégulière, jamais un disque net
  for (let i = 0; i < 14; i++) {
    const a = i * 2.4;
    const r = i === 0 ? 0 : 5 + ((i * 7) % 11);
    const x = 32 + Math.cos(a) * r;
    const y = 32 + Math.sin(a) * r;
    const rad = i === 0 ? 20 : 8 + ((i * 5) % 9);
    const g = c.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(255,255,255,0.42)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(cv);
}

export class FxPool {
  readonly points: THREE.Points;
  readonly pos = new Float32Array(MAX_FX * 3);
  private col = new Float32Array(MAX_FX * 3);
  private size = new Float32Array(MAX_FX);
  private alpha = new Float32Array(MAX_FX);
  private rot = new Float32Array(MAX_FX);
  private vel = new Float32Array(MAX_FX * 3);
  readonly life = new Float32Array(MAX_FX);
  private max = new Float32Array(MAX_FX);
  private s0 = new Float32Array(MAX_FX);
  private s1 = new Float32Array(MAX_FX);
  private a0 = new Float32Array(MAX_FX);
  private drag = new Float32Array(MAX_FX);
  private grav = new Float32Array(MAX_FX);
  private floor = new Float32Array(MAX_FX);
  private next = 0;
  private mat: THREE.ShaderMaterial;
  private map = puffTexture();
  /** panaches denses récents, consultés par les piétons */
  readonly hazards = Array.from({ length: HAZARDS }, () => ({ x: 0, z: 0, until: 0 }));
  private hazardNext = 0;

  constructor() {
    const geo = new THREE.BufferGeometry();
    const attr = (name: string, arr: Float32Array, n: number) =>
      geo.setAttribute(name, new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage));
    attr('position', this.pos, 3);
    attr('aColor', this.col, 3);
    attr('aSize', this.size, 1);
    attr('aAlpha', this.alpha, 1);
    attr('aRot', this.rot, 1);
    this.mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uHalfH: { value: 400 }, uMap: { value: null } }]),
      fog: true,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec3 aColor; attribute float aSize; attribute float aAlpha; attribute float aRot;
        uniform float uHalfH;
        varying vec3 vColor; varying float vAlpha; varying float vRot;
        #include <fog_pars_vertex>
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          float dist = max(-mvPosition.z, 0.1);
          // taille plafonnée et fondu près de la caméra : limite l'overdraw
          gl_PointSize = min(aSize * projectionMatrix[1][1] * uHalfH / dist, uHalfH * 0.7);
          vColor = aColor; vRot = aRot; vAlpha = aAlpha * smoothstep(0.8, 3.5, dist);
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec3 vColor; varying float vAlpha; varying float vRot;
        #include <fog_pars_fragment>
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float c = cos(vRot), s = sin(vRot);
          float a = texture2D(uMap, mat2(c, -s, s, c) * p + 0.5).a * vAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vColor, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`
    });
    this.mat.uniforms.uMap.value = this.map;
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
  }

  emit(
    x: number, y: number, z: number, vx: number, vy: number, vz: number,
    life: number, s0: number, s1: number, a0: number, shade: THREE.Color,
    drag: number, grav: number, floor = -1e9
  ) {
    const i = this.next;
    this.next = (this.next + 1) % MAX_FX;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.col[i * 3] = shade.r; this.col[i * 3 + 1] = shade.g; this.col[i * 3 + 2] = shade.b;
    this.life[i] = this.max[i] = life;
    this.s0[i] = s0; this.s1[i] = s1; this.a0[i] = a0;
    this.drag[i] = drag; this.grav[i] = grav; this.floor[i] = floor;
    this.rot[i] = Math.random() * 6.283;
    this.size[i] = s0; this.alpha[i] = 0;
  }

  hazard(x: number, z: number, until: number) {
    const h = this.hazards[this.hazardNext];
    this.hazardNext = (this.hazardNext + 1) % HAZARDS;
    h.x = x; h.z = z; h.until = until;
  }

  update(dt: number, wind: Wind, halfH: number) {
    this.mat.uniforms.uHalfH.value = halfH;
    const { pos, vel, life } = this;
    for (let i = 0; i < MAX_FX; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      const j = i * 3;
      const k = 1 - Math.exp(-this.drag[i] * dt);
      // le vent n'emporte que les particules légères (pas les gouttes)
      const w = this.grav[i] < -3 ? 0 : 1;
      vel[j] += (wind.x * w - vel[j]) * k;
      vel[j + 1] += this.grav[i] * dt - vel[j + 1] * k;
      vel[j + 2] += (wind.z * w - vel[j + 2]) * k;
      pos[j] += vel[j] * dt;
      pos[j + 1] += vel[j + 1] * dt;
      pos[j + 2] += vel[j + 2] * dt;
      if (life[i] <= 0 || pos[j + 1] < this.floor[i]) {
        life[i] = 0;
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }
      const t = 1 - life[i] / this.max[i];
      const left = 1 - t;
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * Math.sqrt(t);
      this.alpha[i] = this.a0[i] * Math.min(1, t * 9) * left * Math.sqrt(left);
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = true;
    a.aColor.needsUpdate = true;
    a.aSize.needsUpdate = true;
    a.aAlpha.needsUpdate = true;
    a.aRot.needsUpdate = true;
  }

  dispose() {
    this.points.geometry.dispose();
    this.mat.dispose();
    this.map?.dispose();
  }
}

// ---------------------------------------------------------------------------
// Sachets plastiques
// ---------------------------------------------------------------------------
export const BAG_COUNT = 55;
const BAG_RADIUS = 120;
const BAG_GRAVITY = -2.4;

export interface GroundWorld {
  groundY: (x: number, z: number) => number;
  roadX: (z: number) => number;
}

/** Sachet froissé : poche asymétrique, plis, col pincé et deux anses. */
function bagGeometry(): THREE.BufferGeometry {
  const body = new THREE.SphereGeometry(0.17, 12, 9);
  const p = body.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const h = v.y / 0.17;
    // plis : bruit déterministe sur la direction du sommet (les coutures restent jointes)
    const n = Math.sin(v.x * 61 + v.y * 23) * Math.sin(v.z * 47 - v.y * 37);
    const pinch = h > 0.45 ? 1 - (h - 0.45) * 1.1 : 1;
    const k = (1 + n * 0.28) * pinch;
    v.set(v.x * k * (v.x > 0 ? 1.15 : 0.9), v.y * 0.95 + n * 0.015, v.z * k * 0.62);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  const parts = [body.toNonIndexed()];
  for (const s of [-1, 1]) {
    const handle = new THREE.TorusGeometry(0.055, 0.009, 4, 9, Math.PI);
    handle.rotateZ(s * -0.35);
    handle.translate(s * 0.07, 0.13, 0);
    parts.push(handle.toNonIndexed());
  }
  const total = parts.reduce((n, g) => n + g.getAttribute('position').count, 0);
  const pos = new Float32Array(total * 3);
  let o = 0;
  for (const g of parts) {
    pos.set(g.getAttribute('position').array as Float32Array, o);
    o += g.getAttribute('position').count * 3;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  body.dispose();
  parts.forEach((g) => g.dispose());
  return geo;
}

export interface Bag {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  rx: number; ry: number; rz: number;
  wx: number; wy: number; wz: number;
  airborne: boolean;
  cool: number;
  phase: number;
  size: number;
}

export class PlasticBags {
  readonly mesh: THREE.InstancedMesh;
  readonly bags: Bag[];
  private dummy = new THREE.Object3D();
  private wind: Wind = { x: 0, z: 0, gust: 0 };
  private placed = false;

  constructor(private world: GroundWorld, private zones: TrashZone[]) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.62, transparent: true, opacity: 0.84, side: THREE.DoubleSide
    });
    mat.userData.noWet = true;
    this.mesh = new THREE.InstancedMesh(bagGeometry(), mat, BAG_COUNT);
    this.mesh.frustumCulled = false;
    const colors = [0x1b1b1d, 0x9cc4e4, 0xd9d5c8, 0xd8c777];
    const c = new THREE.Color();
    this.bags = Array.from({ length: BAG_COUNT }, (_, i) => {
      this.mesh.setColorAt(i, c.setHex(colors[i % colors.length]));
      return {
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, wx: 0, wy: 0, wz: 0,
        airborne: false, cool: 0, phase: i * 1.37, size: 0.6 + (i % 5) * 0.08 // au-delà, un sachet au sol se lisait comme une bâche
      };
    });
  }

  /** Repose le sachet près d'un tas (le plus souvent) ou au bord de la chaussée. */
  private place(b: Bag, z: number) {
    let x = 0;
    let found = false;
    if (Math.random() < 0.7) {
      const i = firstFrom(this.zones, z + (Math.random() - 0.5) * 14);
      const zone = this.zones[i];
      if (zone && zone.type === 'trash' && Math.abs(zone.z - z) < 25) {
        x = this.world.roadX(zone.z) + zone.off - Math.sign(zone.off) * Math.random() * 1.4;
        z = zone.z + (Math.random() - 0.5) * 3;
        found = true;
      }
    }
    if (!found) x = this.world.roadX(z) + (Math.random() < 0.5 ? -1 : 1) * (5.2 + Math.random() * 2.6);
    b.x = x;
    b.z = z;
    b.y = this.world.groundY(x, z) + 0.05;
    b.vx = b.vy = b.vz = 0;
    b.airborne = false;
    b.rx = (Math.random() - 0.5) * 0.4;
    b.ry = Math.random() * 6.283;
    b.rz = (Math.random() - 0.5) * 0.4;
  }

  /** Sillage d'un véhicule : force ∝ v², poussée latérale, aspiration arrière, envol 1,5 à 4,8 m/s. */
  wake(x: number, y: number, z: number, fx: number, fz: number, speed: number, mass: number, halfLen: number) {
    if (speed < 2.5) return;
    const massK = Math.min(1.7, Math.max(0.35, Math.sqrt(mass / 1600)));
    for (const b of this.bags) {
      const dz = b.z - z;
      if (dz > 6.5 || dz < -6.5 || b.cool > 0) continue;
      const dx = b.x - x;
      const d2 = dx * dx + dz * dz;
      if (d2 > 6.5 * 6.5 || Math.abs(b.y - y) > 3) continue;
      const f = ((speed * speed) / 110) * massK * (0.35 + 1 - Math.sqrt(d2) / 6.5);
      const side = dx * fz - dz * fx >= 0 ? 1 : -1;
      const lat = Math.min(3.8, 1.5 * f);
      const along = Math.min(speed * 0.5, 1.5 * f);
      // aspiration vers un point situé derrière le véhicule
      const ax = x - fx * (halfLen + 1.5) - b.x;
      const az = z - fz * (halfLen + 1.5) - b.z;
      const al = Math.hypot(ax, az) || 1;
      const suck = Math.min(2.4, f);
      b.vx += side * fz * lat + fx * along + (ax / al) * suck;
      b.vz += -side * fx * lat + fz * along + (az / al) * suck;
      b.vy = Math.min(4.8, 1.5 + f * 1.5);
      b.wx = (Math.random() - 0.5) * 9;
      b.wy = (Math.random() - 0.5) * 9;
      b.wz = (Math.random() - 0.5) * 9;
      b.airborne = true;
      b.cool = 0.9;
    }
  }

  update(dt: number, time: number, playerZ: number, routeDir: number, windStrength: number) {
    if (!this.placed) {
      this.placed = true;
      for (const b of this.bags) this.place(b, playerZ + (Math.random() - 0.5) * BAG_RADIUS * 2);
    }
    let moved = 0;
    const jitter = Math.sqrt(dt) * 9;
    for (let i = 0; i < BAG_COUNT; i++) {
      const b = this.bags[i];
      // redistribution progressive devant le joueur (2 par image au plus)
      if (Math.abs(b.z - playerZ) > BAG_RADIUS && moved < 2) {
        this.place(b, playerZ + routeDir * (55 + Math.random() * 60));
        moved++;
      }
      if (b.cool > 0) b.cool -= dt;
      const w = sampleWind(time, windStrength, b.x, b.z, this.wind);
      const floor = this.world.groundY(b.x, b.z) + 0.05;
      if (!b.airborne) {
        // les rafales soulèvent un sachet de temps en temps, même sans véhicule
        if (w.gust > 0.45 && Math.random() < dt * 0.05 * (1 + windStrength * 0.25)) {
          b.airborne = true;
          b.vy = 0.9 + Math.random() * 1.6;
          b.wx = (Math.random() - 0.5) * 4;
          b.wz = (Math.random() - 0.5) * 4;
        }
        b.y = floor;
      } else {
        const k = 1 - Math.exp(-0.9 * dt);
        b.vx += (w.x - b.vx) * k + Math.sin(time * 3.1 + b.phase) * 1.4 * dt;
        b.vz += (w.z - b.vz) * k + Math.cos(time * 2.3 + b.phase * 1.7) * 1.1 * dt;
        b.vy += BAG_GRAVITY * dt;
        b.vy *= Math.exp(-1.1 * dt);
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.z += b.vz * dt;
        b.wx += (Math.random() - 0.5) * jitter;
        b.wy += (Math.random() - 0.5) * jitter;
        b.wz += (Math.random() - 0.5) * jitter;
        const damp = Math.exp(-1.3 * dt);
        b.wx *= damp; b.wy *= damp; b.wz *= damp;
        b.rx += b.wx * dt;
        b.ry += b.wy * dt;
        b.rz += b.wz * dt;
        // collision simplifiée : ni les façades ni le sous-sol
        const rx = this.world.roadX(b.z);
        if (Math.abs(b.x - rx) > 10.4) {
          b.x = rx + Math.sign(b.x - rx) * 10.4;
          b.vx *= -0.3;
        }
        if (b.y <= floor) {
          b.y = floor;
          if (b.vy < 0) b.vy = 0;
          const slide = Math.exp(-3.5 * dt);
          b.vx *= slide;
          b.vz *= slide;
          b.rx *= Math.exp(-6 * dt);
          b.rz *= Math.exp(-6 * dt);
          if (b.vx * b.vx + b.vz * b.vz < 0.08 && b.vy < 0.05) b.airborne = false;
        }
      }
      const puff = b.airborne ? 1 + Math.sin(time * 6.3 + b.phase) * 0.16 : 1;
      this.dummy.position.set(b.x, b.y + (b.airborne ? 0 : 0.02), b.z);
      this.dummy.rotation.set(b.rx, b.ry, b.rz);
      this.dummy.scale.set(b.size * puff, b.size * (b.airborne ? 1.05 : 0.42), b.size * (b.airborne ? puff : 1.2));
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

// ---------------------------------------------------------------------------
// Système complet : véhicules, feux, sachets, particules
// ---------------------------------------------------------------------------
/** Échantillon véhicule, rempli puis réutilisé par l'appelant. */
export interface VehicleSample {
  /** 0 = joueur, 1.. = trafic */
  id: number;
  x: number; y: number; z: number;
  /** cap monde (rad), avant du véhicule = +z local */
  yaw: number;
  speed: number;
  /** charge moteur 0..1 */
  load: number;
  /** ancienneté / encrassement 0..1 (0 = pas d'échappement) */
  soot: number;
  mass: number;
  halfLen: number;
  halfWidth: number;
  /** sortie d'échappement en coordonnées monde */
  ex: number; ey: number; ez: number;
  /** poussière aux roues arrière (latérite, bas-côté, lavaka sec) */
  dusty: boolean;
}

export const newVehicleSample = (): VehicleSample => ({
  id: 0, x: 0, y: 0, z: 0, yaw: 0, speed: 0, load: 0, soot: 0, mass: 1500, halfLen: 2.4, halfWidth: 1,
  ex: 0, ey: 0, ez: 0, dusty: false
});

export interface PedEnv {
  zones: TrashZone[];
  fx: FxPool;
  bags: PlasticBags;
  time: number;
}

const MAX_VEHICLES = 256;

export class UrbanPollution {
  readonly fx = new FxPool();
  readonly bags: PlasticBags;
  readonly env: PedEnv;
  private exAcc = new Float32Array(MAX_VEHICLES);
  private dustAcc = new Float32Array(MAX_VEHICLES);
  private splashAcc = new Float32Array(MAX_VEHICLES);
  private hazardAt = new Float32Array(MAX_VEHICLES);
  private smokeAcc: Float32Array;
  private wind: Wind = { x: 0, z: 0, gust: 0 };
  private shade = new THREE.Color();
  private time = 0;

  constructor(
    private scene: THREE.Scene,
    private world: GroundWorld,
    private zones: TrashZone[],
    private smokeSources: SmokeSource[]
  ) {
    this.bags = new PlasticBags(world, zones);
    this.env = { zones, fx: this.fx, bags: this.bags, time: 0 };
    this.smokeAcc = new Float32Array(smokeSources.length);
    scene.add(this.fx.points, this.bags.mesh);
  }

  /** À appeler une fois par image, après les véhicules. */
  update(dt: number, playerZ: number, routeDir: number, windStrength: number, halfH: number) {
    this.time += dt;
    this.env.time = this.time;
    // filets de fumée des gros tas et des gargotes proches
    const src = this.smokeSources;
    for (let i = firstFrom(src, playerZ - 60); i < src.length && src[i].z < playerZ + 80; i++) {
      this.smokeAcc[i] += dt * 4.5;
      if (this.smokeAcc[i] < 1) continue;
      this.smokeAcc[i] -= 1;
      const s = src[i];
      const g = 0.3 + Math.random() * 0.22;
      this.fx.emit(
        s.x + (Math.random() - 0.5) * 0.3, s.y, s.z + (Math.random() - 0.5) * 0.3,
        0, 0.55 + Math.random() * 0.35, 0,
        4 + Math.random() * 2, 0.35, 1.9 + Math.random(), 0.45 + Math.random() * 0.3,
        this.shade.setRGB(g, g, g * 0.97), 0.35, 0.12
      );
    }
    sampleWind(this.time, windStrength, 0, playerZ, this.wind);
    // le vent réel est atténué au ras des rues
    this.wind.x *= 0.5;
    this.wind.z *= 0.5;
    this.fx.update(dt, this.wind, halfH);
    this.bags.update(dt, this.time, playerZ, routeDir, windStrength);
  }

  vehicle(v: VehicleSample, dt: number) {
    const fwdX = Math.sin(v.yaw);
    const fwdZ = Math.cos(v.yaw);
    const id = v.id % MAX_VEHICLES;
    this.bags.wake(v.x, v.y, v.z, fwdX, fwdZ, v.speed, v.mass, v.halfLen);

    // --- Échappement : filet gris au ralenti, bouffée noire en forte charge ---
    if (v.soot > 0) {
      const heavy = v.load > 0.7;
      this.exAcc[id] = Math.min(3, this.exAcc[id] + dt * (5 + v.load * 28) * v.soot);
      while (this.exAcc[id] >= 1) {
        this.exAcc[id] -= 1;
        const g = Math.max(0.04, 0.42 - v.load * 0.38 + (Math.random() - 0.5) * 0.08);
        const back = 0.9 + Math.random() * 0.9;
        const trail = Math.random() * dt * v.speed;
        this.fx.emit(
          v.ex - fwdX * trail + (Math.random() - 0.5) * 0.2, v.ey + (Math.random() - 0.5) * 0.14, v.ez - fwdZ * trail + (Math.random() - 0.5) * 0.2,
          -fwdX * back + fwdX * v.speed * 0.1 + (Math.random() - 0.5) * 1.3,
          0.1 + Math.random() * 0.8,
          -fwdZ * back + fwdZ * v.speed * 0.1 + (Math.random() - 0.5) * 1.3,
          (0.9 + v.load * 1.7 * (0.5 + v.soot * 0.5)) * (0.8 + Math.random() * 0.4),
          0.18 + Math.random() * 0.14,
          0.7 + v.load * 1.7 + Math.random() * 0.7,
          (0.16 + v.load * 0.56) * (0.7 + Math.random() * 0.6),
          this.shade.setRGB(g, g, g * 1.03),
          heavy ? 1.2 : 1.8, 0.1
        );
        if (v.load > 0.45 && this.time > this.hazardAt[id]) {
          this.hazardAt[id] = this.time + 0.35;
          this.fx.hazard(v.ex, v.ez, this.time + 2);
        }
      }
    }

    if (v.speed < 1.5) return;
    const hw = v.halfWidth * 0.82;
    const axle = v.halfLen * 0.62;

    // --- Poussière rouge (Tany Mena) : roues arrière ---
    if (v.dusty) {
      this.dustAcc[id] = Math.min(4, this.dustAcc[id] + dt * Math.min(55, v.speed * 5));
      while (this.dustAcc[id] >= 1) {
        this.dustAcc[id] -= 1;
        const side = Math.random() < 0.5 ? -hw : hw;
        const x = v.x + fwdZ * side - fwdX * axle + (Math.random() - 0.5) * 0.5;
        const z = v.z - fwdX * side - fwdZ * axle + (Math.random() - 0.5) * 0.9;
        const k = 0.85 + Math.random() * 0.3;
        this.fx.emit(
          x, v.y + 0.18, z,
          fwdX * v.speed * 0.18 + (Math.random() - 0.5) * 2.2, 0.35 + Math.random() * 1.1,
          fwdZ * v.speed * 0.18 + (Math.random() - 0.5) * 2.2,
          1.2 + Math.random(), 0.45, 1.5 + Math.random() * 1.2,
          Math.min(0.6, 0.2 + v.speed * 0.036),
          this.shade.setRGB(0.33 * k, 0.13 * k, 0.065 * k), 1.6, -0.2
        );
        if (this.time > this.hazardAt[id]) {
          this.hazardAt[id] = this.time + 0.35;
          this.fx.hazard(x, z, this.time + 1.6);
        }
      }
    }

    // --- Éclaboussures sales dans les flaques de la chaussée ---
    const zones = this.zones;
    for (let i = firstFrom(zones, v.z - v.halfLen - 2); i < zones.length && zones[i].z < v.z + v.halfLen + 2; i++) {
      const p = zones[i];
      if (p.type !== 'puddle' || Math.abs(p.off) > 6) continue;
      const px = this.world.roadX(p.z) + p.off;
      for (let w = 0; w < 4; w++) {
        const side = w % 2 ? hw : -hw;
        const along = w < 2 ? axle : -axle;
        const x = v.x + fwdZ * side + fwdX * along;
        const z = v.z - fwdX * side + fwdZ * along;
        const r = p.radius + 0.15;
        if ((x - px) * (x - px) + (z - p.z) * (z - p.z) > r * r) continue;
        this.splashAcc[id] = Math.min(8, this.splashAcc[id] + dt * v.speed * 9);
        const y = this.world.groundY(x, z) + 0.05;
        while (this.splashAcc[id] >= 1) {
          this.splashAcc[id] -= 1;
          const out = (w % 2 ? 1 : -1) * (0.4 + Math.random() * v.speed * 0.16);
          this.fx.emit(
            x, y + 0.03, z,
            fwdZ * out + fwdX * v.speed * 0.3, 0.6 + Math.random() * Math.min(3.2, v.speed * 0.28),
            -fwdX * out + fwdZ * v.speed * 0.3,
            0.7, 0.07, 0.2 + Math.random() * 0.14, 0.8,
            this.shade.setRGB(0.12, 0.085, 0.045), 0.3, -9.8, y
          );
        }
      }
    }
  }

  dispose() {
    this.scene.remove(this.fx.points, this.bags.mesh);
    this.fx.dispose();
    this.bags.dispose();
  }
}

// ---------------------------------------------------------------------------
// Brume par quartier et altitude
// ---------------------------------------------------------------------------
const HAZE: Record<Quartier, number> = {
  '67ha': 1, ambohijatovo: 0.9, ampefiloha: 0.6, anosy: 0.2, ambanidia: 0.1, colline: -0.3, ankatso: -1
};

/** +1 = cuvette urbaine, -1 = hauteurs. Sans découpage en quartiers, l'altitude décide. */
export function hazeProfile(sectors: TanaSectors | undefined, road: RoadQuery, length: number): (z: number) => number {
  let min = Infinity;
  let max = -Infinity;
  for (let z = 0; z <= length; z += 50) {
    const y = road.getRoadY(z);
    if (y < min) min = y;
    if (y > max) max = y;
  }
  const at = (z: number) => {
    const q = quartierAt(sectors, z);
    if (q) return HAZE[q];
    return max - min < 8 ? 0 : 1 - (2 * (road.getRoadY(z) - min)) / (max - min);
  };
  return (z) => (at(z - 150) + at(z) + at(z + 150)) / 3;
}

// ---------------------------------------------------------------------------
// Comportement des piétons
// ---------------------------------------------------------------------------
type Gesture = 'none' | 'nose' | 'turn' | 'lean' | 'dodge';

export interface PedMind {
  /** écart latéral courant par rapport à la trajectoire (signé, repère route) */
  dodge: number;
  gesture: Gesture;
  last: Gesture;
  t: number;
  dur: number;
  cool: number;
  hurry: number;
  headAway: number;
  away: number;
  /** probabilité individuelle de réagir (0,2 à 0,8) */
  nerve: number;
}

export const createPedMind = (i: number): PedMind => ({
  dodge: 0, gesture: 'none', last: 'none', t: 0, dur: 1, cool: (i % 7) * 0.8, hurry: 0, headAway: 0, away: 1,
  nerve: 0.2 + ((i * 37) % 13) / 20
});

const WALK_MIN = 6.45;
const WALK_MAX = 9.6;

function start(m: PedMind, g: Gesture, dur: number, cool: number) {
  m.gesture = m.last = g;
  m.t = 0;
  m.dur = dur;
  m.cool = cool;
}

/**
 * Évitement + déclenchement des réactions. `off` = trajectoire normale (signée), `dirZ` = ±1.
 * Met à jour `m.dodge` et renvoie le multiplicateur de vitesse de marche.
 */
export function thinkPedestrian(
  m: PedMind, env: PedEnv, x: number, y: number, z: number, off: number, dirZ: number, dt: number
): number {
  const side = off < 0 ? -1 : 1;
  const lane = Math.abs(off);
  let target = 0;
  let stink = 0;
  const zones = env.zones;
  for (let i = firstFrom(zones, z - 6); i < zones.length && zones[i].z < z + 6; i++) {
    const o = zones[i];
    if (o.off * side < 0) continue;
    const at = Math.abs(o.off);
    if (at < WALK_MIN - o.radius) continue; // flaque de la chaussée
    const ahead = (o.z - z) * dirZ;
    const need = o.radius + 0.35;
    if (o.type === 'trash' && ahead * ahead + (at - lane - m.dodge * side) ** 2 < 2.5 * 2.5) stink = side;
    if (ahead < -need || ahead > 4 + o.radius || Math.abs(lane - at) >= need) continue;
    const inner = at - need;
    const outer = at + need;
    const goal = inner >= WALK_MIN && (outer > WALK_MAX || lane - inner <= outer - lane) ? inner
      : outer <= WALK_MAX ? outer : WALK_MIN;
    const d = (goal - lane) * side;
    if (Math.abs(d) > Math.abs(target)) target = d;
  }
  m.dodge += (target - m.dodge) * (1 - Math.exp(-2.4 * dt));

  if (m.cool > 0) m.cool -= dt;
  if (m.hurry > 0) m.hurry -= dt;
  if (m.gesture !== 'none') {
    m.t += dt;
    if (m.t >= m.dur) m.gesture = 'none';
  }
  // tête détournée (vers la chaussée) tant que le tas sent
  m.headAway += ((stink ? 0.35 * stink * -dirZ : 0) - m.headAway) * (1 - Math.exp(-3 * dt));
  if (stink) {
    m.hurry = Math.max(m.hurry, 2);
    if (m.cool <= 0 && Math.random() < m.nerve * dt) {
      m.away = -stink * dirZ;
      start(m, 'nose', 1.5, 9 + Math.random() * 8);
    }
  }
  if (m.cool <= 0 && m.gesture === 'none') {
    for (const h of env.fx.hazards) {
      if (h.until < env.time || Math.abs(h.z - z) > 4 || (h.x - x) ** 2 + (h.z - z) ** 2 > 16) continue;
      if (Math.random() < m.nerve) {
        let g: Gesture = (['nose', 'turn', 'lean'] as const)[(Math.random() * 3) | 0];
        if (g === m.last) g = g === 'nose' ? 'turn' : 'nose';
        m.away = -side * dirZ;
        m.hurry = 2.5;
        start(m, g, 1.4 + Math.random() * 0.6, 7 + Math.random() * 7);
      } else {
        m.cool = 3;
      }
      break;
    }
  }
  if (m.gesture !== 'dodge') {
    const head = y + 1.6;
    for (const b of env.bags.bags) {
      if (!b.airborne || Math.abs(b.z - z) > 1.1) continue;
      if ((b.x - x) ** 2 + (b.y - head) ** 2 + (b.z - z) ** 2 > 1.21) continue;
      m.away = (b.x - x) * dirZ > 0 ? 1 : -1;
      start(m, 'dodge', 0.7, 2.5);
      break;
    }
  }
  return m.hurry > 0 ? 1.15 : 1;
}

const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** Superpose le geste à l'animation de marche / d'attente déjà posée cette image. */
export function posePedestrian(m: PedMind, rig: ArticulatedPersonRig) {
  rig.head.rotation.y += m.headAway;
  if (m.gesture === 'none') return;
  const e = Math.min(1, Math.sin((Math.PI * m.t) / m.dur) * 1.6);
  if (m.gesture === 'nose') {
    rig.rightArm.rotation.x = mix(rig.rightArm.rotation.x, -1.15, e);
    rig.rightArm.rotation.z = mix(rig.rightArm.rotation.z, 0.38, e);
    rig.rightElbow.rotation.x = mix(rig.rightElbow.rotation.x, -2.2, e);
    rig.head.rotation.x += 0.12 * e;
    rig.head.rotation.y += m.away * 0.25 * e;
  } else if (m.gesture === 'turn') {
    rig.head.rotation.y += m.away * 0.75 * e;
  } else if (m.gesture === 'lean') {
    rig.torso.rotation.x += 0.2 * e;
    rig.head.rotation.x += 0.18 * e;
  } else {
    rig.torso.rotation.z += m.away * 0.24 * e;
    rig.torso.rotation.x -= 0.2 * e;
    rig.head.rotation.z += m.away * 0.32 * e;
    rig.leftArm.rotation.x = mix(rig.leftArm.rotation.x, -0.9, e);
    rig.leftElbow.rotation.x = mix(rig.leftElbow.rotation.x, -1.5, e);
  }
}
