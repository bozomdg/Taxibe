/**
 * Baie moteur du taxi-be : un quatre cylindres diesel en ligne posé en travers, d'après une photo
 * de moteur d'occasion (bloc en fonte grise rouillée, couvre-culbuteurs gris clair, quatre tuyaux
 * d'injection argentés partis d'une pompe en ligne, collecteur d'admission et durites noires,
 * poulie et alternateur à gauche, cloche d'embrayage et boîte à droite, carter rouillé).
 *
 * Tout est fabriqué en primitives fusionnées par matière (PartBuilder) : quelques dizaines
 * d'appels de dessin, invisibles tant que le capot est fermé. Chaque organe remplaçable
 * (maintenance.ts) est un groupe à part : teinté selon son usure, surligné au survol, remplacé par
 * un fantôme bleu quand il est démonté.
 *
 * Repère moteur : x = axe du vilebrequin (+x côté boîte), y = haut depuis le fond du carter,
 * z = face avant (pompe d'injection, filtres) ; le moteur est posé dans la baie à l'échelle `scale`.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mulberry32, PartBuilder } from './pbrMaterials';
import { PART_IDS, type Maintenance, type PartId } from './maintenance';

type Slot = 'cast' | 'steel' | 'alu' | 'paint' | 'rubber';
type V3 = [number, number, number];

export interface BayMetrics {
  /** z du pare-feu (face avant de la cabine) et de la face avant du nez */
  zFirewall: number;
  zFront: number;
  /** demi-largeur intérieure de la baie (tôles intérieures d'aile) */
  halfInner: number;
  /** y du dessous de caisse */
  floorY: number;
  /** échelle du moteur : 1 pour le Sprinter, plus petit pour le Bongo */
  scale: number;
}

export interface BayPart {
  id: PartId;
  real: THREE.Mesh[];
  ghost: THREE.Mesh[];
  /** centre de la pièce dans le repère de la caisse, pour placer une info-bulle */
  anchor: THREE.Vector3;
}

export interface EngineBayRig {
  group: THREE.Group;
  parts: Record<PartId, BayPart>;
  /** cible de la caméra de la vue moteur (repère de la caisse) */
  center: THREE.Vector3;
  fan: THREE.Group;
  light: THREE.PointLight;
  /** montre ou cache les pièces et les teinte selon leur usure */
  sync(m: Maintenance): void;
  setFocus(hover: PartId | null, selected: PartId | null): void;
  /** pièce touchée par le rayon (null : décor ou rien) */
  pick(ray: THREE.Raycaster): PartId | null;
  animate(dt: number, o: { running: boolean; rpm: number; hot: boolean }): void;
}

// --- matériaux --------------------------------------------------------------------------------

const canvasTex = (w: number, h: number, draw: (c: CanvasRenderingContext2D, rnd: () => number) => void, repeat = true) => {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!, mulberry32(0x5eed + w * 7 + h));
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
};

/** Fonte grise piquée, taches de rouille orangée, grains : se répète sans couture. */
const castTexture = () =>
  canvasTex(256, 256, (c, rnd) => {
    c.fillStyle = '#74787a';
    c.fillRect(0, 0, 256, 256);
    const blob = (x: number, y: number, r: number, rgb: string, a: number) => {
      for (const dx of [-256, 0, 256]) {
        for (const dy of [-256, 0, 256]) {
          const g = c.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
          g.addColorStop(0, `rgba(${rgb},${a})`);
          g.addColorStop(1, `rgba(${rgb},0)`);
          c.fillStyle = g;
          c.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
        }
      }
    };
    for (let i = 0; i < 34; i++) blob(rnd() * 256, rnd() * 256, 18 + rnd() * 46, '44,46,49', 0.4);
    for (let i = 0; i < 22; i++) blob(rnd() * 256, rnd() * 256, 8 + rnd() * 28, '168,84,40', 0.55);
    for (let i = 0; i < 12; i++) blob(rnd() * 256, rnd() * 256, 5 + rnd() * 12, '92,46,22', 0.6);
    for (let i = 0; i < 3200; i++) {
      c.fillStyle = rnd() < 0.55 ? 'rgba(24,24,26,0.2)' : 'rgba(214,216,218,0.17)';
      c.fillRect(rnd() * 256, rnd() * 256, 1 + rnd() * 1.6, 1 + rnd() * 1.6);
    }
  });

/** Faisceau d'ailettes du radiateur : fines lignes claires sur fond noir. */
const finTexture = () =>
  canvasTex(128, 128, (c, rnd) => {
    c.fillStyle = '#16181a';
    c.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 4) {
      c.fillStyle = `rgba(150,156,160,${0.35 + rnd() * 0.25})`;
      c.fillRect(0, y, 128, 1.4);
    }
    for (let x = 0; x < 128; x += 16) {
      c.fillStyle = 'rgba(0,0,0,0.5)';
      c.fillRect(x, 0, 2, 128);
    }
    for (let i = 0; i < 400; i++) {
      c.fillStyle = 'rgba(120,70,40,0.25)';
      c.fillRect(rnd() * 128, rnd() * 128, 1.5, 1.5);
    }
  });

const BASE: Record<Slot, THREE.MeshStandardMaterialParameters> = {
  cast: { roughness: 0.84, metalness: 0.3, vertexColors: true },
  steel: { roughness: 0.3, metalness: 0.95, vertexColors: true },
  alu: { roughness: 0.46, metalness: 0.72, vertexColors: true },
  paint: { roughness: 0.52, metalness: 0.12, vertexColors: true },
  rubber: { roughness: 0.93, metalness: 0, vertexColors: true }
};

/** Teinte d'une pièce à 0 % de condition (multipliée aux couleurs d'origine, > 1 éclaircit le caoutchouc). */
const WORN: Record<Slot, THREE.Color> = {
  cast: new THREE.Color(0.62, 0.46, 0.38),
  steel: new THREE.Color(0.66, 0.56, 0.48),
  alu: new THREE.Color(0.7, 0.62, 0.55),
  paint: new THREE.Color(0.55, 0.48, 0.42),
  rubber: new THREE.Color(2.6, 2.5, 2.4)
};

let castMap: THREE.CanvasTexture | null = null;
const slotMaterial = (slot: Slot, doubleSide = false): THREE.MeshStandardMaterial => {
  const m = new THREE.MeshStandardMaterial({ ...BASE[slot], side: doubleSide ? THREE.DoubleSide : THREE.FrontSide });
  if (slot === 'cast') m.map = castMap ??= castTexture();
  return m;
};

// --- fabrication de pièces ----------------------------------------------------------------------

/** Une pièce = des primitives rangées par matière puis fusionnées. */
class Kit {
  private pb = new PartBuilder();
  private put(slot: Slot, geo: THREE.BufferGeometry, pos: V3, rot: V3, color: number, scale: V3 = [1, 1, 1]) {
    this.pb.add(slot, geo, pos, rot, scale, slot === 'cast' ? { color, uvTile: 0.34 } : { color });
    geo.dispose();
    return this;
  }
  box(slot: Slot, size: V3, pos: V3, color: number, rot: V3 = [0, 0, 0]) {
    return this.put(slot, new THREE.BoxGeometry(...size), pos, rot, color);
  }
  rbox(slot: Slot, size: V3, pos: V3, color: number, radius = 0.01, rot: V3 = [0, 0, 0]) {
    return this.put(slot, new RoundedBoxGeometry(size[0], size[1], size[2], 3, radius), pos, rot, color);
  }
  /** Cylindre d'axe x, y ou z ; `rTop` est le rayon du côté -x, +y ou +z pour un cône. */
  cyl(slot: Slot, r: number, h: number, pos: V3, color: number, axis: 'x' | 'y' | 'z' = 'y', segs = 18, rTop = r) {
    const rot: V3 = axis === 'x' ? [0, 0, Math.PI / 2] : axis === 'z' ? [Math.PI / 2, 0, 0] : [0, 0, 0];
    return this.put(slot, new THREE.CylinderGeometry(rTop, r, h, segs), pos, rot, color);
  }
  hex(slot: Slot, r: number, h: number, pos: V3, color: number, axis: 'x' | 'y' | 'z' = 'y') {
    return this.cyl(slot, r, h, pos, color, axis, 6);
  }
  tube(slot: Slot, pts: V3[], r: number, color: number, segs = 24, radial = 8) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, 'catmullrom', 0.35);
    return this.put(slot, new THREE.TubeGeometry(curve, segs, r, radial, false), [0, 0, 0], [0, 0, 0], color);
  }
  sphere(slot: Slot, r: number, pos: V3, color: number, scale: V3 = [1, 1, 1]) {
    return this.put(slot, new THREE.SphereGeometry(r, 14, 10), pos, [0, 0, 0], color, scale);
  }
  torus(slot: Slot, r: number, tube: number, pos: V3, color: number, rot: V3 = [0, 0, 0]) {
    return this.put(slot, new THREE.TorusGeometry(r, tube, 8, 18), pos, rot, color);
  }
  geo(slot: Slot, g: THREE.BufferGeometry, pos: V3, color: number, rot: V3 = [0, 0, 0]) {
    return this.put(slot, g, pos, rot, color);
  }
  /** Primitive posée par une matrice complète (pales de ventilateur). */
  matrix(slot: Slot, g: THREE.BufferGeometry, m: THREE.Matrix4, color: number) {
    this.pb.addMatrix(slot, g, m, { color });
    g.dispose();
    return this;
  }
  build() {
    return this.pb.build();
  }
}

/** Courroie plate qui épouse trois poulies (repère y/z, largeur le long de x). */
function beltGeometry(circles: { y: number; z: number; r: number }[], x: number, width: number, thick: number): THREE.BufferGeometry {
  const pts: { y: number; z: number; ny: number; nz: number }[] = [];
  const N = 140;
  for (let s = 0; s < N; s++) {
    const th = (s / N) * Math.PI * 2;
    const cz = Math.cos(th);
    const cy = Math.sin(th);
    let best = circles[0];
    let bestV = -Infinity;
    for (const c of circles) {
      const v = c.z * cz + c.y * cy + c.r;
      if (v > bestV) {
        bestV = v;
        best = c;
      }
    }
    pts.push({ y: best.y + best.r * cy, z: best.z + best.r * cz, ny: cy, nz: cz });
  }
  const pos: number[] = [];
  const idx: number[] = [];
  for (const p of pts) {
    for (const [dx, dn] of [[-1, 1], [1, 1], [1, -1], [-1, -1]] as const) {
      pos.push(x + (dx * width) / 2, p.y + p.ny * dn * (thick / 2), p.z + p.nz * dn * (thick / 2));
    }
  }
  for (let s = 0; s < N; s++) {
    const a = s * 4;
    const b = ((s + 1) % N) * 4;
    for (let f = 0; f < 4; f++) {
      const f2 = (f + 1) % 4;
      idx.push(a + f, b + f, a + f2, a + f2, b + f, b + f2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// --- palette ------------------------------------------------------------------------------------

const C = {
  castLight: 0xd2d4d5,
  castMid: 0xb4b7b9,
  rust: 0xc8946f,
  panRust: 0xb98a6a,
  aluLight: 0xb9bfc4,
  aluMid: 0x949ba1,
  gearbox: 0x858d94,
  black: 0x17181a,
  blackSoft: 0x242628,
  steel: 0xd3d8dd,
  steelDark: 0x8b9298,
  copper: 0xb8743a,
  blue: 0x2a5aa6,
  red: 0x861616,
  yellow: 0xe6b323,
  pump: 0xa9b9c6
} as const;

const INJ_X = [-0.15, -0.05, 0.05, 0.15];
const PUMP_X = [-0.075, -0.025, 0.025, 0.075];

/** Bloc, culasse, carter, caches, cloche et boîte, pompe d'injection, admission, échappement : décor. */
function kitEngineBody(): Kit {
  const k = new Kit();
  // carter d'huile rouillé : bride, cuve, puisard, boulons
  k.rbox('cast', [0.588, 0.034, 0.324], [0, 0.168, 0], C.castMid, 0.006);
  k.rbox('cast', [0.5, 0.135, 0.272], [0, 0.092, 0], C.panRust, 0.03);
  k.rbox('cast', [0.3, 0.05, 0.2], [0.07, 0.03, 0], C.panRust, 0.02);
  for (let i = 0; i < 9; i++) {
    const x = -0.256 + i * 0.064;
    k.hex('steel', 0.0085, 0.012, [x, 0.188, 0.165], C.steelDark);
    k.hex('steel', 0.0085, 0.012, [x, 0.188, -0.165], C.steelDark);
  }
  // bloc : nervures, bouchons de dilatation en cuivre
  k.rbox('cast', [0.6, 0.35, 0.312], [0, 0.35, 0], C.castLight, 0.014);
  [-0.24, -0.12, 0, 0.12, 0.24].forEach((x) => k.rbox('cast', [0.024, 0.26, 0.014], [x, 0.34, 0.16], C.castMid, 0.004));
  [-0.18, 0, 0.18].forEach((x) => k.cyl('steel', 0.013, 0.008, [x, 0.44, 0.162], C.copper, 'z', 12));
  // culasse
  k.rbox('cast', [0.588, 0.1, 0.288], [0, 0.55, 0], C.castMid, 0.01);
  // couvre-culbuteurs gris clair, vis, bouchon de remplissage d'huile (noir)
  k.rbox('alu', [0.55, 0.07, 0.218], [0, 0.636, 0], C.aluLight, 0.022);
  for (let i = 0; i < 5; i++) {
    const x = -0.22 + i * 0.11;
    k.hex('steel', 0.0095, 0.012, [x, 0.675, 0.08], C.steelDark);
    k.hex('steel', 0.0095, 0.012, [x, 0.675, -0.08], C.steelDark);
  }
  // couvercle de distribution à gauche, pompe à eau
  k.rbox('alu', [0.07, 0.44, 0.26], [-0.335, 0.36, 0], C.aluMid, 0.012);
  k.cyl('alu', 0.062, 0.05, [-0.335, 0.49, -0.1], C.aluMid, 'x');
  k.rbox('cast', [0.05, 0.05, 0.09], [0.29, 0.61, 0], C.castMid, 0.01);
  k.cyl('cast', 0.027, 0.05, [0.29, 0.655, 0], C.castMid, 'y');
  // poulie de vilebrequin + amortisseur + poulie de pompe à eau
  k.cyl('steel', 0.082, 0.034, [-0.405, 0.27, 0], C.blackSoft, 'x', 28);
  k.cyl('steel', 0.092, 0.012, [-0.425, 0.27, 0], C.steelDark, 'x', 28);
  k.cyl('steel', 0.092, 0.012, [-0.385, 0.27, 0], C.steelDark, 'x', 28);
  k.cyl('steel', 0.03, 0.02, [-0.432, 0.27, 0], C.rust, 'x', 6);
  k.cyl('steel', 0.056, 0.03, [-0.4, 0.49, -0.1], C.blackSoft, 'x', 22);
  // cloche d'embrayage (cône) et boîte de vitesses en alu
  k.cyl('alu', 0.17, 0.2, [0.4, 0.27, 0], C.gearbox, 'x', 32, 0.205);
  k.rbox('alu', [0.37, 0.4, 0.35], [0.69, 0.265, 0], C.gearbox, 0.03);
  k.rbox('alu', [0.28, 0.06, 0.2], [0.7, 0.5, 0], C.aluMid, 0.02);
  k.cyl('paint', 0.034, 0.05, [0.72, 0.56, 0.02], C.black, 'y', 14, 0.022);
  for (let i = 0; i < 3; i++) k.rbox('alu', [0.02, 0.3, 0.012], [0.58 + i * 0.1, 0.26, 0.176], C.aluMid, 0.004);
  k.cyl('alu', 0.05, 0.05, [0.9, 0.265, 0], C.aluMid, 'x', 18);
  for (let i = 0; i < 7; i++) k.hex('steel', 0.0085, 0.012, [0.545 + (i % 4) * 0.095, 0.1 + Math.floor(i / 4) * 0.34, 0.178], C.steelDark, 'z');
  k.rbox('alu', [0.2, 0.15, 0.01], [0.69, 0.27, 0.176], C.aluLight, 0.004);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => k.hex('steel', 0.0075, 0.01, [0.69 + a * 0.085, 0.27 + b * 0.06, 0.184], C.steelDark, 'z'));
  // plaques latérales du bloc, avec leurs vis
  [-0.225, 0.225].forEach((x) => {
    k.rbox('cast', [0.1, 0.15, 0.01], [x, 0.34, 0.16], C.castLight, 0.004);
    [-1, 1].forEach((a) => [-1, 1].forEach((b) => k.hex('steel', 0.0075, 0.01, [x + a * 0.035, 0.34 + b * 0.05, 0.168], C.steelDark, 'z')));
  });
  // pompe d'injection en ligne : corps, régulateur, pompe d'alimentation, porte-soupapes
  k.rbox('alu', [0.27, 0.115, 0.1], [0, 0.275, 0.205], C.pump, 0.012);
  k.cyl('alu', 0.043, 0.085, [0.175, 0.275, 0.205], C.pump, 'x', 22);
  k.cyl('alu', 0.03, 0.03, [-0.15, 0.275, 0.205], C.aluMid, 'x', 18);
  k.cyl('paint', 0.03, 0.05, [-0.05, 0.275, 0.262], C.blackSoft, 'z', 16);
  k.rbox('steel', [0.2, 0.012, 0.05], [0, 0.336, 0.19], C.steelDark, 0.003);
  PUMP_X.forEach((x) => k.hex('steel', 0.0155, 0.032, [x, 0.355, 0.205], C.steel));
  k.hex('steel', 0.015, 0.02, [-0.1, 0.275, 0.262], C.steel, 'z');
  // admission : collecteur sur le dessus arrière + tubulures, sortie à gauche
  k.cyl('alu', 0.04, 0.44, [0, 0.58, -0.175], C.aluMid, 'x', 20);
  INJ_X.forEach((x) => k.cyl('alu', 0.021, 0.05, [x, 0.56, -0.15], C.aluMid, 'z', 12));
  k.cyl('alu', 0.047, 0.012, [-0.226, 0.58, -0.175], C.aluLight, 'x', 20);
  k.cyl('alu', 0.036, 0.06, [-0.272, 0.58, -0.175], C.aluMid, 'x', 18);
  // échappement : quatre tubulures rouillées, collecteur, descente
  INJ_X.forEach((x) =>
    k.tube('cast', [[x, 0.47, -0.145], [x, 0.455, -0.185], [x, 0.43, -0.214]], 0.021, C.rust, 8, 8)
  );
  k.cyl('cast', 0.032, 0.46, [0, 0.42, -0.215], C.rust, 'x', 18);
  k.tube('cast', [[0.23, 0.42, -0.215], [0.34, 0.33, -0.222], [0.34, 0.12, -0.224]], 0.032, C.rust, 14, 10);
  // pattes de moteur
  k.rbox('steel', [0.1, 0.035, 0.14], [-0.335, 0.14, 0], C.steelDark, 0.006);
  k.rbox('steel', [0.1, 0.035, 0.14], [0.86, 0.12, 0], C.steelDark, 0.006);
  k.cyl('rubber', 0.032, 0.05, [-0.335, 0.098, 0], C.black, 'y', 14);
  k.cyl('rubber', 0.032, 0.05, [0.86, 0.078, 0], C.black, 'y', 14);
  return k;
}

/** Courroie plate autour de la poulie de vilebrequin, de l'alternateur et de la pompe à eau. */
function kitBelt(): Kit {
  const k = new Kit();
  k.geo(
    'rubber',
    beltGeometry([{ y: 0.27, z: 0, r: 0.0825 }, { y: 0.5, z: 0.2, r: 0.0405 }, { y: 0.49, z: -0.1, r: 0.0565 }], -0.403, 0.026, 0.007),
    [0, 0, 0],
    C.black
  );
  return k;
}

/** Alternateur boulonné à l'avant gauche du bloc. */
function kitAlternator(): Kit {
  const k = new Kit();
  k.cyl('paint', 0.054, 0.128, [-0.3, 0.5, 0.2], 0x3b3e42, 'x', 26);
  k.cyl('alu', 0.056, 0.026, [-0.358, 0.5, 0.2], C.aluMid, 'x', 26);
  k.cyl('paint', 0.052, 0.022, [-0.232, 0.5, 0.2], C.blackSoft, 'x', 26);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    k.box('paint', [0.03, 0.012, 0.014], [-0.3, 0.5 + Math.sin(a) * 0.055, 0.2 + Math.cos(a) * 0.055], C.black, [a, 0, 0]);
  }
  k.cyl('steel', 0.04, 0.028, [-0.403, 0.5, 0.2], C.blackSoft, 'x', 22);
  k.hex('steel', 0.012, 0.016, [-0.42, 0.5, 0.2], C.steelDark, 'x');
  k.rbox('steel', [0.03, 0.05, 0.11], [-0.275, 0.455, 0.145], C.steelDark, 0.004);
  k.tube('steel', [[-0.3, 0.558, 0.2], [-0.3, 0.6, 0.245], [-0.25, 0.64, 0.27]], 0.005, C.steelDark, 10, 6);
  k.cyl('steel', 0.01, 0.03, [-0.24, 0.54, 0.25], C.steel, 'y', 10);
  return k;
}

/** Démarreur boulonné sur la cloche : corps, solénoïde, câble. */
function kitStarter(): Kit {
  const k = new Kit();
  k.cyl('paint', 0.043, 0.17, [0.42, 0.405, 0.19], 0x35383b, 'x', 24);
  k.cyl('alu', 0.05, 0.016, [0.335, 0.405, 0.19], C.aluMid, 'x', 24);
  k.cyl('paint', 0.03, 0.105, [0.455, 0.457, 0.19], 0x1d2a44, 'x', 20);
  k.cyl('steel', 0.011, 0.02, [0.5, 0.457, 0.19], C.steel, 'x', 10);
  k.cyl('steel', 0.009, 0.02, [0.42, 0.48, 0.19], C.steel, 'y', 10);
  k.hex('steel', 0.011, 0.014, [0.37, 0.435, 0.235], C.steelDark, 'z');
  return k;
}

/** Quatre injecteurs, leurs tuyaux d'injection argentés et le retour de fuite en cuivre. */
function kitInjectors(): Kit {
  const k = new Kit();
  INJ_X.forEach((x, i) => {
    k.matrix(
      'steel',
      new THREE.CylinderGeometry(0.0145, 0.0145, 0.092, 16),
      new THREE.Matrix4().compose(new THREE.Vector3(x, 0.6, 0.172), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.42, 0, 0)), new THREE.Vector3(1, 1, 1)),
      C.steel
    );
    k.matrix(
      'steel',
      new THREE.CylinderGeometry(0.02, 0.02, 0.016, 6),
      new THREE.Matrix4().compose(new THREE.Vector3(x, 0.655, 0.195), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.42, 0, 0)), new THREE.Vector3(1, 1, 1)),
      C.steelDark
    );
    k.tube('steel', [[PUMP_X[i], 0.372, 0.205], [PUMP_X[i], 0.43, 0.222], [(PUMP_X[i] + x) / 2, 0.52, 0.225], [x, 0.612, 0.206]], 0.0062, C.steel, 28, 8);
    k.hex('steel', 0.01, 0.014, [x, 0.615, 0.205], C.steelDark, 'y');
  });
  k.tube('steel', [[-0.17, 0.66, 0.205], [0, 0.668, 0.208], [0.17, 0.66, 0.205]], 0.0052, C.copper, 16, 6);
  INJ_X.forEach((x) => k.cyl('steel', 0.0088, 0.016, [x, 0.665, 0.202], C.copper, 'y', 8));
  return k;
}

/** Filtre à gazole (boîtier bleu sur support) et ses durites noires vers la pompe. */
function kitFuelFilter(): Kit {
  const k = new Kit();
  k.cyl('paint', 0.04, 0.13, [-0.185, 0.45, 0.225], C.blue, 'y', 20);
  k.cyl('alu', 0.046, 0.03, [-0.185, 0.525, 0.225], C.aluMid, 'y', 20);
  k.cyl('steel', 0.009, 0.02, [-0.185, 0.552, 0.225], C.steel, 'y', 8);
  k.rbox('steel', [0.015, 0.1, 0.07], [-0.225, 0.43, 0.2], C.steelDark, 0.003);
  k.tube('rubber', [[-0.185, 0.53, 0.25], [-0.15, 0.5, 0.29], [-0.11, 0.36, 0.285], [-0.1, 0.285, 0.265]], 0.0085, C.black, 20, 8);
  k.tube('rubber', [[-0.16, 0.53, 0.21], [-0.12, 0.53, 0.18], [0.0, 0.52, 0.16], [0.1, 0.345, 0.2]], 0.0075, C.black, 20, 8);
  return k;
}

/** Filtre à air (boîtier rond noir) et sa grosse durite vers le collecteur d'admission. */
function kitAirFilter(): Kit {
  const k = new Kit();
  k.cyl('paint', 0.118, 0.17, [-0.64, 0.55, 0.22], 0x1d1e20, 'y', 28);
  k.cyl('paint', 0.124, 0.03, [-0.64, 0.64, 0.22], 0x2a2c2e, 'y', 28);
  k.cyl('paint', 0.04, 0.1, [-0.64, 0.665, 0.22], 0x1d1e20, 'y', 16, 0.026);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    k.box('steel', [0.012, 0.075, 0.008], [-0.64 + Math.cos(a) * 0.123, 0.6, 0.22 + Math.sin(a) * 0.123], C.steel, [0, -a, 0]);
  }
  k.cyl('rubber', 0.046, 0.14, [-0.64, 0.5, 0.33], C.black, 'z', 18);
  k.tube('rubber', [[-0.64, 0.5, 0.15], [-0.63, 0.6, 0.0], [-0.54, 0.665, -0.13], [-0.4, 0.665, -0.165], [-0.32, 0.585, -0.175]], 0.034, C.black, 36, 12);
  [[-0.58, 0.66, -0.07], [-0.34, 0.62, -0.173]].forEach((p, i) => k.torus('steel', 0.037, 0.0042, p as V3, C.steel, i === 0 ? [0.5, 1.2, 0] : [0, Math.PI / 2, 0]));
  return k;
}

/** Huile : filtre à huile bleu, jauge à manche jaune, bouchon de remplissage, bouchon de vidange. */
function kitOil(): Kit {
  const k = new Kit();
  k.cyl('paint', 0.047, 0.11, [-0.205, 0.225, 0.213], C.blue, 'z', 22);
  k.cyl('alu', 0.05, 0.014, [-0.205, 0.225, 0.272], C.aluMid, 'z', 22);
  k.torus('paint', 0.03, 0.006, [-0.205, 0.225, 0.158], C.black);
  k.tube('steel', [[0.245, 0.25, 0.17], [0.245, 0.45, 0.17], [0.245, 0.66, 0.17]], 0.0045, C.steel, 8, 6);
  k.torus('paint', 0.019, 0.0048, [0.245, 0.69, 0.17], C.yellow, [0, Math.PI / 2, 0]);
  k.cyl('paint', 0.034, 0.032, [0.17, 0.69, 0.0], C.black, 'y', 20, 0.03);
  k.hex('steel', 0.017, 0.022, [0.13, 0.056, 0.142], C.steel, 'z');
  k.torus('steel', 0.019, 0.003, [0.13, 0.056, 0.136], C.steelDark);
  return k;
}

/** Embrayage : trappe de visite ronde boulonnée sur la cloche, face avant. */
function kitClutchCover(): Kit {
  const k = new Kit();
  k.cyl('alu', 0.072, 0.016, [0.4, 0.2, 0.2], C.aluLight, 'z', 24);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.78;
    k.hex('steel', 0.009, 0.012, [0.4 + Math.cos(a) * 0.056, 0.2 + Math.sin(a) * 0.056, 0.212], C.steelDark, 'z');
  }
  k.cyl('paint', 0.02, 0.012, [0.4, 0.2, 0.214], C.black, 'z', 12);
  return k;
}

/** Radiateur : réservoirs, bouchon, faisceau (matériau texturé à part), durites noires vers le moteur. */
function kitRadiator(mx: BayMetrics, engineAt: THREE.Vector3): { kit: Kit; core: THREE.Mesh; fanKit: Kit } {
  const k = new Kit();
  const zc = mx.zFront - 0.235;
  const yc = 0.8;
  k.rbox('paint', [0.06, 0.52, 0.08], [-0.465, yc, zc], 0x1d1e20, 0.012);
  k.rbox('paint', [0.06, 0.52, 0.08], [0.465, yc, zc], 0x1d1e20, 0.012);
  k.cyl('steel', 0.032, 0.03, [-0.36, yc + 0.275, zc], C.steel, 'y', 18);
  k.cyl('steel', 0.04, 0.012, [-0.36, yc + 0.292, zc], C.steelDark, 'y', 18);
  k.cyl('steel', 0.022, 0.045, [0.465, yc + 0.248, zc], C.steelDark, 'y', 14);
  k.cyl('steel', 0.022, 0.045, [-0.465, yc - 0.248, zc], C.steelDark, 'y', 14);
  const to = (p: V3): V3 => [engineAt.x + p[0] * mx.scale, engineAt.y + p[1] * mx.scale, engineAt.z + p[2] * mx.scale];
  const up = to([0.29, 0.655, 0]);
  k.tube('rubber', [[0.465, yc + 0.27, zc], [0.4, yc + 0.34, zc - 0.08], [(0.465 + up[0]) / 2, up[1] + 0.07, (zc + up[2]) / 2 - 0.04], up], 0.027, C.black, 28, 10);
  const lo = to([-0.335, 0.49, -0.1]);
  k.tube('rubber', [[-0.465, yc - 0.27, zc], [-0.5, yc - 0.16, zc - 0.1], [lo[0] - 0.08, lo[1] - 0.12, lo[2] + 0.2], lo], 0.027, C.black, 28, 10);
  [[0.41, yc + 0.325, zc - 0.075], [0.27, up[1] + 0.06, up[2] + 0.14]].forEach((p) => k.torus('steel', 0.03, 0.0035, p as V3, C.steel, [1.2, 0.3, 0]));

  const coreMat = new THREE.MeshStandardMaterial({ map: finTexture(), roughness: 0.6, metalness: 0.55 });
  coreMat.map!.repeat.set(3, 1.6);
  const core = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.07), coreMat);
  core.position.set(0, yc, zc);
  core.userData.slot = 'core';

  // ventilateur électrique devant le radiateur : cadre percé + pales + moteur
  const fk = new Kit();
  const sh = new THREE.Shape();
  sh.moveTo(-0.45, -0.25);
  sh.lineTo(0.45, -0.25);
  sh.lineTo(0.45, 0.25);
  sh.lineTo(-0.45, 0.25);
  sh.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, 0.215, 0, Math.PI * 2, true);
  sh.holes.push(hole);
  fk.geo('paint', new THREE.ExtrudeGeometry(sh, { depth: 0.03, bevelEnabled: false, curveSegments: 28 }), [0, 0, -0.015], 0x1a1b1d);
  const hubMotor = new THREE.CylinderGeometry(0.06, 0.06, 0.07, 20);
  fk.matrix('paint', hubMotor, new THREE.Matrix4().compose(new THREE.Vector3(0, 0, 0.0), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)), new THREE.Vector3(1, 1, 1)), 0x2a2c2f);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    fk.box('paint', [0.012, 0.16, 0.012], [Math.cos(a) * 0.14, Math.sin(a) * 0.14, -0.002], 0x1a1b1d, [0, 0, a - Math.PI / 2]);
  }
  const Z = new THREE.Vector3(0, 0, 1);
  for (let i = 0; i < 7; i++) {
    const th = (i / 7) * Math.PI * 2;
    const q = new THREE.Quaternion().setFromAxisAngle(Z, th).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.5, 0)));
    const p = new THREE.Vector3(0, 0.13, 0.012).applyAxisAngle(Z, th);
    fk.matrix('paint', new RoundedBoxGeometry(0.085, 0.15, 0.01, 2, 0.004), new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)), 0x232426);
  }
  return { kit: k, core, fanKit: fk };
}

/** Batterie 12 V sur son plateau, au coin avant droit de la baie. */
function kitBattery(): Kit {
  const k = new Kit();
  k.rbox('paint', [0.25, 0.19, 0.17], [0, 0.095, 0], 0x1e1f21, 0.012);
  k.rbox('paint', [0.256, 0.04, 0.176], [0, 0.17, 0], 0x9aa0a5, 0.008);
  k.box('paint', [0.17, 0.07, 0.003], [0, 0.1, 0.0865], 0xe2e2d8);
  k.box('paint', [0.17, 0.02, 0.0032], [0, 0.125, 0.0865], 0x2a6fb0);
  k.cyl('steel', 0.014, 0.03, [-0.085, 0.205, 0.0], 0xc5cbd1, 'y', 12, 0.011);
  k.cyl('steel', 0.014, 0.03, [0.085, 0.205, 0.0], 0xc5cbd1, 'y', 12, 0.011);
  k.cyl('rubber', 0.02, 0.024, [-0.085, 0.222, 0.0], C.red, 'y', 14);
  k.cyl('rubber', 0.02, 0.024, [0.085, 0.222, 0.0], 0x1a1a1c, 'y', 14);
  k.rbox('steel', [0.02, 0.012, 0.19], [-0.07, 0.195, 0.0], C.steelDark, 0.003);
  k.rbox('steel', [0.02, 0.012, 0.19], [0.07, 0.195, 0.0], C.steelDark, 0.003);
  return k;
}

/** Décor de la baie : plateau de batterie, câbles, bocal, pare-feu, traverse, bac de protection… */
function kitBay(mx: BayMetrics, engineAt: THREE.Vector3, battery: THREE.Vector3): Kit {
  const k = new Kit();
  const zf = mx.zFirewall;
  const w = mx.halfInner;
  // bac de protection sous le moteur et traverse avant
  k.rbox('steel', [w * 2 - 0.04, 0.022, mx.zFront - zf - 0.22], [0, mx.floorY - 0.075, zf + (mx.zFront - zf - 0.22) / 2 + 0.05], 0x30343a, 0.008);
  k.rbox('steel', [w * 2 - 0.05, 0.06, 0.07], [0, mx.floorY + 0.12, mx.zFront - 0.37], 0x40464d, 0.012);
  // pare-feu : tapis isolant noir, servofrein, maître-cylindre et son bocal, boîte à fusibles
  k.rbox('paint', [w * 1.7, 0.56, 0.014], [0, 1.07, zf + 0.009], 0x232426, 0.005);
  k.cyl('paint', 0.115, 0.1, [-0.56, 1.0, zf + 0.065], 0x2c2e31, 'z', 26);
  k.cyl('steel', 0.027, 0.16, [-0.56, 1.0, zf + 0.19], C.steel, 'z', 14);
  k.rbox('paint', [0.07, 0.06, 0.11], [-0.56, 1.07, zf + 0.17], 0xdadad0, 0.012);
  k.rbox('paint', [0.22, 0.075, 0.14], [0.5, 1.2, zf + 0.08], 0x1b1c1e, 0.01);
  // bocal de liquide de refroidissement et lave-glace
  k.cyl('paint', 0.045, 0.13, [mx.halfInner - 0.09, 0.99, engineAt.z + 0.18], 0xdde3e5, 'y', 20);
  k.cyl('paint', 0.05, 0.02, [mx.halfInner - 0.09, 1.065, engineAt.z + 0.18], 0xc9a227, 'y', 20);
  // plateau de batterie (batterie posée en long le long de z : bornes rouge côté moteur, noire côté radiateur)
  k.rbox('steel', [0.22, 0.02, 0.3], [battery.x, battery.y - 0.01, battery.z], 0x3a3f45, 0.004);
  k.box('steel', [0.012, 0.16, 0.012], [battery.x, battery.y + 0.1, battery.z - 0.14], C.steelDark);
  k.box('steel', [0.012, 0.16, 0.012], [battery.x, battery.y + 0.1, battery.z + 0.14], C.steelDark);
  k.box('steel', [0.014, 0.012, 0.31], [battery.x, battery.y + 0.19, battery.z], C.steelDark);
  // câbles : batterie → démarreur (rouge) et masse (noir), alternateur → batterie
  const E = (p: V3): V3 => [engineAt.x + p[0] * mx.scale, engineAt.y + p[1] * mx.scale, engineAt.z + p[2] * mx.scale];
  k.tube('rubber', [[battery.x, battery.y + 0.24, battery.z - 0.085], [battery.x - 0.06, battery.y + 0.3, battery.z - 0.12], E([0.52, 0.5, 0.215]), E([0.5, 0.465, 0.195])], 0.0085, C.red, 26, 8);
  k.tube('rubber', [[battery.x, battery.y + 0.24, battery.z + 0.085], [battery.x + 0.1, battery.y + 0.1, battery.z + 0.15], [battery.x + 0.22, battery.y - 0.02, battery.z + 0.1]], 0.0105, 0x1a1a1c, 18, 8);
  k.tube('rubber', [E([-0.24, 0.545, 0.25]), E([-0.275, 0.4, 0.33]), E([-0.2, 0.12, 0.3]), E([0.0, 0.05, 0.28])], 0.0058, 0x1a1a1c, 24, 8);
  // charnières de capot
  [-1, 1].forEach((s) => k.rbox('steel', [0.09, 0.03, 0.06], [s * 0.62, 1.33, zf - 0.02], 0x2a2d31, 0.004));
  // traverse supérieure de la face avant
  k.rbox('paint', [w * 2 - 0.04, 0.05, 0.06], [0, 1.02, mx.zFront - 0.06], 0x1f2022, 0.006);
  return k;
}

/** Le bas du moteur est plus sale : les couleurs de sommets s'assombrissent vers le carter. */
function grime(geo: THREE.BufferGeometry): void {
  const pos = geo.getAttribute('position');
  const col = geo.getAttribute('color');
  if (!col) return;
  for (let i = 0; i < pos.count; i++) {
    const t = THREE.MathUtils.smoothstep(pos.getY(i), 0.05, 0.6);
    const f = 0.66 + 0.34 * t;
    col.setXYZ(i, col.getX(i) * f, col.getY(i) * f, col.getZ(i) * f);
  }
}

// --- assemblage ---------------------------------------------------------------------------------

export function buildEngineBay(mx: BayMetrics): EngineBayRig {
  const group = new THREE.Group();
  group.name = 'engineBay';
  const k = mx.scale;
  const engineAt = new THREE.Vector3(-0.18, mx.floorY - 0.03, mx.zFirewall + 0.09 + 0.22 * k);
  const engine = new THREE.Group();
  engine.position.copy(engineAt);
  engine.scale.setScalar(k);
  group.add(engine);

  const parts = {} as Record<PartId, BayPart>;
  PART_IDS.forEach((id) => (parts[id] = { id, real: [], ghost: [], anchor: new THREE.Vector3() }));
  const decor: THREE.Mesh[] = [];
  const ghostMat = new THREE.MeshBasicMaterial({ color: 0x4aa8ff, transparent: true, opacity: 0.2, depthWrite: false });

  const mount = (parent: THREE.Object3D, kit: Kit, part?: PartId, doubleSide = false): THREE.Group => {
    const g = new THREE.Group();
    kit.build().forEach((geo, slot) => {
      if (parent === engine && slot !== 'rubber') grime(geo);
      const mesh = new THREE.Mesh(geo, slotMaterial(slot as Slot, doubleSide));
      mesh.userData.slot = slot;
      if (part) {
        mesh.userData.partId = part;
        parts[part].real.push(mesh);
        const gh = new THREE.Mesh(geo, ghostMat);
        gh.userData.partId = part;
        gh.visible = false;
        g.add(gh);
        parts[part].ghost.push(gh);
      } else decor.push(mesh);
      g.add(mesh);
    });
    parent.add(g);
    return g;
  };

  mount(engine, kitEngineBody());
  mount(engine, kitBelt(), 'belt', true);
  mount(engine, kitAlternator(), 'alternator');
  mount(engine, kitStarter(), 'starter');
  mount(engine, kitInjectors(), 'injectors');
  mount(engine, kitFuelFilter(), 'fuelFilter');
  mount(engine, kitAirFilter(), 'airFilter');
  mount(engine, kitOil(), 'oil');
  mount(engine, kitClutchCover(), 'clutch');

  // trou noir derrière la trappe de visite : on y voit le disque quand l'embrayage est démonté
  const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.066, 0.004, 22), new THREE.MeshBasicMaterial({ color: 0x0a0a0b }));
  hole.rotation.x = Math.PI / 2;
  hole.position.set(0.4, 0.2, 0.2);
  engine.add(hole);
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.006, 22), new THREE.MeshStandardMaterial({ color: 0xb06a3a, roughness: 0.7, metalness: 0.3 }));
  disc.rotation.x = Math.PI / 2;
  disc.position.set(0.4, 0.2, 0.196);
  engine.add(disc);

  // radiateur et ventilateur (repère de la baie, pas de l'échelle moteur)
  const rad = kitRadiator(mx, engineAt);
  const radGroup = mount(group, rad.kit, 'radiator');
  rad.core.userData.partId = 'radiator';
  parts.radiator.real.push(rad.core);
  const radGhost = new THREE.Mesh(rad.core.geometry, ghostMat);
  radGhost.position.copy(rad.core.position);
  radGhost.userData.partId = 'radiator';
  radGhost.visible = false;
  parts.radiator.ghost.push(radGhost);
  radGroup.add(rad.core, radGhost);
  const fan = new THREE.Group();
  fan.position.set(0, 0.8, mx.zFront - 0.185);
  group.add(fan);
  mount(fan, rad.fanKit, 'radiator');

  // à droite du radiateur, devant la boîte : posée en long pour tenir entre les deux
  const battery = new THREE.Vector3(0.6, mx.floorY + 0.12, mx.zFront - 0.255);
  const batGroup = mount(group, kitBattery(), 'battery');
  batGroup.position.copy(battery);
  batGroup.rotation.y = Math.PI / 2;
  mount(group, kitBay(mx, engineAt, battery));

  const light = new THREE.PointLight(0xfff0d8, 0, 3.4, 1.6);
  light.position.set(engineAt.x, engineAt.y + 1.05, engineAt.z + 0.85);
  group.add(light);

  group.updateMatrixWorld(true);
  const box = new THREE.Box3();
  PART_IDS.forEach((id) => {
    box.makeEmpty();
    parts[id].real.forEach((m) => box.expandByObject(m));
    box.getCenter(parts[id].anchor);
  });
  const center = new THREE.Vector3(engineAt.x + 0.2 * k, engineAt.y + 0.36 * k, engineAt.z + 0.04 * k);

  const installed = {} as Record<PartId, boolean>;
  PART_IDS.forEach((id) => (installed[id] = true));
  const tint = new THREE.Color();
  let hoverId: PartId | null = null;
  let selId: PartId | null = null;

  const paintFocus = () => {
    PART_IDS.forEach((id) => {
      const sel = id === selId;
      const hov = id === hoverId;
      const hex = sel ? 0xb8801a : hov ? 0x2468a8 : 0x000000;
      const amount = sel ? (hov ? 0.85 : 0.6) : hov ? 0.55 : 0;
      parts[id].real.forEach((m) => {
        const mat = m.material as THREE.MeshStandardMaterial;
        mat.emissive.setHex(hex);
        mat.emissiveIntensity = amount;
      });
      parts[id].ghost.forEach((m) => {
        (m.material as THREE.MeshBasicMaterial).opacity = sel || hov ? 0.42 : 0.2;
      });
    });
  };

  return {
    group,
    parts,
    center,
    fan,
    light,
    sync(m) {
      PART_IDS.forEach((id) => {
        const st = m.parts[id];
        installed[id] = st.installed;
        parts[id].real.forEach((mesh) => {
          mesh.visible = st.installed;
          const slot = mesh.userData.slot as Slot | 'core';
          if (!st.installed) return;
          const mat = mesh.material as THREE.MeshStandardMaterial;
          if (slot === 'core') mat.color.setRGB(1, 1, 1).lerp(new THREE.Color(0.55, 0.45, 0.4), 1 - st.cond / 100);
          else mat.color.copy(tint.setRGB(1, 1, 1)).lerp(WORN[slot], 1 - st.cond / 100);
        });
        parts[id].ghost.forEach((mesh) => (mesh.visible = !st.installed));
      });
      const clutchGone = !m.parts.clutch.installed;
      hole.visible = clutchGone;
      disc.visible = clutchGone;
      paintFocus();
    },
    setFocus(hover, selected) {
      hoverId = hover;
      selId = selected;
      paintFocus();
    },
    pick(ray) {
      const list: THREE.Mesh[] = [...decor];
      PART_IDS.forEach((id) => list.push(...(installed[id] ? parts[id].real : parts[id].ghost)));
      const hit = ray.intersectObjects(list, false)[0];
      return (hit?.object.userData.partId as PartId | undefined) ?? null;
    },
    animate(dt, o) {
      const target = o.running ? (o.hot ? 14 : 3) : 0;
      fan.rotation.z -= dt * target;
      engine.position.y = engineAt.y + (o.running ? Math.sin(performance.now() * 0.09) * 0.0009 * (0.6 + o.rpm / 3000) : 0);
      engine.rotation.z = o.running ? Math.sin(performance.now() * 0.071) * 0.0016 : 0;
    }
  };
}
