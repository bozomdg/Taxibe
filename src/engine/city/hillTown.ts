import * as THREE from 'three';
import type { TaxibeLine } from '../../data/madagascarData';
import type { GraphicsTier } from '../graphicsQuality';
import { type RouteFrame, makeLakeBasin } from '../tanaGeo';
import { makeGroundHeight } from '../roadOverhaul';
import { WORLD_Z0, WORLD_Z_AFTER, inTerminusFootprint, roadTermini } from '../terminus';
import type { Obstacle, SkylineHill } from './cityStreamer';

/**
 * Tapis urbain des collines de Tana : au-delà des rangées de rue (cityStreamer, < 160 m),
 * les quartiers couvrent les pentes jusqu'à l'horizon, comme sur les mille collines
 * d'Antananarivo. Maisons basses instanciées (murs + toit, fenêtres dessinées dans le
 * shader), posées sur le relief exact du terrain et sur les collines-skyline, par tronçons
 * de 400 m que la caméra écarte hors champ.
 */

const CHUNK_Z = 400;
const OFF_MIN = 168;
/** Sur une colline-skyline, le tapis descend jusqu'ici (cityStreamer n'y bâtit pas) */
const OFF_HILL = 96;
const OFF_MAX = 560;
const CELL = 14;
/** Les murs descendent sous le point de pose : jamais de maison en l'air sur une pente */
const SINK = 2.6;

const WALL_COLORS = [0x9a4b32, 0xa8563a, 0xc98a4b, 0xd19a5a, 0xd8a090, 0xe4d6b8, 0xd9cdb5, 0xcfcac0, 0xdcc58a, 0xb0664a, 0x9fb7b0];
const ROOF_TILE = [0x8f3c25, 0x7d3422, 0x5e2a1e, 0x9a4630];
const ROOF_TIN = [0x7c5a44, 0x8c9093, 0x6f7377, 0x8a6a52];
const TREE_COLORS = [0x2f5a2e, 0x3b6b35, 0x45703a, 0x2a4d2c];

/** Hauteur monde de la surface d'une colline-skyline (ellipsoïde) en (x, z), −∞ hors emprise */
export function hillSurfaceY(h: SkylineHill, x: number, z: number): number {
  const c = Math.cos(h.rot);
  const s = Math.sin(h.rot);
  const dx = x - h.x;
  const dz = z - h.z;
  const lx = (c * dx - s * dz) / h.sx;
  const lz = (s * dx + c * dz) / h.sz;
  const r2 = lx * lx + lz * lz;
  return r2 < 1 ? h.y + h.sy * Math.sqrt(1 - r2) : -Infinity;
}

const rnd = (a: number) => {
  const s = Math.sin(a * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
};

/** Toit à deux pans unitaire : base 1×1 à y = 0, faîtage à y = 1 le long de z */
function gableRoofGeometry(): THREE.BufferGeometry {
  const p = [
    0.5, 0, -0.5, 0, 1, -0.5, 0, 1, 0.5,
    0.5, 0, -0.5, 0, 1, 0.5, 0.5, 0, 0.5,
    -0.5, 0, 0.5, 0, 1, 0.5, 0, 1, -0.5,
    -0.5, 0, 0.5, 0, 1, -0.5, -0.5, 0, -0.5,
    -0.5, 0, 0.5, 0.5, 0, 0.5, 0, 1, 0.5,
    0.5, 0, -0.5, -0.5, 0, -0.5, 0, 1, -0.5
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.computeVertexNormals();
  return g;
}

/** Murs crépis/briques : fenêtres sombres dessinées par étage (2,9 m) dans le shader */
function wallMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.92 });
  mat.onBeforeCompile = (shader) => {
    const decl = 'varying vec3 vHtWorld;\nvarying vec3 vHtN;\nvarying float vHtBase;\n';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${decl}`)
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        {
          mat4 htM = modelMatrix;
          #ifdef USE_INSTANCING
            htM = modelMatrix * instanceMatrix;
          #endif
          vHtWorld = (htM * vec4(transformed, 1.0)).xyz;
          vHtN = normalize(mat3(htM) * objectNormal);
          vHtBase = (htM * vec4(0.0, 0.0, 0.0, 1.0)).y;
        }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${decl}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (abs(vHtN.y) < 0.5) {
          vec2 htT = normalize(vec2(-vHtN.z, vHtN.x));
          float htH = dot(vHtWorld.xz, htT) / 3.1;
          float htF = (vHtWorld.y - vHtBase - ${SINK.toFixed(2)} - 0.8) / 2.9;
          float htWx = fract(htH);
          float htWy = fract(htF);
          float htWin = step(0.3, htWx) * step(htWx, 0.7) * step(0.3, htWy) * step(htWy, 0.8) * step(0.0, htF);
          // Au loin, motif remplacé par sa moyenne (pas de moiré qui scintille)
          float htFw = max(fwidth(htH), fwidth(htF));
          float htFade = 1.0 - smoothstep(0.22, 0.55, htFw);
          float htDark = htWin * htFade + 0.2 * (1.0 - htFade);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.07, 0.065, 0.06), htDark * 0.8);
        }`
      );
  };
  return mat;
}

export interface HillTownOptions {
  hills: readonly SkylineHill[];
  obstacles: readonly Obstacle[];
  tier: GraphicsTier;
}

export function buildHillTown(scene: THREE.Scene, line: TaxibeLine, frame: RouteFrame, opts: HillTownOptions): THREE.Group {
  const group = new THREE.Group();
  group.name = 'hillTown';
  const road = frame.road;
  const L = frame.totalLength;
  const ground = makeGroundHeight(line, road, frame.sectors);
  const basin = makeLakeBasin(frame.sectors, road);
  const termini = roadTermini(road);
  const density = opts.tier === 'low' ? 0.5 : opts.tier === 'medium' ? 0.8 : 1;
  const offMax = opts.tier === 'low' ? 430 : OFF_MAX;
  // Rizières (même règle que le relief de roadOverhaul) : la plaine reste cultivée
  const paddyStart = line.id === 'kofmad-rn7' ? 420 : frame.sectors.campusFrom - 80;
  const paddyEnd = line.id === 'kofmad-rn7' ? 1300 : 12000;
  const isPaddy = (z: number, off: number) => line.hasRicePaddies && off < -12 && z > paddyStart && z < paddyEnd;

  const wallGeo = new THREE.BoxGeometry(1, 1, 1);
  wallGeo.translate(0, 0.5, 0);
  wallGeo.deleteAttribute('uv');
  const roofGeo = gableRoofGeometry();
  const treeGeo = new THREE.IcosahedronGeometry(1, 0);
  const wallMat = wallMaterial();
  const roofMat = new THREE.MeshStandardMaterial({ roughness: 0.86 });
  const treeMat = new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true });

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let houses = 0;

  for (let z0 = WORLD_Z0 + 40; z0 < L + WORLD_Z_AFTER - 40; z0 += CHUNK_Z) {
    const z1 = Math.min(z0 + CHUNK_Z, L + WORLD_Z_AFTER - 40);
    const zc = (z0 + z1) / 2;
    // Collines proches du tronçon (le terrain se décale de m·off/len en monde)
    const hills = opts.hills.filter((h) => Math.abs(h.z - zc) < CHUNK_Z / 2 + Math.max(h.sx, h.sz) + 420);
    const obstacles = opts.obstacles.filter((o) => Math.abs(o.z - zc) < CHUNK_Z / 2 + o.r + 420);
    const walls: THREE.Matrix4[] = [];
    const wallCols: number[] = [];
    const roofs: THREE.Matrix4[] = [];
    const roofCols: number[] = [];
    const trees: THREE.Matrix4[] = [];
    const treeCols: number[] = [];

    const surface = (z: number, off: number) => {
      const m = road.getRoadSlopeX(z);
      const len = Math.hypot(m, 1);
      const x = road.getRoadX(z) + off / len;
      const wz = z - (m * off) / len;
      const g = ground(z, off);
      let y = g;
      for (const h of hills) y = Math.max(y, hillSurfaceY(h, x, wz));
      return { x, z: wz, y, lift: y - g };
    };

    for (let z = z0; z < z1; z += CELL) {
      for (const side of [-1, 1]) {
        for (let a = OFF_HILL; a < offMax; a += CELL) {
          const seed = z * 0.731 + a * 1.917 + (side > 0 ? 0 : 517.3);
          const r0 = rnd(seed);
          const r1 = rnd(seed + 11.1);
          const r2 = rnd(seed + 23.7);
          const zz = z + (r1 - 0.5) * 6;
          const off = side * (a + (r2 - 0.5) * 6);
          if (isPaddy(zz, off)) continue;
          // Quartiers denses et trouées vertes (relief, jardins, rizières de bas-fond)
          const n = 0.5 + 0.5 * Math.sin(zz * 0.0047 + off * 0.0069 + 1.3) * Math.sin(zz * 0.0019 - off * 0.0051 + 0.4);
          const ring = a < 300 ? 0.78 : a < 450 ? 0.66 : 0.52;
          const cluster = THREE.MathUtils.smoothstep(n, 0.12, 0.5);
          const pHill = density * 0.85 * Math.max(0.55, cluster);
          if (r0 >= Math.max(density * ring * cluster, pHill) + 0.16) continue;

          const s = surface(zz, off);
          // Colline qui sort du terrain : quartier dense jusque sur ses flancs proches
          const onHill = s.lift > 2.5;
          if (a < OFF_MIN && !onHill) continue;
          const p = onHill ? pHill : density * ring * cluster;
          const isHouse = r0 < p;
          const isTree = !isHouse && r0 < p + 0.16;
          if (!isHouse && !isTree) continue;
          if (basin(s.x, s.z) > 0.01) continue;
          if (inTerminusFootprint(termini, s.x, s.z, 24)) continue;
          if (obstacles.some((o) => Math.hypot(o.x - s.x, o.z - s.z) < o.r + 6)) continue;
          // Pas de maison sur une falaise
          const gz = Math.abs(surface(zz + 4, off).y - surface(zz - 4, off).y) / 8;
          const ga = Math.abs(surface(zz, off + 4).y - surface(zz, off - 4).y) / 8;
          if (Math.max(gz, ga) > 0.85) continue;

          if (isTree) {
            const sc = 3.2 + rnd(seed + 5.5) * 2.8;
            dummy.position.set(s.x, s.y + sc * 0.9, s.z);
            dummy.rotation.set(0, r1 * Math.PI, 0);
            dummy.scale.set(sc, sc * 1.25, sc);
            dummy.updateMatrix();
            trees.push(dummy.matrix.clone());
            treeCols.push(rnd(seed + 9.9) < 0.07 ? 0x7c4fc4 : TREE_COLORS[Math.floor(r2 * TREE_COLORS.length)]);
            continue;
          }

          const W = 5.5 + rnd(seed + 1.7) * 4;
          const D = 5 + rnd(seed + 2.9) * 3;
          const rf = rnd(seed + 3.3);
          const floors = rf < 0.04 ? 4 : rf < 0.3 ? 1 : rf < 0.78 ? 2 : 3;
          const wallH = floors * 2.9 + 0.5;
          const yaw = Math.atan2(road.getRoadSlopeX(zz), 1) + (rnd(seed + 4.1) < 0.5 ? 0 : Math.PI / 2) + (rnd(seed + 6.2) - 0.5) * 0.5;
          dummy.position.set(s.x, s.y - SINK, s.z);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(W, wallH + SINK, D);
          dummy.updateMatrix();
          walls.push(dummy.matrix.clone());
          wallCols.push(WALL_COLORS[Math.floor(rnd(seed + 7.7) * WALL_COLORS.length)]);

          // Toits pentus en tuiles (maisons merina) ou tôle presque plate
          const tin = floors >= 4 || rnd(seed + 8.8) < 0.3;
          dummy.position.set(s.x, s.y + wallH, s.z);
          dummy.scale.set(W + 0.7, tin ? 0.9 + W * 0.08 : W * 0.48, D + 0.7);
          dummy.updateMatrix();
          roofs.push(dummy.matrix.clone());
          const pal = tin ? ROOF_TIN : ROOF_TILE;
          roofCols.push(pal[Math.floor(rnd(seed + 10.4) * pal.length)]);
        }
      }
    }

    const addMesh = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], cols: number[], jitter: number) => {
      if (!mats.length) return;
      const im = new THREE.InstancedMesh(geo, mat, mats.length);
      mats.forEach((mm, i) => {
        im.setMatrixAt(i, mm);
        const j = 1 + (rnd(i * 3.1 + zc) - 0.5) * jitter;
        im.setColorAt(i, color.setHex(cols[i]).multiplyScalar(j));
      });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      im.castShadow = false;
      im.receiveShadow = false;
      group.add(im);
    };
    addMesh(wallGeo, wallMat, walls, wallCols, 0.16);
    addMesh(roofGeo, roofMat, roofs, roofCols, 0.14);
    addMesh(treeGeo, treeMat, trees, treeCols, 0.18);
    houses += walls.length;
  }

  group.userData.houseCount = houses;
  scene.add(group);
  return group;
}
