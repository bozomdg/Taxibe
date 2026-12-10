import * as THREE from 'three';
import {
  canvasMaterial,
  glowTexture,
  matCarGlass,
  matCarPaint,
  matChrome,
  matIron,
  matLamp,
  matLinePlacard,
  matPlain,
  matRubber,
  matTrim,
  matVertexColor,
  matWood,
  mulberry32,
  nightGlow,
  PartBuilder,
  sharedGeo
} from './pbrMaterials';
import { ArticulatedPersonRig, createArticulatedPerson } from './malagasyCharacters';

/**
 * Véhicules du trafic d'Antananarivo, modélisés en plusieurs pièces :
 * taxis 2CV & 4L crème, taxibes concurrents (Sprinter 312D, Mazda Bongo, Mercedes 307D),
 * camionnette bâchée, scooter et charrette à zébus (sarety).
 * Carrosserie extrudée avec passages de roue creusés, habitacle vitré avec conducteur,
 * 4 roues indépendantes (rotation + braquage), feux stop / clignotants individuels.
 * Chaque gabarit est fusionné par matériau et mis en cache : quelques draw calls par véhicule.
 */

export type TrafficVehicleType = '2cv' | '4l' | 'sprinter' | 'bongo' | 'mercedes307' | 'pickup' | 'scooter' | 'sarety';

export interface TrafficVehicleRig {
  type: TrafficVehicleType;
  root: THREE.Group;
  /** Caisse suspendue (tangage / roulis) */
  body: THREE.Group;
  spinners: THREE.Object3D[];
  steerPivots: THREE.Object3D[];
  wheelRadius: number;
  length: number;
  frontExtent: number;
  backExtent: number;
  halfWidth: number;
  mass: number;
  baseSpeed: number;
  brakeMat: THREE.MeshStandardMaterial;
  blinkLeft: THREE.MeshStandardMaterial;
  blinkRight: THREE.MeshStandardMaterial;
  driver: ArticulatedPersonRig | null;
  /** Halos des phares (visibles en Golden Hour) */
  glows: THREE.Sprite[];
  /** Pattes des zébus (sarety) animées à la marche */
  legs: THREE.Object3D[];
}

interface WheelSpec {
  x: number;
  z: number;
  r: number;
  w: number;
  front: boolean;
  wooden?: boolean;
}

interface Template {
  slots: Map<string, THREE.BufferGeometry>;
  wheels: WheelSpec[];
  length: number;
  frontExtent?: number;
  backExtent?: number;
  halfWidth: number;
  driverSeat: THREE.Vector3 | null;
  headlights: THREE.Vector3[];
  legPivots?: THREE.Vector3[];
}

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const unitBox = () => sharedGeo('veh:box', () => new THREE.BoxGeometry(1, 1, 1));
const UP = new THREE.Vector3(0, 1, 0);

/** Poutre de section carrée entre deux points (montants, rails, ridelles). */
function beam(pb: PartBuilder, slot: string, a: THREE.Vector3, b: THREE.Vector3, t: number, tile?: number, color?: number) {
  const dir = b.clone().sub(a);
  const len = dir.length();
  const q = new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize());
  pb.addMatrix(slot, unitBox(), new THREE.Matrix4().compose(a.clone().lerp(b, 0.5), q, v3(t, len, t)), { uvTile: tile, color });
}

function boxAt(pb: PartBuilder, slot: string, sx: number, sy: number, sz: number, x: number, y: number, z: number, rx = 0, ry = 0, color?: number, tile?: number) {
  pb.add(slot, unitBox(), [x, y, z], [rx, ry, 0], [sx, sy, sz], { color, uvTile: tile });
}

/** Panneau plan (vitre, toile) défini par un polygone convexe. */
function panel(pb: PartBuilder, slot: string, pts: THREE.Vector3[]) {
  const n = pts[1].clone().sub(pts[0]).cross(pts[2].clone().sub(pts[0])).normalize();
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  for (let i = 1; i < pts.length - 1; i++) {
    for (const p of [pts[0], pts[i], pts[i + 1]]) {
      pos.push(p.x, p.y, p.z);
      nor.push(n.x, n.y, n.z);
      uv.push(p.z, p.y);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  pb.addMatrix(slot, g, new THREE.Matrix4());
}

/**
 * Profil latéral extrudé sur la largeur, avec passages de roue creusés (arcs au-dessus des roues).
 * `top` : points du profil supérieur, de l'avant vers l'arrière.
 */
function sideBody(
  pb: PartBuilder,
  slot: string,
  width: number,
  bottomY: number,
  zRear: number,
  zFront: number,
  arches: { z: number; r: number }[],
  top: [number, number][],
  bevel = 0.05
) {
  const s = new THREE.Shape();
  s.moveTo(zRear, bottomY);
  for (const a of [...arches].sort((p, q) => p.z - q.z)) {
    s.lineTo(a.z - a.r, bottomY);
    s.absarc(a.z, bottomY, a.r, Math.PI, 0, true);
  }
  s.lineTo(zFront, bottomY);
  for (const [z, y] of top) s.lineTo(z, y);
  s.closePath();
  const depth = width - bevel * 2;
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 2, curveSegments: 12 });
  g.rotateY(-Math.PI / 2);
  g.translate(depth / 2, 0, 0);
  pb.addMatrix(slot, g, new THREE.Matrix4(), { uvTile: 1.5 });
  // passages de roue : coquille sombre intérieure
  for (const a of arches) {
    // theta ∈ [0, π] → x ≥ 0, qui devient la moitié haute après rotation de π/2 autour de Z
    pb.add('trim', sharedGeo(`wellShell:${a.r.toFixed(2)}`, () => new THREE.CylinderGeometry(a.r, a.r, 1, 14, 1, true, 0, Math.PI)), [0, bottomY, a.z], [0, 0, Math.PI / 2], [1, width - 0.12, 1]);
  }
}

function seatsAndDash(pb: PartBuilder, halfW: number, floorY: number, zDash: number, zRearSeat: number, dashY: number) {
  boxAt(pb, 'interior', halfW * 2 - 0.2, 0.08, Math.abs(zDash - zRearSeat) + 0.6, 0, floorY, (zDash + zRearSeat) / 2, 0, 0, 0x2a2420);
  boxAt(pb, 'interior', halfW * 2 - 0.2, 0.22, 0.35, 0, dashY, zDash, 0, 0, 0x231e1a);
  for (const z of [zDash - 0.75, zRearSeat]) {
    boxAt(pb, 'interior', halfW * 2 - 0.3, 0.16, 0.5, 0, floorY + 0.38, z, 0, 0, 0x6b4a32);
    boxAt(pb, 'interior', halfW * 2 - 0.3, 0.55, 0.12, 0, floorY + 0.7, z - 0.28, -0.12, 0, 0x5e402a);
  }
  pb.add('trim', sharedGeo('steer', () => new THREE.TorusGeometry(0.17, 0.02, 6, 16)), [halfW * 0.45, dashY + 0.12, zDash - 0.3], [-0.9, 0, 0]);
}

function roofRack(pb: PartBuilder, halfW: number, y: number, zA: number, zB: number, rand: () => number, loaded: boolean) {
  for (const s of [-1, 1]) beam(pb, 'iron', v3(s * halfW * 0.85, y + 0.14, zA), v3(s * halfW * 0.85, y + 0.14, zB), 0.04);
  for (let z = zB; z <= zA + 0.01; z += (zA - zB) / 4) {
    beam(pb, 'iron', v3(-halfW * 0.85, y + 0.06, z), v3(halfW * 0.85, y + 0.06, z), 0.035);
    for (const s of [-1, 1]) beam(pb, 'iron', v3(s * halfW * 0.85, y, z), v3(s * halfW * 0.85, y + 0.16, z), 0.03);
  }
  if (!loaded) return;
  const colors = [0xe9e1cc, 0xd8c3a5, 0x2b3a55, 0x8a2f3c, 0xc9a25a, 0x3a5f3a];
  for (let i = 0; i < 7; i++) {
    const z = zB + 0.3 + rand() * (zA - zB - 0.6);
    const x = (rand() - 0.5) * halfW * 1.2;
    const kind = rand();
    if (kind < 0.4) {
      pb.add('props', sharedGeo('rackSack', () => new THREE.SphereGeometry(0.3, 8, 6)), [x, y + 0.3, z], [0, rand() * 3, 0], [1.1, 0.55, 0.75], { color: colors[i % colors.length] });
    } else if (kind < 0.7) {
      // panier tressé
      pb.add('props', sharedGeo('rackBasket', () => new THREE.CylinderGeometry(0.24, 0.18, 0.3, 10)), [x, y + 0.3, z], [0, 0, 0], [1, 1, 1], { color: 0xc9a25a });
    } else {
      boxAt(pb, 'props', 0.5 + rand() * 0.3, 0.3, 0.4, x, y + 0.3, z, 0, rand(), colors[(i + 2) % colors.length]);
    }
  }
  beam(pb, 'props', v3(-halfW * 0.85, y + 0.5, zB + 0.2), v3(halfW * 0.85, y + 0.5, zA - 0.2), 0.02, undefined, 0x3a3020);
}

// ---------------------------------------------------------------------------
// GABARITS
// ---------------------------------------------------------------------------
const templates = new Map<string, Template>();

function citroen2cv(): Template {
  const pb = new PartBuilder();
  const r = 0.3;
  const hw = 0.58;
  sideBody(pb, 'paint', hw * 2, 0.3, -1.88, 1.74, [{ z: -1.2, r: 0.4 }, { z: 1.2, r: 0.4 }], [
    [1.88, 0.5], [1.82, 0.7], [1.3, 0.84], [0.66, 0.97], [0.6, 0.98], [-1.3, 0.98], [-1.7, 0.86], [-1.9, 0.5]
  ]);
  // capot nervuré plongeant
  for (let i = -2; i <= 2; i++) beam(pb, 'paint', v3(i * 0.15, 0.985, 0.66), v3(i * 0.15, 0.85, 1.8), 0.035, 1.5);
  // ailes galbées détachées de la caisse
  for (const z of [-1.2, 1.2]) {
    for (const s of [-1, 1]) {
      pb.add('paint', sharedGeo('2cvFender', () => {
        const sh = new THREE.Shape();
        sh.absarc(0, 0, 0.46, Math.PI, 0, true);
        sh.lineTo(0.38, 0);
        sh.absarc(0, 0, 0.38, 0, Math.PI, false);
        sh.closePath();
        const g = new THREE.ExtrudeGeometry(sh, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2, curveSegments: 12 });
        g.rotateY(-Math.PI / 2);
        return g;
      }), [s * (hw + 0.02) + (s > 0 ? 0.2 : 0), 0.33, z], [0, 0, 0], [1, 1, z > 0 ? 1.05 : 1.15], { uvTile: 1.5 });
    }
  }
  // phares ronds proéminents sur supports
  const headlights: THREE.Vector3[] = [];
  for (const s of [-1, 1]) {
    beam(pb, 'chrome', v3(s * 0.32, 0.86, 1.5), v3(s * 0.5, 0.92, 1.52), 0.04);
    pb.add('chrome', sharedGeo('lampPod', () => new THREE.SphereGeometry(0.11, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.6)), [s * 0.52, 0.93, 1.56], [-Math.PI / 2, 0, 0], [1, 1, 1.1]);
    pb.add('head', sharedGeo('lampDisc', () => new THREE.CircleGeometry(0.085, 14)), [s * 0.52, 0.93, 1.62]);
    headlights.push(v3(s * 0.52, 0.93, 1.66));
    pb.add('brake', sharedGeo('roundTail', () => new THREE.CylinderGeometry(0.05, 0.05, 0.04, 10).rotateX(Math.PI / 2)), [s * 0.5, 0.72, -1.92]);
    boxAt(pb, s > 0 ? 'blinkL' : 'blinkR', 0.06, 0.04, 0.04, s * 0.74, 0.62, 1.55);
    boxAt(pb, s > 0 ? 'blinkL' : 'blinkR', 0.05, 0.05, 0.03, s * 0.5, 0.6, -1.93);
  }
  // calandre à chevrons + pare-chocs chromés
  boxAt(pb, 'trim', 0.6, 0.22, 0.04, 0, 0.62, 1.86);
  for (const y of [0.66, 0.6]) {
    beam(pb, 'chrome', v3(-0.12, y - 0.03, 1.89), v3(0, y + 0.01, 1.89), 0.018);
    beam(pb, 'chrome', v3(0, y + 0.01, 1.89), v3(0.12, y - 0.03, 1.89), 0.018);
  }
  for (const z of [1.96, -1.96]) pb.add('chrome', sharedGeo('bumper2cv', () => new THREE.CylinderGeometry(0.035, 0.035, 1.42, 8).rotateZ(Math.PI / 2)), [0, 0.38, z]);
  // habitacle vitré : montants, pare-brise, vitres, capote plissée
  for (const s of [-1, 1]) {
    beam(pb, 'paint', v3(s * 0.55, 0.98, 0.6), v3(s * 0.52, 1.5, 0.3), 0.06, 1.5);
    beam(pb, 'paint', v3(s * 0.55, 0.98, -0.35), v3(s * 0.53, 1.51, -0.35), 0.07, 1.5);
    beam(pb, 'paint', v3(s * 0.53, 1.5, -1.25), v3(s * 0.56, 0.98, -1.7), 0.07, 1.5);
    beam(pb, 'paint', v3(s * 0.52, 1.5, 0.3), v3(s * 0.53, 1.5, -1.25), 0.05, 1.5);
    panel(pb, 'glass', [v3(s * 0.555, 0.99, 0.56), v3(s * 0.555, 0.99, -0.31), v3(s * 0.53, 1.47, -0.31), v3(s * 0.53, 1.47, 0.32)]);
    panel(pb, 'glass', [v3(s * 0.555, 0.99, -0.39), v3(s * 0.555, 0.99, -1.62), v3(s * 0.53, 1.47, -1.22), v3(s * 0.53, 1.47, -0.39)]);
    // poignées et lignes de portes
    boxAt(pb, 'chrome', 0.03, 0.03, 0.12, s * 0.6, 0.88, 0.45);
    boxAt(pb, 'chrome', 0.03, 0.03, 0.12, s * 0.6, 0.88, -0.5);
    for (const z of [0.6, -0.35]) boxAt(pb, 'trim', 0.012, 0.6, 0.012, s * 0.595, 0.66, z);
  }
  panel(pb, 'glass', [v3(-0.52, 0.99, 0.6), v3(0.52, 0.99, 0.6), v3(0.5, 1.48, 0.31), v3(-0.5, 1.48, 0.31)]);
  panel(pb, 'glass', [v3(0.5, 1.4, -1.32), v3(-0.5, 1.4, -1.32), v3(-0.5, 1.2, -1.55), v3(0.5, 1.2, -1.55)]);
  panel(pb, 'canvas', [v3(-0.54, 1.52, 0.3), v3(0.54, 1.52, 0.3), v3(0.54, 1.52, -1.25), v3(-0.54, 1.52, -1.25)]);
  for (let z = 0.25; z > -1.25; z -= 0.13) {
    pb.add('canvas', sharedGeo('pleat', () => new THREE.CylinderGeometry(0.035, 0.035, 1.08, 6, 1, false, 0, Math.PI).rotateZ(Math.PI / 2)), [0, 1.53, z]);
  }
  panel(pb, 'canvas', [v3(-0.54, 1.52, -1.25), v3(0.54, 1.52, -1.25), v3(0.55, 1.0, -1.72), v3(-0.55, 1.0, -1.72)]);
  seatsAndDash(pb, hw, 0.2, 0.45, -0.85, 0.92);
  // enseigne TAXI sur le toit
  boxAt(pb, 'taxiSign', 0.5, 0.16, 0.16, 0, 1.63, -0.1);
  for (const s of [-1, 1]) pb.add('taxiLabel', sharedGeo('taxiLabelPlane', () => new THREE.PlaneGeometry(0.46, 0.13)), [0, 1.63, -0.1 + s * 0.081], [0, s > 0 ? 0 : Math.PI, 0]);
  return {
    slots: pb.build(),
    wheels: [
      { x: 0.66, z: 1.2, r, w: 0.15, front: true },
      { x: -0.66, z: 1.2, r, w: 0.15, front: true },
      { x: 0.66, z: -1.2, r, w: 0.15, front: false },
      { x: -0.66, z: -1.2, r, w: 0.15, front: false }
    ],
    length: 3.9,
    frontExtent: 1.98,
    backExtent: 1.98,
    halfWidth: 0.74,
    driverSeat: v3(0.27, 0.22, -0.3),
    headlights
  };
}

function renault4l(): Template {
  const pb = new PartBuilder();
  const r = 0.3;
  const hw = 0.74;
  sideBody(pb, 'paint', hw * 2, 0.3, -1.82, 1.8, [{ z: -1.25, r: 0.39 }, { z: 1.15, r: 0.39 }], [
    [1.84, 0.8], [1.7, 0.88], [0.78, 0.94], [0.72, 0.96], [-1.74, 0.96], [-1.84, 0.4]
  ]);
  // calandre rectangulaire caractéristique avec phares intégrés
  boxAt(pb, 'trim', 1.3, 0.28, 0.05, 0, 0.66, 1.86);
  for (let i = 0; i < 4; i++) boxAt(pb, 'chrome', 0.7, 0.012, 0.02, 0, 0.58 + i * 0.05, 1.89);
  const headlights: THREE.Vector3[] = [];
  for (const s of [-1, 1]) {
    pb.add('chrome', sharedGeo('4lRing', () => new THREE.TorusGeometry(0.09, 0.015, 6, 16)), [s * 0.5, 0.66, 1.885]);
    pb.add('head', sharedGeo('4lLamp', () => new THREE.CircleGeometry(0.085, 14)), [s * 0.5, 0.66, 1.89]);
    headlights.push(v3(s * 0.5, 0.66, 1.93));
    boxAt(pb, 'brake', 0.12, 0.2, 0.04, s * 0.62, 0.72, -1.86);
    boxAt(pb, s > 0 ? 'blinkL' : 'blinkR', 0.12, 0.06, 0.04, s * 0.62, 0.58, -1.86);
    boxAt(pb, s > 0 ? 'blinkL' : 'blinkR', 0.1, 0.05, 0.04, s * 0.6, 0.5, 1.86);
    // pare-chocs tubulaires
    for (const z of [1.95, -1.92]) beam(pb, 'trim', v3(s * 0.1, 0.4, z), v3(s * 0.1, 0.4, z + (z > 0 ? -0.1 : 0.1)), 0.04);
  }
  for (const z of [1.98, -1.95]) pb.add('trim', sharedGeo('tubeBumper', () => new THREE.CylinderGeometry(0.035, 0.035, 1.46, 8).rotateZ(Math.PI / 2)), [0, 0.4, z]);
  // habitacle : vitres latérales en 3 parties + hayon incliné
  for (const s of [-1, 1]) {
    const x = s * (hw - 0.04);
    beam(pb, 'paint', v3(x, 0.96, 0.72), v3(x * 0.96, 1.46, 0.38), 0.06, 1.5);
    for (const z of [-0.3, -1.0]) beam(pb, 'paint', v3(x, 0.96, z), v3(x * 0.96, 1.47, z), 0.07, 1.5);
    beam(pb, 'paint', v3(x * 0.96, 1.47, -1.55), v3(x, 0.96, -1.79), 0.08, 1.5);
    panel(pb, 'glass', [v3(x, 0.97, 0.68), v3(x, 0.97, -0.27), v3(x * 0.96, 1.44, -0.27), v3(x * 0.96, 1.44, 0.4)]);
    panel(pb, 'glass', [v3(x, 0.97, -0.33), v3(x, 0.97, -0.97), v3(x * 0.96, 1.44, -0.97), v3(x * 0.96, 1.44, -0.33)]);
    panel(pb, 'glass', [v3(x, 0.97, -1.03), v3(x, 0.97, -1.72), v3(x * 0.96, 1.44, -1.53), v3(x * 0.96, 1.44, -1.03)]);
    boxAt(pb, 'chrome', 0.03, 0.03, 0.12, s * (hw + 0.01), 0.86, 0.35);
    boxAt(pb, 'chrome', 0.03, 0.03, 0.12, s * (hw + 0.01), 0.86, -0.6);
  }
  boxAt(pb, 'paint', hw * 1.92, 0.06, 1.98, 0, 1.49, -0.58, 0, 0, undefined, 1.5);
  panel(pb, 'glass', [v3(-0.68, 0.97, 0.72), v3(0.68, 0.97, 0.72), v3(0.66, 1.46, 0.38), v3(-0.66, 1.46, 0.38)]);
  panel(pb, 'glass', [v3(0.66, 1.44, -1.56), v3(-0.66, 1.44, -1.56), v3(-0.68, 1.0, -1.79), v3(0.68, 1.0, -1.79)]);
  seatsAndDash(pb, hw, 0.2, 0.5, -0.85, 0.9);
  roofRack(pb, hw, 1.52, 0.2, -1.3, mulberry32(44), true);
  boxAt(pb, 'taxiSign', 0.5, 0.16, 0.16, 0, 1.6, 0.3);
  for (const s of [-1, 1]) pb.add('taxiLabel', sharedGeo('taxiLabelPlane', () => new THREE.PlaneGeometry(0.46, 0.13)), [0, 1.6, 0.3 + s * 0.081], [0, s > 0 ? 0 : Math.PI, 0]);
  return {
    slots: pb.build(),
    wheels: [
      { x: 0.68, z: 1.15, r, w: 0.17, front: true },
      { x: -0.68, z: 1.15, r, w: 0.17, front: true },
      { x: 0.68, z: -1.25, r, w: 0.17, front: false },
      { x: -0.68, z: -1.25, r, w: 0.17, front: false }
    ],
    length: 3.75,
    frontExtent: 1.98,
    backExtent: 1.96,
    halfWidth: 0.76,
    driverSeat: v3(0.33, 0.22, -0.3),
    headlights
  };
}

interface VanSpec {
  L: number;
  W: number;
  H: number;
  r: number;
  zF: number;
  zR: number;
  hood: number;
  belt: number;
  placard: string;
}

/** Taxibe concurrent : Sprinter 312D, Mercedes 307D (capot) ou Mazda Bongo (cabine avancée). */
function van(spec: VanSpec): Template {
  const pb = new PartBuilder();
  const { L, W, H, r, zF, zR, hood, belt } = spec;
  const hw = W / 2;
  const front = L / 2;
  const rear = -L / 2;
  const bottom = r + 0.05;
  const cowlZ = front - hood;
  sideBody(pb, 'paint', W, bottom, rear, front - 0.04, [{ z: zR, r: r + 0.1 }, { z: zF, r: r + 0.1 }], [
    [front, bottom + 0.15], [front, belt - 0.28], [front - 0.08, belt - 0.15], [cowlZ + 0.08, belt], [rear + 0.04, belt], [rear, belt - 0.1]
  ]);
  // bande latérale colorée de la coopérative
  boxAt(pb, 'paint2', W + 0.02, 0.18, L - 0.4, 0, belt - 0.42, -0.1, 0, 0, undefined, 1.5);
  // toit, montants et vitrages
  const wsTopZ = cowlZ - (H - belt) * (hood > 0.5 ? 0.42 : 0.18);
  boxAt(pb, 'paint', W - 0.06, 0.12, wsTopZ - rear, 0, H - 0.06, (wsTopZ + rear) / 2, 0, 0, undefined, 1.5);
  for (const s of [-1, 1]) {
    const x = s * (hw - 0.03);
    beam(pb, 'paint', v3(x, belt, cowlZ), v3(x, H - 0.1, wsTopZ), 0.09, 1.5);
    const pillars = Math.round((wsTopZ - rear) / 0.95);
    for (let i = 0; i <= pillars; i++) {
      const z = rear + 0.05 + ((wsTopZ - rear - 0.3) / pillars) * i;
      beam(pb, 'paint', v3(x, belt, z), v3(x, H - 0.1, z), i === 0 ? 0.16 : 0.08, 1.5);
    }
    panel(pb, 'glass', [v3(x, belt + 0.02, cowlZ - 0.06), v3(x, belt + 0.02, rear + 0.12), v3(x, H - 0.14, rear + 0.12), v3(x, H - 0.14, wsTopZ - 0.04)]);
    // rétroviseurs sur bras
    beam(pb, 'trim', v3(s * hw, belt + 0.1, cowlZ - 0.1), v3(s * (hw + 0.22), belt + 0.28, cowlZ - 0.1), 0.03);
    boxAt(pb, 'trim', 0.07, 0.26, 0.16, s * (hw + 0.25), belt + 0.35, cowlZ - 0.1);
    boxAt(pb, 'chrome', 0.02, 0.22, 0.12, s * (hw + 0.25), belt + 0.35, cowlZ - 0.02);
    // feux
    boxAt(pb, 'brake', 0.18, 0.3, 0.05, s * (hw - 0.15), belt - 0.35, rear - 0.01);
    boxAt(pb, s > 0 ? 'blinkL' : 'blinkR', 0.18, 0.1, 0.05, s * (hw - 0.15), belt - 0.55, rear - 0.01);
    boxAt(pb, s > 0 ? 'blinkL' : 'blinkR', 0.12, 0.08, 0.06, s * (hw - 0.12), bottom + 0.42, front + 0.0);
  }
  panel(pb, 'glass', [v3(-hw + 0.06, belt + 0.02, cowlZ), v3(hw - 0.06, belt + 0.02, cowlZ), v3(hw - 0.08, H - 0.14, wsTopZ), v3(-hw + 0.08, H - 0.14, wsTopZ)]);
  // arrière : portes vitrées
  boxAt(pb, 'paint', W - 0.04, H - belt - 0.12, 0.06, 0, (H + belt) / 2 - 0.06, rear + 0.04, 0, 0, undefined, 1.5);
  for (const s of [-1, 1]) panel(pb, 'glass', [v3(s * 0.1, belt + 0.12, rear + 0.005), v3(s * (hw - 0.15), belt + 0.12, rear + 0.005), v3(s * (hw - 0.15), H - 0.3, rear + 0.005), v3(s * 0.1, H - 0.3, rear + 0.005)]);
  // calandre, phares, pare-chocs noir mat, essuie-glaces, pancarte de ligne
  const headlights: THREE.Vector3[] = [];
  boxAt(pb, 'trim', W * 0.62, 0.28, 0.05, 0, bottom + 0.45, front + 0.01);
  for (let i = 0; i < 3; i++) boxAt(pb, 'chrome', W * 0.58, 0.015, 0.03, 0, bottom + 0.38 + i * 0.07, front + 0.035);
  for (const s of [-1, 1]) {
    boxAt(pb, 'head', 0.26, 0.18, 0.04, s * (hw - 0.3), bottom + 0.45, front + 0.02);
    headlights.push(v3(s * (hw - 0.3), bottom + 0.45, front + 0.08));
  }
  boxAt(pb, 'trim', W + 0.04, 0.22, 0.2, 0, bottom + 0.1, front + 0.05);
  boxAt(pb, 'trim', W + 0.04, 0.22, 0.18, 0, bottom + 0.1, rear - 0.04);
  for (const s of [-1, 1]) {
    const wy = belt + 0.04;
    beam(pb, 'trim', v3(s * 0.05, wy, cowlZ + 0.03), v3(s * 0.55, wy + 0.08, cowlZ - 0.01), 0.02);
  }
  pb.add('placard', sharedGeo('placardPlane', () => new THREE.PlaneGeometry(0.6, 0.22)), [-hw * 0.45, belt + 0.16, cowlZ - 0.08], [-0.3, Math.PI, 0]);
  pb.add('placard', sharedGeo('placardPlane', () => new THREE.PlaneGeometry(0.6, 0.22)), [-hw * 0.45, belt + 0.16, cowlZ - 0.1], [-0.3, 0, 0]);
  seatsAndDash(pb, hw, bottom + 0.3, cowlZ - 0.35, rear + 0.8, belt - 0.1);
  for (let z = cowlZ - 1.9; z > rear + 0.6; z -= 0.8) {
    boxAt(pb, 'interior', W - 0.3, 0.14, 0.46, 0, bottom + 0.68, z, 0, 0, 0x7c2d12);
    boxAt(pb, 'interior', W - 0.3, 0.5, 0.1, 0, bottom + 0.95, z - 0.25, 0, 0, 0x6b2810);
  }
  roofRack(pb, hw, H, wsTopZ - 0.3, rear + 0.3, mulberry32(spec.L * 100), true);
  return {
    slots: pb.build(),
    wheels: [
      { x: hw - 0.12, z: zF, r, w: 0.21, front: true },
      { x: -hw + 0.12, z: zF, r, w: 0.21, front: true },
      { x: hw - 0.14, z: zR, r, w: 0.24, front: false },
      { x: -hw + 0.14, z: zR, r, w: 0.24, front: false }
    ],
    length: L,
    frontExtent: L * 0.5 + 0.08,
    backExtent: L * 0.5 + 0.08,
    halfWidth: hw + 0.03,
    driverSeat: v3(hw * 0.45, bottom + 0.38, cowlZ - 0.95),
    headlights
  };
}

/** Camionnette plateau bâchée. */
function pickup(): Template {
  const pb = new PartBuilder();
  const r = 0.35;
  const hw = 0.86;
  const belt = 1.15;
  sideBody(pb, 'paint', hw * 2, 0.42, 0.2, 2.42, [{ z: 1.6, r: 0.45 }], [[2.45, 0.95], [2.1, 1.1], [1.3, belt], [0.2, belt]]);
  // cabine
  boxAt(pb, 'paint', hw * 2 - 0.06, 0.1, 1.0, 0, 1.92, 0.75, 0, 0, undefined, 1.5);
  boxAt(pb, 'paint', hw * 2 - 0.04, 0.8, 0.08, 0, 1.52, 0.24, 0, 0, undefined, 1.5);
  for (const s of [-1, 1]) {
    const x = s * (hw - 0.03);
    beam(pb, 'paint', v3(x, belt, 1.3), v3(x, 1.9, 1.2), 0.08, 1.5);
    panel(pb, 'glass', [v3(x, belt + 0.03, 1.26), v3(x, belt + 0.03, 0.3), v3(x, 1.86, 0.3), v3(x, 1.86, 1.18)]);
    boxAt(pb, 'brake', 0.14, 0.24, 0.04, s * (hw - 0.12), 0.8, -2.5);
    boxAt(pb, s > 0 ? 'blinkL' : 'blinkR', 0.14, 0.08, 0.04, s * (hw - 0.12), 0.62, -2.5);
    boxAt(pb, s > 0 ? 'blinkL' : 'blinkR', 0.12, 0.07, 0.05, s * (hw - 0.1), 0.88, 2.45);
    beam(pb, 'trim', v3(s * hw, 1.3, 1.25), v3(s * (hw + 0.2), 1.45, 1.25), 0.03);
    boxAt(pb, 'trim', 0.06, 0.22, 0.14, s * (hw + 0.22), 1.5, 1.25);
  }
  panel(pb, 'glass', [v3(-hw + 0.06, belt + 0.03, 1.3), v3(hw - 0.06, belt + 0.03, 1.3), v3(hw - 0.08, 1.88, 1.2), v3(-hw + 0.08, 1.88, 1.2)]);
  const headlights: THREE.Vector3[] = [];
  boxAt(pb, 'trim', hw * 1.2, 0.26, 0.04, 0, 0.82, 2.46);
  for (const s of [-1, 1]) {
    boxAt(pb, 'head', 0.24, 0.16, 0.04, s * (hw - 0.28), 0.86, 2.46);
    headlights.push(v3(s * (hw - 0.28), 0.86, 2.5));
  }
  boxAt(pb, 'trim', hw * 2 + 0.04, 0.2, 0.18, 0, 0.5, 2.5);
  seatsAndDash(pb, hw, 0.5, 1.0, 0.55, belt - 0.08);
  // plateau à ridelles en bois + bâche sur arceaux
  boxAt(pb, 'trim', hw * 2, 0.14, 2.7, 0, 0.78, -1.15);
  boxAt(pb, 'wood', hw * 2, 0.08, 2.7, 0, 0.88, -1.15, 0, 0, undefined, 1);
  for (const s of [-1, 1]) for (const y of [1.05, 1.3]) boxAt(pb, 'wood', 0.05, 0.16, 2.7, s * (hw - 0.03), y, -1.15, 0, 0, undefined, 1);
  for (const y of [1.05, 1.3]) boxAt(pb, 'wood', hw * 2, 0.16, 0.05, 0, y, -2.48, 0, 0, undefined, 1);
  pb.add('tarp', sharedGeo('tarp', () => new THREE.CylinderGeometry(0.86, 0.86, 2.7, 16, 1, true, Math.PI / 2, Math.PI).rotateX(Math.PI / 2)), [0, 1.38, -1.15], [0, 0, 0], [1, 0.75, 1]);
  pb.add('tarp', sharedGeo('tarpBack', () => new THREE.CircleGeometry(0.86, 16, 0, Math.PI)), [0, 1.38, -2.5], [0, Math.PI, 0], [1, 0.75, 1]);
  // pneu de secours et bagages
  for (const z of [-0.4, -1.4]) boxAt(pb, 'props', 0.5, 0.35, 0.45, 0.3, 1.1, z, 0, 0.3, 0xd8c3a5);
  return {
    slots: pb.build(),
    wheels: [
      { x: hw - 0.12, z: 1.6, r, w: 0.2, front: true },
      { x: -hw + 0.12, z: 1.6, r, w: 0.2, front: true },
      { x: hw - 0.12, z: -1.3, r, w: 0.22, front: false },
      { x: -hw + 0.12, z: -1.3, r, w: 0.22, front: false }
    ],
    length: 5.0,
    frontExtent: 2.58,
    backExtent: 2.5,
    halfWidth: hw + 0.03,
    driverSeat: v3(0.38, 0.58, 0.65),
    headlights
  };
}

function scooter(): Template {
  const pb = new PartBuilder();
  // plancher, tablier avant, carénage arrière, selle, guidon
  boxAt(pb, 'paint', 0.32, 0.08, 0.6, 0, 0.32, 0.05, 0, 0, undefined, 1);
  beam(pb, 'paint', v3(0, 0.32, 0.38), v3(0, 1.0, 0.55), 0.38, 1);
  pb.add('paint', sharedGeo('scootRear', () => new THREE.SphereGeometry(0.3, 12, 8)), [0, 0.55, -0.45], [0, 0, 0], [0.75, 0.75, 1.35], { uvTile: 1 });
  boxAt(pb, 'interior', 0.26, 0.1, 0.55, 0, 0.82, -0.35, 0, 0, 0x151515);
  beam(pb, 'chrome', v3(0, 0.25, 0.68), v3(0, 1.05, 0.55), 0.04);
  beam(pb, 'trim', v3(-0.32, 1.08, 0.52), v3(0.32, 1.08, 0.52), 0.035);
  pb.add('head', sharedGeo('scootLamp', () => new THREE.CircleGeometry(0.07, 12)), [0, 1.0, 0.62]);
  boxAt(pb, 'brake', 0.14, 0.06, 0.04, 0, 0.62, -0.86);
  boxAt(pb, 'blinkL', 0.05, 0.04, 0.04, 0.2, 1.0, 0.6);
  boxAt(pb, 'blinkR', 0.05, 0.04, 0.04, -0.2, 1.0, 0.6);
  return {
    slots: pb.build(),
    wheels: [
      { x: 0, z: 0.68, r: 0.22, w: 0.1, front: true },
      { x: 0, z: -0.62, r: 0.22, w: 0.11, front: false }
    ],
    length: 1.9,
    frontExtent: 0.9,
    backExtent: 0.86,
    halfWidth: 0.34,
    driverSeat: v3(0, 0.38, -0.3),
    headlights: [v3(0, 1.0, 0.68)]
  };
}

/** Charrette à zébus (sarety) : caisse en bois, grandes roues à rayons, deux zébus attelés. */
function sarety(): Template {
  const pb = new PartBuilder();
  boxAt(pb, 'wood', 1.5, 0.1, 2.5, 0, 0.95, -0.6, 0, 0, undefined, 1);
  for (const s of [-1, 1]) {
    boxAt(pb, 'wood', 0.06, 0.4, 2.5, s * 0.74, 1.2, -0.6, 0, 0, undefined, 1);
    for (let z = -1.8; z <= 0.6; z += 0.6) boxAt(pb, 'wood', 0.07, 0.5, 0.07, s * 0.74, 1.15, z, 0, 0, undefined, 1);
  }
  boxAt(pb, 'wood', 1.5, 0.4, 0.06, 0, 1.2, -1.84, 0, 0, undefined, 1);
  // timon et joug
  beam(pb, 'wood', v3(0, 0.95, 0.6), v3(0, 1.05, 2.6), 0.1, 1);
  boxAt(pb, 'wood', 1.7, 0.1, 0.12, 0, 1.25, 2.55, 0, 0, undefined, 1);
  // chargement : sacs de charbon et bottes de foin
  for (let i = 0; i < 4; i++) {
    pb.add('props', sharedGeo('rackSack', () => new THREE.SphereGeometry(0.3, 8, 6)), [(i % 2 ? 0.35 : -0.35), 1.25, -0.3 - Math.floor(i / 2) * 0.7], [0, i, 0], [1.1, 0.6, 0.8], { color: i % 2 ? 0x2a2622 : 0xd9c27a });
  }
  // deux zébus (corps, bosse, tête, cornes, oreilles, queue) — pattes animées séparément
  const legPivots: THREE.Vector3[] = [];
  const hide = [0x8a5a3a, 0xd8cfc0, 0x3a2a20, 0x6b4a32];
  [-0.48, 0.48].forEach((x, k) => {
    const c = hide[k];
    const z0 = 3.4;
    pb.add('props', sharedGeo('zebuBody', () => new THREE.SphereGeometry(0.5, 14, 10)), [x, 1.05, z0], [0, 0, 0], [0.62, 0.72, 1.55], { color: c });
    pb.add('props', sharedGeo('zebuHump', () => new THREE.SphereGeometry(0.2, 10, 8)), [x, 1.48, z0 + 0.45], [0, 0, 0], [0.8, 1, 1.1], { color: c });
    pb.add('props', sharedGeo('zebuNeck', () => new THREE.CylinderGeometry(0.15, 0.22, 0.5, 8)), [x, 1.2, z0 + 0.85], [0.9, 0, 0], [1, 1, 1], { color: c });
    pb.add('props', sharedGeo('zebuHead', () => new THREE.BoxGeometry(0.22, 0.26, 0.42)), [x, 1.18, z0 + 1.15], [0.35, 0, 0], [1, 1, 1], { color: c });
    pb.add('props', sharedGeo('zebuMuzzle', () => new THREE.SphereGeometry(0.11, 8, 6)), [x, 1.05, z0 + 1.33], [0, 0, 0], [1, 0.8, 1], { color: 0x2a201a });
    pb.add('props', sharedGeo('zebuDewlap', () => new THREE.BoxGeometry(0.06, 0.32, 0.4)), [x, 0.82, z0 + 0.6], [0.2, 0, 0], [1, 1, 1], { color: c });
    for (const s of [-1, 1]) {
      pb.add('props', sharedGeo('zebuHorn', () => new THREE.TorusGeometry(0.16, 0.025, 5, 10, Math.PI * 0.7)), [x + s * 0.12, 1.36, z0 + 1.08], [0, 0, s > 0 ? 0.1 : Math.PI - 0.1], [1, 1, 1], { color: 0xe6dcc6 });
      pb.add('props', sharedGeo('zebuEar', () => new THREE.SphereGeometry(0.07, 6, 4)), [x + s * 0.15, 1.24, z0 + 1.02], [0, 0, 0], [1.4, 0.5, 0.6], { color: c });
    }
    beam(pb, 'props', v3(x, 1.15, z0 - 0.72), v3(x, 0.6, z0 - 0.85), 0.04, undefined, c);
    for (const [lx, lz] of [[0.16, 0.5], [-0.16, 0.5], [0.16, -0.5], [-0.16, -0.5]]) legPivots.push(v3(x + lx, 0.85, z0 + lz));
  });
  return {
    slots: pb.build(),
    wheels: [
      { x: 0.86, z: -0.6, r: 0.62, w: 0.12, front: false, wooden: true },
      { x: -0.86, z: -0.6, r: 0.62, w: 0.12, front: false, wooden: true }
    ],
    length: 6.6,
    frontExtent: 4.78,
    backExtent: 1.85,
    halfWidth: 0.92,
    driverSeat: v3(0.2, 0.6, 0.45),
    headlights: [],
    legPivots
  };
}

function getTemplate(type: TrafficVehicleType, placard: string): Template {
  const key = type === 'sprinter' || type === 'bongo' || type === 'mercedes307' ? `${type}:${placard}` : type;
  const cached = templates.get(key);
  if (cached) return cached;
  let t: Template;
  switch (type) {
    case '2cv':
      t = citroen2cv();
      break;
    case '4l':
      t = renault4l();
      break;
    case 'sprinter':
      t = van({ L: 5.9, W: 1.99, H: 2.62, r: 0.37, zF: 1.95, zR: -1.6, hood: 0.95, belt: 1.25, placard });
      break;
    case 'mercedes307':
      t = van({ L: 5.3, W: 1.95, H: 2.42, r: 0.37, zF: 1.7, zR: -1.45, hood: 1.05, belt: 1.22, placard });
      break;
    case 'bongo':
      t = van({ L: 4.6, W: 1.72, H: 2.1, r: 0.33, zF: 1.35, zR: -1.3, hood: 0.18, belt: 1.12, placard });
      break;
    case 'pickup':
      t = pickup();
      break;
    case 'scooter':
      t = scooter();
      break;
    default:
      t = sarety();
  }
  templates.set(key, t);
  return t;
}

/** Roue : pneu caoutchouc + jante métallique + enjoliveur (ou roue en bois à rayons). */
function wheelGeos(r: number, w: number, wooden: boolean) {
  return sharedGeo(`wheel:${r}:${w}:${wooden}`, () => {
    const pb = new PartBuilder();
    if (wooden) {
      pb.add('wood', new THREE.TorusGeometry(r - 0.04, 0.05, 6, 20), [0, 0, 0], [0, Math.PI / 2, 0], [1, 1, 2]);
      for (let i = 0; i < 10; i++) pb.add('wood', new THREE.BoxGeometry(0.04, r * 1.9, 0.04), [0, 0, 0], [(i / 10) * Math.PI, 0, 0]);
      pb.add('wood', new THREE.CylinderGeometry(0.09, 0.09, w * 1.6, 10), [0, 0, 0], [0, 0, Math.PI / 2]);
      return pb.build().get('wood')!;
    }
    const hw = w / 2;
    const prof = [
      [r * 0.62, -hw * 0.85], [r * 0.85, -hw], [r * 0.98, -hw * 0.8], [r, -hw * 0.4], [r, hw * 0.4], [r * 0.98, hw * 0.8], [r * 0.85, hw], [r * 0.62, hw * 0.85]
    ].map(([a, b]) => new THREE.Vector2(a, b));
    pb.add('rubber', new THREE.LatheGeometry(prof, 20), [0, 0, 0], [0, 0, Math.PI / 2]);
    return pb.build().get('rubber')!;
  });
}

function rimGeo(r: number, w: number) {
  return sharedGeo(`rim:${r}:${w}`, () => {
    const pb = new PartBuilder();
    pb.add('m', new THREE.CylinderGeometry(r * 0.62, r * 0.62, w * 0.8, 16), [0, 0, 0], [0, 0, Math.PI / 2]);
    pb.add('m', new THREE.SphereGeometry(r * 0.38, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.35), [w * 0.42, 0, 0], [0, 0, -Math.PI / 2], [1, 0.6, 1]);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      pb.add('m', new THREE.CylinderGeometry(0.014, 0.014, 0.03, 6), [w * 0.42, Math.cos(a) * r * 0.42, Math.sin(a) * r * 0.42], [0, 0, Math.PI / 2]);
    }
    return pb.build().get('m')!;
  });
}

const taxiLabelMat = () =>
  canvasMaterial('taxiLabel', 128, 36, (c) => {
    c.fillStyle = '#f2c230';
    c.fillRect(0, 0, 128, 36);
    c.fillStyle = '#111';
    c.font = 'bold 28px sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('TAXI', 64, 19);
  }, { emissive: 0x332200 });

const TAXI_CREAM = [0xf3ead8, 0xf6eedc, 0xece0c8];
// blancs plafonnés vers #E0E0E0 : plus clairs, ils saturaient sous les phares la nuit
const VAN_WHITE = [0xe0ded8, 0xd8d6d0, 0xe2ded4];
const COOP_COLORS = [0x1d7ec2, 0x2e8b57, 0xc0392b, 0xd98a1f, 0x6b4c8a];
const UTILITY_COLORS = [0xe0ded8, 0x2b5d9a, 0x3a6b45, 0x9a3b26, 0x8a8f94];
const PLACARDS = ['119 ANKATSO', '194', '147', '133 ANALAKELY', '192'];

/**
 * Construit un véhicule du trafic prêt à animer.
 */
export function buildTrafficVehicle(type: TrafficVehicleType, seed: number, isGolden: boolean): TrafficVehicleRig {
  const rand = mulberry32(seed * 313 + 11);
  const placard = PLACARDS[seed % PLACARDS.length];
  const t = getTemplate(type, placard);
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const paintHex =
    type === '2cv' || type === '4l'
      ? TAXI_CREAM[seed % TAXI_CREAM.length]
      : type === 'sprinter' || type === 'bongo' || type === 'mercedes307'
        ? VAN_WHITE[seed % VAN_WHITE.length]
        : type === 'scooter'
          ? [0xb91c1c, 0x111827, 0x1e3a8a, 0xe5e7eb][seed % 4]
          : UTILITY_COLORS[seed % UTILITY_COLORS.length];
  const brakeMat = new THREE.MeshStandardMaterial({ color: 0x7f1010, emissive: 0xff1a1a, emissiveIntensity: isGolden ? 0.9 : 0.25, roughness: 0.3 });
  const blinkLeft = new THREE.MeshStandardMaterial({ color: 0xb36b00, emissive: 0xffa21a, emissiveIntensity: 0, roughness: 0.3 });
  const blinkRight = blinkLeft.clone();

  t.slots.forEach((geo, slot) => {
    let mat: THREE.Material;
    switch (slot) {
      case 'paint':
        mat = matCarPaint(paintHex);
        break;
      case 'paint2':
        mat = matCarPaint(COOP_COLORS[seed % COOP_COLORS.length]);
        break;
      case 'glass':
        mat = matCarGlass();
        break;
      case 'chrome':
        mat = matChrome();
        break;
      case 'trim':
        mat = matTrim();
        break;
      case 'iron':
        mat = matIron();
        break;
      case 'head':
        mat = matLamp(0xfff1cf, 2.4);
        break;
      case 'brake':
        mat = brakeMat;
        break;
      case 'blinkL':
        mat = blinkLeft;
        break;
      case 'blinkR':
        mat = blinkRight;
        break;
      case 'taxiSign':
        mat = matLamp(0xff8a1e, 1.6);
        break;
      case 'taxiLabel':
        mat = taxiLabelMat();
        break;
      case 'placard':
        mat = matLinePlacard(placard);
        break;
      case 'canvas':
        mat = matPlain(0x2b2a28, 0.96, 0, { side: THREE.DoubleSide });
        break;
      case 'tarp':
        mat = matPlain([0x2b5d9a, 0x3a6b45, 0x8a3a2a][seed % 3], 0.95, 0, { side: THREE.DoubleSide });
        break;
      case 'wood':
        mat = matWood();
        break;
      default:
        mat = matVertexColor(0.8);
    }
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = slot === 'paint' || slot === 'props' || slot === 'wood' || slot === 'tarp';
    m.receiveShadow = slot === 'paint';
    body.add(m);
  });

  // roues indépendantes : pivot de braquage → rotation
  const spinners: THREE.Object3D[] = [];
  const steerPivots: THREE.Object3D[] = [];
  for (const w of t.wheels) {
    const pivot = new THREE.Group();
    pivot.position.set(w.x, w.r, w.z);
    root.add(pivot);
    const spin = new THREE.Group();
    pivot.add(spin);
    const tire = new THREE.Mesh(wheelGeos(w.r, w.w, !!w.wooden), w.wooden ? matWood() : matRubber());
    tire.castShadow = true;
    spin.add(tire);
    if (!w.wooden) {
      const rim = new THREE.Mesh(rimGeo(w.r, w.w), matChrome());
      if (w.x < 0) rim.rotation.y = Math.PI;
      spin.add(rim);
    }
    spinners.push(spin);
    if (w.front) steerPivots.push(pivot);
  }

  // conducteur (visible à travers les vitres)
  let driver: ArticulatedPersonRig | null = null;
  if (t.driverSeat) {
    const lite = type !== 'scooter' && type !== 'sarety';
    driver = createArticulatedPerson({ seed: seed * 17 + 3, seated: true, lite, role: type === 'sarety' ? 'elder' : 'commuter', gender: rand() < 0.8 ? 'm' : 'f' });
    driver.group.position.copy(t.driverSeat);
    if (type === 'scooter') {
      driver.leftArm.rotation.set(-1.0, 0, 0.25);
      driver.rightArm.rotation.set(-1.0, 0, -0.25);
      driver.leftElbow.rotation.x = -0.4;
      driver.rightElbow.rotation.x = -0.4;
      driver.torso.rotation.x = 0.15;
    } else {
      driver.leftArm.rotation.set(-0.75, 0, 0.1);
      driver.rightArm.rotation.set(-0.75, 0, -0.1);
      driver.leftElbow.rotation.x = -0.7;
      driver.rightElbow.rotation.x = -0.7;
    }
    body.add(driver.group);
  }

  // halos de phares, visibles lampes allumées (matériau partagé, piloté par applyTimeOfDay)
  const glows: THREE.Sprite[] = [];
  const glowMat = glowSpriteMaterial();
  for (const p of t.headlights) {
    const s = new THREE.Sprite(glowMat);
    s.position.copy(p);
    s.scale.setScalar(0.9);
    body.add(s);
    glows.push(s);
  }

  // pattes de zébus
  const legs: THREE.Object3D[] = [];
  if (t.legPivots) {
    const legGeo = sharedGeo('zebuLeg', () => {
      const pb = new PartBuilder();
      pb.add('l', new THREE.CylinderGeometry(0.07, 0.05, 0.82, 7), [0, -0.41, 0]);
      pb.add('l', new THREE.CylinderGeometry(0.055, 0.06, 0.08, 7), [0, -0.84, 0], [0, 0, 0], [1, 1, 1], { color: 0x1a1410 });
      return pb.build().get('l')!;
    });
    t.legPivots.forEach((p, i) => {
      const leg = new THREE.Mesh(legGeo, matPlain([0x8a5a3a, 0xd8cfc0][Math.floor(i / 4)], 0.9, 0, { vertexColors: true }));
      leg.position.copy(p);
      leg.castShadow = true;
      body.add(leg);
      legs.push(leg);
    });
  }

  const spec: Record<TrafficVehicleType, [number, number]> = {
    '2cv': [780, 7.8 + (seed % 3) * 1.2],
    '4l': [800, 8.5 + (seed % 4) * 1.1],
    sprinter: [2300, 7.4 + (seed % 3) * 1.0],
    mercedes307: [2200, 7.0 + (seed % 3) * 1.0],
    bongo: [1600, 7.6 + (seed % 3) * 1.1],
    pickup: [1900, 7.2 + (seed % 3) * 1.0],
    scooter: [190, 8.2 + (seed % 3) * 1.4],
    sarety: [900, 1.5 + (seed % 2) * 0.3]
  };
  const [mass, baseSpeed] = spec[type];

  return {
    type,
    root,
    body,
    spinners,
    steerPivots,
    wheelRadius: t.wheels[0].r,
    length: t.length,
    frontExtent: t.frontExtent ?? t.length * 0.5,
    backExtent: t.backExtent ?? t.length * 0.5,
    halfWidth: t.halfWidth,
    mass,
    baseSpeed,
    brakeMat,
    blinkLeft,
    blinkRight,
    driver,
    glows,
    legs
  };
}

let glowMatCache: THREE.SpriteMaterial | null = null;
function glowSpriteMaterial(): THREE.SpriteMaterial {
  if (!glowMatCache) {
    glowMatCache = nightGlow(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        color: 0xffe4b0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0.85
      })
    );
  }
  return glowMatCache;
}
