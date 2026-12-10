/**
 * La maison du chauffeur : une trano gasy des Hautes Terres en brique, à étage, varangue en bois
 * et toit de tuiles, avec une cour devant où garer le taxi-be (marquage « P »). Au rez-de-chaussée,
 * une pièce : le lit (E maintenu : dormir), la table et la lampe à pétrole, une porte qui s'ouvre (E).
 *
 * La parcelle est posée hors de la rue, sur le trottoir de droite à l'aller, près du départ ;
 * le bâti de la ville qui s'y trouvait est retiré (carvePlot). Repère de la parcelle :
 * a = distance à l'axe de la route côté maison, l = position le long de la route.
 * Placement, repère et collisions sont purs, testés par tools/dayCheck.ts.
 */
import * as THREE from 'three';
import { slotMaterial } from './malagasyArchitecture';
import type { BusBox, WalkZone } from './onFoot';
import { canvasMaterial, matLamp, matStucco, matWood, PartBuilder } from './pbrMaterials';
import type { RoadQuery } from './vehiclePhysics';

/** Plan de la parcelle (m). */
export const HOME = {
  /** trottoir de droite à l'aller (-x), comme la pompe du départ */
  side: -1 as -1 | 1,
  /** la cour commence au bord de la rue marchable (WALK.corridor) */
  yardFrom: 7.0,
  /** façade et mur du fond de la maison */
  front: 11.0,
  back: 17.0,
  /** fond de la parcelle (le mur de clôture est juste derrière) */
  plotBack: 18.6,
  /** demi-longueurs de la maison et de la parcelle, le long de la route */
  halfLen: 5.0,
  plotHalf: 7.6,
  wall: 0.24,
  /** hauteur du rez-de-chaussée : la varangue passe au-dessus de la galerie du taxi-be garé */
  storey: 3.2,
  doorHalf: 0.6,
  doorH: 2.1,
  doorReach: 1.8,
  bedReach: 1.9,
  /** bâti de la ville retiré autour de la parcelle : a jusqu'à carveA, |l| jusqu'à carveL */
  carveA: 26,
  carveL: 14.6,
  /** place de parking peinte (centre et longueur le long de la route) : à côté de la porte, qu'un taxi-be garé ne bouche pas */
  parkL: -4.2,
  parkLen: 7.0
} as const;

/** Lit (contre le mur du fond) et table : centre (a, l) et demi-dimensions. */
export const BED = { a: 16.15, l: -3.2, ha: 0.7, hl: 1.0 } as const;
export const TABLE = { a: 12.7, l: 3.2, ha: 0.45, hl: 0.65 } as const;
/** Où l'on se réveille : debout devant le lit, côté porte. */
export const WAKE = { a: BED.a - BED.ha - 0.75, l: BED.l } as const;

/** Repère de la parcelle : origine sur l'axe de la route au droit de la maison, sol de la cour en y. */
export interface HomeFrame {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export function homeFrame(road: RoadQuery, z: number): HomeFrame {
  // sol de la cour au ras de la chaussée : le taxi-be y roule sans s'y enfoncer
  return { x: road.getRoadX(z), y: road.getRoadY(z) + 0.02, z, yaw: Math.atan2(road.getRoadSlopeX(z), 1) };
}

/** Point (a, l) de la parcelle → monde. */
export function toWorld(f: HomeFrame, a: number, l: number): { x: number; z: number } {
  const lx = HOME.side * a;
  const c = Math.cos(f.yaw);
  const s = Math.sin(f.yaw);
  return { x: f.x + lx * c + l * s, z: f.z - lx * s + l * c };
}

/** Point du monde → (a, l) de la parcelle. */
export function toPlot(f: HomeFrame, x: number, z: number): { a: number; l: number } {
  const dx = x - f.x;
  const dz = z - f.z;
  const c = Math.cos(f.yaw);
  const s = Math.sin(f.yaw);
  return { a: HOME.side * (dx * c - dz * s), l: dx * s + dz * c };
}

/** La cour, le tour de la maison et la pièce : là où l'on marche hors de la rue. */
// shortcut: devant la façade, les côtés de la cour restent ouverts au taxi-be mais la marche s'y arrête sur un bord invisible, élargir la zone si ça gêne.
export function homeZone(f: HomeFrame): WalkZone {
  return { x: f.x, z: f.z, yaw: f.yaw, side: HOME.side, near: HOME.yardFrom, far: HOME.plotBack, halfLen: HOME.plotHalf };
}

/** Murs de la maison, lit et table ; la porte fermée bouche l'entrée. */
export function homeWalls(f: HomeFrame, doorOpen: boolean): BusBox[] {
  const t = HOME.wall / 2;
  const { front: F, back: B, halfLen: L, doorHalf: d } = HOME;
  const box = (a: number, l: number, ha: number, hl: number): BusBox => {
    const p = toWorld(f, a, l);
    return { x: p.x, z: p.z, yaw: f.yaw, halfLen: hl, halfWid: ha };
  };
  const list = [
    box(F, -(L + d) / 2, t, (L - d) / 2),
    box(F, (L + d) / 2, t, (L - d) / 2),
    box((F + B) / 2, -L, (B - F) / 2 + t, t),
    box((F + B) / 2, L, (B - F) / 2 + t, t),
    box(B, 0, t, L + t),
    box(BED.a, BED.l, BED.ha, BED.hl),
    box(TABLE.a, TABLE.l, TABLE.ha, TABLE.hl)
  ];
  if (!doorOpen) list.push(box(F, 0, t, d));
  return list;
}

export interface SiteQuery {
  routeLength: number;
  /** z des arrêts : la maison n'est pas sur un arrêt */
  stops: number[];
  /** z des épiceries, pompes et garages */
  services: number[];
  /** tronçons interdits (tunnel, lac…) */
  avoid: [number, number][];
  /** hauteur du terrain au-dessus de la chaussée en (z, décalage latéral signé) */
  groundH: (z: number, off: number) => number;
  roadY: (z: number) => number;
}

/**
 * z de la maison : le premier, en partant du départ, loin des arrêts et des commerces, sur un
 * terrain qui ne dépasse pas le sol de la cour et une rue presque plate. À défaut, le moins mauvais.
 */
export function chooseHomeZ(q: SiteQuery): number {
  let best = 120;
  let bestScore = Infinity;
  for (let z = 90; z < Math.min(q.routeLength - 90, 1600); z += 3) {
    if (q.stops.some((s) => Math.abs(s - z) < 35)) continue;
    if (q.services.some((s) => Math.abs(s - z) < 26)) continue;
    if (q.avoid.some(([a, b]) => z > a - 20 && z < b + 20)) continue;
    let hMax = -Infinity;
    for (let dz = -15; dz <= 15; dz += 3) {
      for (const a of [9, 12, 14, 17, HOME.plotBack + 0.6]) hMax = Math.max(hMax, q.groundH(z + dz, HOME.side * a));
    }
    const grade = Math.abs(q.roadY(z + 8) - q.roadY(z - 8));
    if (hMax <= 0 && grade < 0.6) return z;
    const score = Math.max(0, hMax) + grade;
    if (score < bestScore) {
      bestScore = score;
      best = z;
    }
  }
  return best;
}

/**
 * Retire de `root` le bâti posé sur la parcelle : instances écrasées, petits objets masqués,
 * halos de lampadaires déplacés sous le sol. Renvoie le nombre d'éléments retirés.
 */
export function carvePlot(root: THREE.Object3D, f: HomeFrame): number {
  return carveWhere(root, (x, z) => {
    const p = toPlot(f, x, z);
    return p.a > HOME.yardFrom + 0.6 && p.a < HOME.carveA && Math.abs(p.l) < HOME.carveL;
  });
}

/**
 * Même retrait pour une zone quelconque (`inside` en x, z monde) : instances écrasées, points sous
 * le sol, objets plus petits que `maxSize` masqués ; les plus grands (rubans de la route) restent.
 */
export function carveWhere(root: THREE.Object3D, inside: (x: number, z: number) => boolean, maxSize = 30): number {
  root.updateMatrixWorld(true);
  const m = new THREE.Matrix4();
  const w = new THREE.Matrix4();
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  const c = new THREE.Vector3();
  const v = new THREE.Vector3();
  let removed = 0;
  const visit = (o: THREE.Object3D) => {
    for (const child of o.children) {
      const im = child as THREE.InstancedMesh;
      if (im.isInstancedMesh) {
        let changed = false;
        for (let i = 0; i < im.count; i++) {
          im.getMatrixAt(i, m);
          w.multiplyMatrices(im.matrixWorld, m);
          if (inside(w.elements[12], w.elements[14])) {
            im.setMatrixAt(i, zero);
            changed = true;
            removed++;
          }
        }
        if (changed) im.instanceMatrix.needsUpdate = true;
        continue;
      }
      if ((child as THREE.Points).isPoints) {
        const pos = (child as THREE.Points).geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(child.matrixWorld);
          if (inside(v.x, v.z)) {
            pos.setY(i, pos.getY(i) - 1000);
            pos.needsUpdate = true;
            removed++;
          }
        }
        continue;
      }
      box.setFromObject(child);
      if (box.isEmpty()) continue;
      box.getSize(size);
      if (size.x < maxSize && size.z < maxSize) {
        box.getCenter(c);
        if (inside(c.x, c.z)) {
          child.visible = false;
          removed++;
        }
      } else visit(child);
    }
  };
  visit(root);
  return removed;
}

export interface Home {
  group: THREE.Group;
  frame: HomeFrame;
  zone: WalkZone;
  doorOpen: boolean;
  /** murs et meubles à l'instant (porte comprise si elle est fermée) */
  walls(): BusBox[];
  toggleDoor(): void;
  nearDoor(x: number, z: number): boolean;
  nearBed(x: number, z: number): boolean;
  /** où l'on se réveille : devant le lit, regard vers la porte */
  wakeSpot(): { x: number; z: number; yaw: number };
  /** porte animée, pièce éclairée par la lampe la nuit (lightsOn 0..1) */
  update(dt: number, lightsOn: number): void;
}

/** Marquage de la place de parking dans la cour. */
const parkingMat = () =>
  canvasMaterial(
    'homeParking',
    256,
    512,
    (c) => {
      c.strokeStyle = 'rgba(236,234,226,0.92)';
      c.fillStyle = 'rgba(236,234,226,0.92)';
      c.lineWidth = 12;
      c.strokeRect(10, 10, 236, 492);
      c.font = 'bold 230px sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('P', 128, 256);
    },
    { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, roughness: 0.8 }
  );

/** Panneau bleu « P » au bord de la cour. */
const parkingSignMat = () =>
  canvasMaterial(
    'homeParkingSign',
    128,
    128,
    (c) => {
      c.fillStyle = '#1f4fa8';
      c.fillRect(0, 0, 128, 128);
      c.strokeStyle = '#ffffff';
      c.lineWidth = 6;
      c.strokeRect(6, 6, 116, 116);
      c.fillStyle = '#ffffff';
      c.font = 'bold 96px sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('P', 64, 68);
    },
    { roughness: 0.5, side: THREE.DoubleSide }
  );

/** Construit la maison au droit de `z` (à ajouter à la scène par l'appelant). */
export function buildHome(road: RoadQuery, z: number): Home {
  const f = homeFrame(road, z);
  const S = HOME.side;
  const { front: F, back: B, halfLen: L, wall: W, storey: H, doorHalf: D, doorH: DH } = HOME;
  const midA = (F + B) / 2;
  const depth = B - F;

  const group = new THREE.Group();
  group.position.set(f.x, f.y, f.z);
  group.rotation.y = f.yaw;

  const pb = new PartBuilder();
  const unit = new THREE.BoxGeometry(1, 1, 1);
  /** boîte de da (en travers de la route) × dy × dl (le long), centrée en (a, y, l) ; tilt : pente qui monte vers +a */
  const box = (
    slot: string,
    a: number,
    y: number,
    l: number,
    da: number,
    dy: number,
    dl: number,
    o: { tilt?: number; uv?: number; color?: number } = {}
  ) => pb.add(slot, unit, [S * a, y, l], [0, 0, (o.tilt ?? 0) * S], [da, dy, dl], { uvTile: o.uv, color: o.color });

  // cour cimentée : dalle épaisse qui couvre les creux du terrain sous la parcelle
  // shortcut: dalle plate à la hauteur de la route au droit de la maison ; en pente, les roues du taxi-be garé y entrent à un bout (~15 cm à 2 %), incliner la dalle comme la route si ça se voit.
  const slabA0 = HOME.yardFrom;
  const slabA1 = HOME.plotBack + 0.6;
  box('concrete', (slabA0 + slabA1) / 2, -1.5, 0, slabA1 - slabA0, 3, 2 * HOME.plotHalf + 1.2, { uv: 2 });

  // rez-de-chaussée en brique : façade (porte au milieu), pignons, mur du fond
  const seg = L - D;
  box('brick', F, H / 2, -(L + D) / 2, W, H, seg, { uv: 2 });
  box('brick', F, H / 2, (L + D) / 2, W, H, seg, { uv: 2 });
  box('brick', F, (H + DH) / 2, 0, W, H - DH, 2 * D, { uv: 2 });
  box('brick', midA, H / 2, -L, depth + W, H, W, { uv: 2 });
  box('brick', midA, H / 2, L, depth + W, H, W, { uv: 2 });
  box('brick', B, H / 2, 0, W, H, 2 * L, { uv: 2 });
  // étage (sans intérieur), bandeau entre les niveaux
  const H2 = 2.6;
  box('brick', midA, H + H2 / 2, 0, depth + W, H2, 2 * L + W, { uv: 2 });
  box('trim', midA, H, 0, depth + W + 0.1, 0.22, 2 * L + W + 0.1, { uv: 2 });

  // toit de tuiles à deux pans, faîtage le long de la rue, débord au-dessus de la varangue
  const eaveY = H + H2;
  const run = 4.1;
  const rise = 2.1;
  const pitch = Math.atan2(rise, run);
  const slope = Math.hypot(run, rise) + 0.12;
  box('roof', midA - run / 2, eaveY + rise / 2, 0, slope, 0.12, 2 * L + 1.2, { tilt: pitch, uv: 2.5 });
  box('roof', midA + run / 2, eaveY + rise / 2, 0, slope, 0.12, 2 * L + 1.2, { tilt: -pitch, uv: 2.5 });
  box('roof', midA, eaveY + rise + 0.04, 0, 0.36, 0.14, 2 * L + 1.3, { uv: 2.5 });
  // pignons triangulaires en brique
  const gable = new THREE.Shape();
  gable.moveTo(S * (F - W / 2), eaveY);
  gable.lineTo(S * (B + W / 2), eaveY);
  gable.lineTo(S * midA, eaveY + rise);
  gable.closePath();
  const gableGeo = new THREE.ExtrudeGeometry(gable, { depth: W, bevelEnabled: false });
  pb.add('brick', gableGeo, [0, 0, -L - W / 2], [0, 0, 0], [1, 1, 1], { uvTile: 2 });
  pb.add('brick', gableGeo, [0, 0, L - W / 2], [0, 0, 0], [1, 1, 1], { uvTile: 2 });

  // varangue en bois à l'étage : plancher, poteaux sous le débord du toit, garde-corps
  const balA = F - W / 2 - 0.39;
  box('wood', balA, H + 0.075, 0, 0.78, 0.15, 2 * L + 0.6, { uv: 1 });
  for (const l of [-L - 0.2, -1.75, 1.75, L + 0.2]) box('wood', F - 0.82, H + 0.15 + (eaveY - H - 0.15) / 2, l, 0.14, eaveY - H - 0.15, 0.14, { uv: 1 });
  box('wood', F - 0.82, H + 1.05, 0, 0.08, 0.08, 2 * L + 0.4, { uv: 1 });
  box('wood', F - 0.82, H + 0.35, 0, 0.06, 0.06, 2 * L + 0.4, { uv: 1 });
  for (let l = -L; l <= L + 1e-6; l += 0.5) box('wood', F - 0.82, H + 0.6, l, 0.05, 0.9, 0.05, { uv: 1 });

  // ouvertures : portes-fenêtres sur la varangue, fenêtres du bas, volets bleus ouverts
  const shutter = 0x2f6f8f;
  const opening = (a: number, y: number, l: number, h: number, w: number, outward: number) => {
    box('glassLit', a + outward * 0.02, y, l, 0.03, h, w);
    box('wood', a + outward * 0.04, y + h / 2 + 0.06, l, 0.06, 0.12, w + 0.2, { uv: 1 });
    box('vcol', a + outward * 0.05, y, l - w / 2 - 0.25, 0.04, h, 0.48, { color: shutter });
    box('vcol', a + outward * 0.05, y, l + w / 2 + 0.25, 0.04, h, 0.48, { color: shutter });
  };
  for (const l of [-2.8, 0, 2.8]) opening(F - W / 2, H + 0.15 + 1.0, l, 2.0, 0.9, -1);
  for (const l of [-3.0, 3.0]) opening(F - W / 2, 1.65, l, 1.2, 1.0, -1);
  opening(B + W / 2, 1.65, 1.6, 1.2, 1.0, 1);
  // encadrement de la porte
  box('wood', F - W / 2 - 0.03, DH + 0.06, 0, 0.08, 0.12, 2 * D + 0.24, { uv: 1 });
  for (const l of [-D - 0.06, D + 0.06]) box('wood', F - W / 2 - 0.03, DH / 2, l, 0.08, DH, 0.12, { uv: 1 });

  // la pièce : plancher, plafond, murs enduits (éclairés la nuit par la lampe)
  const inA = depth - W;
  const inL = 2 * L - W;
  box('woodIn', midA, 0.015, 0, inA, 0.03, inL, { uv: 1 });
  box('woodIn', midA, H - 0.03, 0, inA, 0.04, inL, { uv: 1 });
  const pIn = 0.02;
  const wallH = H - 0.07;
  const wallY = 0.03 + wallH / 2;
  box('plaster', F + W / 2 + pIn / 2, wallY, -(L + D) / 2, pIn, wallH, seg - W / 2);
  box('plaster', F + W / 2 + pIn / 2, wallY, (L + D) / 2, pIn, wallH, seg - W / 2);
  box('plaster', F + W / 2 + pIn / 2, (DH + H) / 2, 0, pIn, H - DH, 2 * D);
  box('plaster', midA, wallY, -(L - W / 2 - pIn / 2), inA, wallH, pIn);
  box('plaster', midA, wallY, L - W / 2 - pIn / 2, inA, wallH, pIn);
  box('plaster', B - W / 2 - pIn / 2, wallY, 0, pIn, wallH, inL);
  // vitres vues de l'intérieur (non éclairées : dehors, c'est la nuit)
  for (const l of [-3.0, 3.0]) box('glass', F + W / 2 + 0.035, 1.65, l, 0.02, 1.2, 1.0);
  box('glass', B - W / 2 - 0.035, 1.65, 1.6, 0.02, 1.2, 1.0);

  // lit : cadre et tête de lit en bois, matelas, oreiller, lamba rouge
  box('wood', BED.a, 0.22, BED.l, 2 * BED.ha, 0.4, 2 * BED.hl, { uv: 1 });
  box('wood', BED.a, 0.5, BED.l - BED.hl - 0.03, 2 * BED.ha, 0.95, 0.06, { uv: 1 });
  box('vcol', BED.a, 0.49, BED.l, 2 * BED.ha - 0.08, 0.16, 2 * BED.hl - 0.08, { color: 0xe9e4d8 });
  box('vcol', BED.a, 0.62, BED.l - BED.hl + 0.32, 2 * BED.ha - 0.4, 0.1, 0.42, { color: 0xf4f1ea });
  box('vcol', BED.a, 0.58, BED.l + 0.3, 2 * BED.ha - 0.02, 0.05, 2 * BED.hl - 0.62, { color: 0x9b2335 });
  // table, tabouret, natte (tsihy), lampe à pétrole
  box('wood', TABLE.a, 0.76, TABLE.l, 2 * TABLE.ha, 0.05, 2 * TABLE.hl, { uv: 1 });
  for (const da of [-1, 1]) {
    for (const dl of [-1, 1]) box('wood', TABLE.a + da * (TABLE.ha - 0.06), 0.37, TABLE.l + dl * (TABLE.hl - 0.06), 0.05, 0.74, 0.05, { uv: 1 });
  }
  box('wood', TABLE.a, 0.45, TABLE.l - TABLE.hl - 0.35, 0.4, 0.05, 0.4, { uv: 1 });
  box('wood', TABLE.a, 0.21, TABLE.l - TABLE.hl - 0.35, 0.3, 0.42, 0.3, { uv: 1 });
  box('vcol', TABLE.a + 0.2, 0.034, TABLE.l - 0.2, 2.0, 0.01, 2.4, { color: 0xb8955a });
  box('iron', TABLE.a, 0.83, TABLE.l + 0.3, 0.14, 0.1, 0.14);
  box('lamp', TABLE.a, 0.96, TABLE.l + 0.3, 0.12, 0.18, 0.12);

  // murs de clôture le long des côtés et au fond (la cour, devant, reste ouverte au taxi-be)
  const fenceL = HOME.plotHalf + 0.37;
  const fenceA = HOME.plotBack + 0.37;
  const fenceH = 1.8;
  const sideFrom = F - 0.25;
  for (const sgn of [-1, 1]) {
    box('brick', (sideFrom + fenceA + W / 2) / 2, fenceH / 2, sgn * fenceL, fenceA + W / 2 - sideFrom, fenceH, W, { uv: 2 });
    box('trim', (sideFrom + fenceA + W / 2) / 2, fenceH + 0.04, sgn * fenceL, fenceA + W / 2 - sideFrom, 0.08, W + 0.1);
  }
  box('brick', fenceA, fenceH / 2, 0, W, fenceH, 2 * fenceL + W, { uv: 2 });
  box('trim', fenceA, fenceH + 0.04, 0, W + 0.1, 0.08, 2 * fenceL + W + 0.1);

  // place de parking peinte et panneau « P »
  pb.add('parking', new THREE.PlaneGeometry(3.4, HOME.parkLen).rotateX(-Math.PI / 2), [S * 9.0, 0.012, HOME.parkL]);
  box('iron', 10.85, 1.2, -(HOME.plotHalf - 0.5), 0.07, 2.4, 0.07);
  pb.add('psign', new THREE.PlaneGeometry(0.6, 0.6), [S * 10.8, 2.25, -(HOME.plotHalf - 0.5)], [0, -S * Math.PI / 2, 0]);

  // matériaux propres à la maison : la pièce s'éclaire la nuit sans toucher au bâti de la ville
  const plaster = matStucco('#eadcc0').clone();
  plaster.emissive.setHex(0xffb070);
  plaster.emissiveIntensity = 0;
  const woodIn = matWood().clone();
  woodIn.emissive.setHex(0x8a5a30);
  woodIn.emissiveIntensity = 0;
  const own: Record<string, THREE.Material> = {
    plaster,
    woodIn,
    lamp: matLamp(0xffc070, 2.4),
    parking: parkingMat(),
    psign: parkingSignMat()
  };
  pb.build().forEach((geo, slot) => {
    const mesh = new THREE.Mesh(geo, own[slot] ?? slotMaterial(slot));
    mesh.castShadow = slot !== 'parking' && slot !== 'glass' && slot !== 'glassLit';
    mesh.receiveShadow = true;
    group.add(mesh);
  });

  // porte : un battant de bois qui pivote vers l'intérieur
  const doorPivot = new THREE.Group();
  doorPivot.position.set(S * F, 0, -D);
  const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.06, DH - 0.02, 2 * D - 0.04), matWood());
  leaf.position.set(0, DH / 2, D);
  leaf.castShadow = true;
  leaf.receiveShadow = true;
  doorPivot.add(leaf);
  group.add(doorPivot);

  const doorCenter = toWorld(f, F, 0);
  const bedCenter = toWorld(f, BED.a, BED.l);
  let glow = -1;
  const home: Home = {
    group,
    frame: f,
    zone: homeZone(f),
    doorOpen: false,
    walls: () => homeWalls(f, home.doorOpen),
    toggleDoor: () => {
      home.doorOpen = !home.doorOpen;
    },
    nearDoor: (x, zz) => Math.hypot(x - doorCenter.x, zz - doorCenter.z) < HOME.doorReach,
    nearBed: (x, zz) => Math.hypot(x - bedCenter.x, zz - bedCenter.z) < HOME.bedReach,
    wakeSpot: () => {
      const p = toWorld(f, WAKE.a, WAKE.l);
      return { x: p.x, z: p.z, yaw: Math.atan2(doorCenter.x - p.x, doorCenter.z - p.z) };
    },
    update: (dt, lightsOn) => {
      const target = home.doorOpen ? S * (Math.PI / 2) * 0.92 : 0;
      doorPivot.rotation.y += (target - doorPivot.rotation.y) * (1 - Math.exp(-6 * dt));
      if (Math.abs(lightsOn - glow) > 0.01) {
        glow = lightsOn;
        // shortcut: lueur uniforme (pas de PointLight, qui éclairerait la cour à travers les murs sans ombres), à revoir si la pièce paraît plate
        plaster.emissiveIntensity = 0.2 * lightsOn;
        woodIn.emissiveIntensity = 0.14 * lightsOn;
      }
    }
  };
  return home;
}
