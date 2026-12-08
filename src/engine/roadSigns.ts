import * as THREE from 'three';
import type { RoadQuery } from './vehiclePhysics';
import { canvasMaterial, matPlain, sharedGeo } from './pbrMaterials';

/**
 * Signalisation routière 3D : panneaux sur poteau galvanisé (textures canvas en cache,
 * un InstancedMesh par type) et passages cloutés peints là où les piétons traversent.
 */

export type SignPanel = 'pedestrian' | 'danger' | 'children' | 'limit30' | 'limit40' | 'police' | 'halte';

export interface SignSpec {
  /** Position le long de la route (m) */
  z: number;
  /** Sens de circulation concerné : panneau sur son trottoir de droite, face au conducteur */
  dir: 1 | -1;
  /** Panneaux empilés de haut en bas */
  panels: SignPanel[];
}

type Shape = 'tri' | 'disc' | 'plate';
const SHAPE: Record<SignPanel, Shape> = {
  pedestrian: 'tri',
  danger: 'tri',
  children: 'tri',
  limit30: 'disc',
  limit40: 'disc',
  police: 'plate',
  halte: 'plate'
};
/** Taille en mètres, puis en pixels de canvas */
const SIZE: Record<Shape, [number, number, number, number]> = {
  tri: [1.15, 1.15, 256, 256],
  disc: [0.9, 0.9, 256, 256],
  plate: [0.95, 0.36, 256, 96]
};
const POLE_H = 2.6;
const INK = '#141414';
const RED = '#c8102e';

const triangle = (c: CanvasRenderingContext2D) => {
  c.beginPath();
  c.moveTo(128, 22);
  c.lineTo(238, 212);
  c.lineTo(18, 212);
  c.closePath();
};

/** Triangle de danger : fond blanc, bordure rouge à coins arrondis. */
const warning = (c: CanvasRenderingContext2D) => {
  triangle(c);
  c.fillStyle = '#f7f5ef';
  c.fill();
  c.lineJoin = 'round';
  c.lineWidth = 30;
  c.strokeStyle = RED;
  c.stroke();
};

/** Pictogramme de piéton en marche ; `s` = échelle. */
const walker = (c: CanvasRenderingContext2D, x: number, top: number, s: number) => {
  c.fillStyle = INK;
  c.strokeStyle = INK;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.lineWidth = 12 * s;
  c.beginPath();
  c.arc(x, top + 12 * s, 11 * s, 0, Math.PI * 2);
  c.fill();
  c.beginPath();
  c.moveTo(x - 3 * s, top + 30 * s);
  c.lineTo(x - 9 * s, top + 64 * s);
  c.lineTo(x - 27 * s, top + 94 * s);
  c.moveTo(x - 9 * s, top + 64 * s);
  c.lineTo(x + 13 * s, top + 91 * s);
  c.moveTo(x - 4 * s, top + 36 * s);
  c.lineTo(x - 24 * s, top + 56 * s);
  c.moveTo(x - 4 * s, top + 36 * s);
  c.lineTo(x + 18 * s, top + 50 * s);
  c.stroke();
};

const limit = (c: CanvasRenderingContext2D, txt: string) => {
  c.beginPath();
  c.arc(128, 128, 121, 0, Math.PI * 2);
  c.fillStyle = '#f7f5ef';
  c.fill();
  c.beginPath();
  c.arc(128, 128, 106, 0, Math.PI * 2);
  c.lineWidth = 30;
  c.strokeStyle = RED;
  c.stroke();
  c.fillStyle = INK;
  c.font = 'bold 118px Arial, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(txt, 128, 136);
};

const plate = (c: CanvasRenderingContext2D, txt: string) => {
  c.fillStyle = '#1d4ea8';
  c.fillRect(0, 0, 256, 96);
  c.strokeStyle = '#f7f5ef';
  c.lineWidth = 7;
  c.strokeRect(7, 7, 242, 82);
  c.fillStyle = '#f7f5ef';
  c.font = 'bold 54px Arial, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(txt, 128, 52);
};

const PAINT: Record<SignPanel, (c: CanvasRenderingContext2D) => void> = {
  pedestrian: (c) => {
    warning(c);
    walker(c, 130, 74, 1);
    for (let i = 0; i < 5; i++) {
      const x = 72 + i * 24;
      c.beginPath();
      c.moveTo(x, 192);
      c.lineTo(x + 14, 192);
      c.lineTo(x + 20, 178);
      c.lineTo(x + 6, 178);
      c.fill();
    }
  },
  danger: (c) => {
    warning(c);
    c.fillStyle = INK;
    c.fillRect(119, 82, 18, 72);
    c.beginPath();
    c.arc(128, 176, 11, 0, Math.PI * 2);
    c.fill();
  },
  children: (c) => {
    warning(c);
    walker(c, 114, 92, 0.85);
    walker(c, 152, 120, 0.6);
  },
  limit30: (c) => limit(c, '30'),
  limit40: (c) => limit(c, '40'),
  police: (c) => plate(c, 'POLICE'),
  halte: (c) => plate(c, 'HALTE')
};

const panelGeo = (shape: Shape) => sharedGeo(`signPanel:${shape}`, () => new THREE.PlaneGeometry(SIZE[shape][0], SIZE[shape][1]));

function frontMat(p: SignPanel, isGolden: boolean) {
  const [, , w, h] = SIZE[SHAPE[p]];
  const m = canvasMaterial(`roadsign:${p}`, w, h, PAINT[p], { roughness: 0.35, metalness: 0.1, alphaTest: 0.5 });
  if (!m.emissiveMap) {
    m.emissiveMap = m.map;
    m.emissive.setHex(0xffffff);
  }
  // film rétro-réfléchissant : léger éclat dans la lumière rasante du soir
  m.emissiveIntensity = isGolden ? 0.22 : 0;
  return m;
}

/** Dos du panneau : tôle grise découpée à la même forme. */
function backMat(shape: Shape) {
  const [, , w, h] = SIZE[shape];
  return canvasMaterial(`roadsign-back:${shape}`, w, h, (c) => {
    c.fillStyle = '#8b9298';
    if (shape === 'tri') {
      triangle(c);
      c.lineJoin = 'round';
      c.lineWidth = 30;
      c.strokeStyle = '#8b9298';
      c.stroke();
      c.fill();
    } else if (shape === 'disc') {
      c.beginPath();
      c.arc(128, 128, 121, 0, Math.PI * 2);
      c.fill();
    } else c.fillRect(0, 0, w, h);
  }, { roughness: 0.5, metalness: 0.6, alphaTest: 0.5 });
}

export function buildRoadSignage(
  road: RoadQuery,
  opts: {
    signs: SignSpec[];
    /** z des traversées piétonnes à peindre (les passants traversent selon l'axe X monde) */
    crosswalks: number[];
    holes: { xPos: number; zPos: number; radius: number }[];
    isGolden: boolean;
  }
): THREE.Group {
  const group = new THREE.Group();
  const d = new THREE.Object3D();
  d.rotation.order = 'YXZ';
  const poles: THREE.Matrix4[] = [];
  const fronts = new Map<SignPanel, THREE.Matrix4[]>();
  const backs = new Map<Shape, THREE.Matrix4[]>();
  const bars: THREE.Matrix4[] = [];
  const record = <K>(map: Map<K, THREE.Matrix4[]>, key: K) => {
    d.updateMatrix();
    const list = map.get(key) ?? [];
    map.set(key, list);
    list.push(d.matrix.clone());
  };
  const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], shadow = true) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((m, i) => im.setMatrixAt(i, m));
    im.castShadow = shadow;
    im.receiveShadow = true;
    group.add(im);
  };

  const placed: { z: number; dir: number }[] = [];
  for (const s of opts.signs) {
    let z = s.z;
    // deux panneaux trop proches du même côté : le suivant recule
    while (placed.some((p) => p.dir === s.dir && Math.abs(p.z - z) < 12)) z -= s.dir * 14;
    placed.push({ z, dir: s.dir });

    const m = road.getRoadSlopeX(z);
    const len = Math.hypot(m, 1);
    const off = -s.dir * 9.5; // bord extérieur du trottoir de droite (conduite à droite)
    const x = road.getRoadX(z) + off / len;
    const pz = z - (m * off) / len;
    const y = road.getRoadY(z) + 0.26;
    const yaw = Math.atan2(m, 1) + (s.dir === 1 ? Math.PI : 0); // face au conducteur qui arrive
    const nx = Math.sin(yaw);
    const nz = Math.cos(yaw);
    d.rotation.set(0, yaw, 0);
    d.position.set(x, y + POLE_H / 2, pz);
    d.updateMatrix();
    poles.push(d.matrix.clone());
    let top = y + POLE_H;
    for (const p of s.panels) {
      const shape = SHAPE[p];
      const cy = top - SIZE[shape][1] / 2;
      d.rotation.set(0, yaw, 0);
      d.position.set(x + nx * 0.05, cy, pz + nz * 0.05);
      record(fronts, p);
      d.rotation.set(0, yaw + Math.PI, 0);
      d.position.set(x + nx * 0.04, cy, pz + nz * 0.04);
      record(backs, shape);
      top -= SIZE[shape][1] + 0.06;
    }
  }

  for (const cz of opts.crosswalks) {
    const rx = road.getRoadX(cz);
    const m = road.getRoadSlopeX(cz);
    const yaw = Math.atan2(m, 1);
    const pitch = -Math.atan2((road.getRoadY(cz + 1) - road.getRoadY(cz - 1)) / 2, 1);
    for (let s = -5; s <= 5; s++) {
      const x = rx + s * 1.15;
      if (opts.holes.some((ph) => Math.hypot(x - road.getRoadX(ph.zPos) - ph.xPos, cz - ph.zPos) < ph.radius * 1.6)) continue;
      // les rangées de la nappe de route suivent sa normale : hauteur de la rangée sous ce point
      d.position.set(x, road.getRoadY(cz + (m * (x - rx)) / (1 + m * m)) + 0.068, cz);
      d.rotation.set(-Math.PI / 2 + pitch, yaw, 0);
      d.updateMatrix();
      bars.push(d.matrix.clone());
    }
  }

  inst(sharedGeo('signPole', () => new THREE.CylinderGeometry(0.035, 0.035, POLE_H, 8)), matPlain(0xaeb4b8, 0.35, 0.85), poles);
  fronts.forEach((list, p) => inst(panelGeo(SHAPE[p]), frontMat(p, opts.isGolden), list));
  backs.forEach((list, shape) => inst(panelGeo(shape), backMat(shape), list));
  // même peinture délavée que les passages des arrêts (malagasyWorld)
  inst(
    sharedGeo('zebraBar', () => new THREE.PlaneGeometry(0.55, 2.2)),
    matPlain(0xe9e4d8, 0.9, 0, { transparent: true, opacity: 0.58, polygonOffset: true, polygonOffsetFactor: -2 }),
    bars,
    false
  );
  return group;
}
