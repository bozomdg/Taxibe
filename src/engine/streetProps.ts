import * as THREE from 'three';
import { createArticulatedPerson } from './malagasyCharacters';
import { mergeRigid } from './mergeRigid';

const rnd = (n: number) => {
  const x = Math.sin(n * 91.7 + 47.3) * 24634.6345;
  return x - Math.floor(x);
};

// ---------------------------------------------------------------- Feuillages

let leafAlpha: THREE.CanvasTexture | null = null;

/** Matière de feuillage ; la teinte vient de `color` et/ou de la couleur d'instance. */
export function leafMaterial(color = 0xffffff): THREE.MeshStandardMaterial {
  if (!leafAlpha) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#fff';
    for (let i = 0; i < 150; i++) {
      const r = Math.sqrt(rnd(i)) * 104;
      const a = rnd(i + 200) * Math.PI * 2;
      ctx.beginPath();
      ctx.ellipse(128 + Math.cos(a) * r, 128 + Math.sin(a) * r, 17, 8, rnd(i + 400) * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    leafAlpha = new THREE.CanvasTexture(canvas);
  }
  return new THREE.MeshStandardMaterial({ color, vertexColors: true, alphaMap: leafAlpha, alphaTest: 0.4, roughness: 0.85 });
}

/**
 * Houppier : cartes de feuilles tournées vers l'extérieur autour de boules [x, y, z, rayon],
 * sur un cœur sombre qui bouche les trous. Les normales suivent la boule : ombrage doux.
 */
export function leafCrown(
  puffs: [number, number, number, number][],
  cards: number,
  size: number,
  [sx, sy] = [1, 1]
): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const bottom = Math.min(...puffs.map((p) => p[1] - p[3] * sy));
  const height = Math.max(...puffs.map((p) => p[1] + p[3] * sy)) - bottom;
  const dir = new THREE.Vector3();
  const facing = new THREE.Vector3();
  const front = new THREE.Vector3(0, 0, 1);
  const turn = new THREE.Quaternion();
  const spin = new THREE.Quaternion();
  const corner = new THREE.Vector3();
  let seed = 0;
  const vertex = (x: number, y: number, z: number, n: THREE.Vector3, u: number, v: number, shade: number) => {
    pos.push(x, y, z);
    nor.push(n.x, n.y, n.z);
    uv.push(u, v);
    // Plus sombre vers le bas, comme sous un vrai feuillage
    const s = shade * (0.6 + 0.45 * ((y - bottom) / height));
    col.push(s, s, s);
  };
  for (const [px, py, pz, r] of puffs) {
    const core = new THREE.IcosahedronGeometry(r * 0.8, 1).attributes.position;
    for (let i = 0; i < core.count; i++) {
      corner.fromBufferAttribute(core, i);
      dir.copy(corner).normalize();
      vertex(px + corner.x * sx, py + corner.y * sy, pz + corner.z * sx, dir, 0.5, 0.5, 0.55);
    }
    for (let c = 0; c < cards; c++) {
      seed++;
      const y = 1 - (2 * c + 1) / cards;
      const ring = Math.sqrt(1 - y * y);
      const a = c * 2.39996;
      dir.set(Math.cos(a) * ring, y, Math.sin(a) * ring);
      facing.set(dir.x + (rnd(seed) - 0.5) * 0.9, dir.y + (rnd(seed + 0.3) - 0.5) * 0.9, dir.z + (rnd(seed + 0.6) - 0.5) * 0.9);
      turn.setFromUnitVectors(front, facing.normalize()).multiply(spin.setFromAxisAngle(front, rnd(seed + 0.1) * 6.28));
      const s = size * (0.75 + rnd(seed + 0.2) * 0.5);
      const reach = r * (0.82 + rnd(seed + 0.4) * 0.22);
      const shade = 0.8 + rnd(seed + 0.5) * 0.35;
      for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
        corner.set((u - 0.5) * s, (v - 0.5) * s, 0).applyQuaternion(turn);
        vertex(px + dir.x * reach * sx + corner.x, py + dir.y * reach * sy + corner.y, pz + dir.z * reach * sx + corner.z, dir, u, v, shade);
      }
    }
  }
  return new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    .setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    .setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    .setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
}

// ---------------------------------------------------------------- Étals

const stallMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });

/** [bâche, comptoir, marchandises…] */
const STALLS: number[][] = [
  [0xd9412b, 0x2f7d4f, 0xf59e0b, 0xfacc15, 0xe0455e, 0xfb923c, 0x84cc16],
  [0x2563a8, 0xc98a2b, 0xdc2626, 0x4d7c0f, 0xf97316, 0x65a30d, 0x7e22ce],
  [0x2f8f57, 0x9b3d2a, 0xd6a35c, 0xb87333, 0xe8d5a8, 0x8a5a33, 0xf3ead8],
  [0xe0a020, 0x2b6cb0, 0xef4444, 0x38bdf8, 0xfde047, 0x22c55e, 0xf8fafc]
];

/** Étal garni (2,6 × 2,1 m, façade vers +z, sol à y = 0) avec son marchand */
function createStall(model: number): THREE.BufferGeometry {
  const [tarp, paint, ...goods] = STALLS[model];
  const stall = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number, tilt = 0) => {
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color }));
    mesh.position.set(x, y, z);
    mesh.rotation.x = tilt;
    stall.add(mesh);
  };
  const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
  const WOOD = 0x8a6238;
  // Socle enterré (terrain en pente), fond, joues, poteaux, comptoir
  add(box(2.7, 2.2, 2.2), 0x8d8578, 0, -1.01, 0);
  add(box(2.6, 2.3, 0.07), WOOD, 0, 1.2, -1.0);
  [-1.27, 1.27].forEach((x) => {
    add(box(0.06, 1.0, 1.9), paint, x, 0.58, 0);
    add(box(0.07, 2.2, 0.07), 0x6b4a2a, x, 1.15, 0.95);
  });
  add(box(2.5, 0.78, 0.5), paint, 0, 0.48, 0.66);
  add(box(2.6, 0.05, 0.72), 0xb98b52, 0, 0.89, 0.66);
  // Bâche rayée, penchée vers la rue
  for (let i = 0; i < 8; i++) add(box(0.38, 0.05, 3.0), i % 2 ? 0xf5efe0 : tarp, (i - 3.5) * 0.38, 2.42, 0.28, 0.13);
  // Cagettes garnies sur le comptoir
  const heap = new THREE.SphereGeometry(0.2, 7, 3, 0, Math.PI * 2, 0, Math.PI / 2);
  const fruit = new THREE.IcosahedronGeometry(0.075, 0);
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 0.49;
    add(box(0.45, 0.1, 0.52), WOOD, x, 0.98, 0.68, 0.22);
    add(heap, goods[i], x, 1.0, 0.66, 0.22);
    for (let k = 0; k < 4; k++) add(fruit, goods[i], x + (rnd(i * 4 + k) - 0.5) * 0.24, 1.1 + rnd(i + k * 7) * 0.08, 0.6 + rnd(i * 9 + k) * 0.18);
  }
  // Étagères du fond et sachets pendus
  [1.2, 1.65].forEach((y, row) => {
    add(box(2.45, 0.04, 0.3), WOOD, 0, y, -0.82);
    for (let i = 0; i < 9; i++) add(box(0.14, 0.2 + rnd(i + row) * 0.1, 0.14), goods[(i + row * 2) % 5], (i - 4) * 0.26, y + 0.14, -0.82);
  });
  for (let i = 0; i < 7; i++) add(box(0.13, 0.22, 0.06), goods[i % 5], (i - 3) * 0.36, 2.02, 0.98);

  const vendor = createArticulatedPerson(45 + model * 4);
  vendor.group.position.set(0.45 - model * 0.3, 0.09, -0.15);
  vendor.leftArm.rotation.x = vendor.rightArm.rotation.x = -0.75;
  stall.add(vendor.group);

  mergeRigid(stall, [], stallMat);
  return (stall.children[0] as THREE.Mesh).geometry;
}

/** Pose des étals (façade orientée selon `yaw`), par tronçons de 400 m pour ne dessiner que les proches. */
export function addStalls(parent: THREE.Object3D, spots: { pos: THREE.Vector3; yaw: number }[]): void {
  const batches = new Map<string, typeof spots>();
  spots.forEach((s, i) => {
    const key = `${i % STALLS.length}|${Math.floor(s.pos.z / 400)}`;
    batches.set(key, [...(batches.get(key) ?? []), s]);
  });
  const models = STALLS.map((_, i) => createStall(i));
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  batches.forEach((list, key) => {
    const mesh = new THREE.InstancedMesh(models[parseInt(key)], stallMat, list.length);
    list.forEach((s, i) => {
      mesh.setMatrixAt(i, new THREE.Matrix4().compose(s.pos, new THREE.Quaternion().setFromAxisAngle(up, s.yaw), one));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
  });
}
