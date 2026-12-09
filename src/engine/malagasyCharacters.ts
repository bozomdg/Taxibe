import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canvasMaterial, matPlain, matVertexColor, mulberry32, PartBuilder, sharedGeo } from './pbrMaterials';
// Photos privées (hors git) : absentes, les 4 hommes gardent une tête couleur peau.
const VISAGES = import.meta.glob<string>('../assets/pnj/visage-*.jpg', { eager: true, import: 'default', query: '?url' });
const visage = (n: number): string | undefined => VISAGES[`../assets/pnj/visage-${n}.jpg`];
const visage1 = visage(1);
const visage2 = visage(2);
const visage3 = visage(3);
const visage4 = visage(4);

/**
 * Générateur de personnages humains articulés (Antananarivo).
 * Hiérarchie : group → body (rebond du bassin) → torso (pivot vertical au sol)
 *   → tête (pivot cou) / épaules → coudes → mains ; body → hanches → genoux → pieds.
 * Géométries et matériaux partagés via cache : aucune allocation en boucle de rendu.
 */

export type PersonRole = 'commuter' | 'student' | 'market' | 'elder' | 'office' | 'police' | 'receveur' | 'driver';

export interface PersonConfig {
  seed: number;
  seated?: boolean;
  gender?: 'f' | 'm';
  role?: PersonRole;
  /** Buste seul (conducteurs / passagers vus à travers les vitres) */
  lite?: boolean;
}

export interface ArticulatedPersonRig {
  group: THREE.Group;
  body: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftElbow: THREE.Group;
  rightElbow: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftKnee: THREE.Group;
  rightKnee: THREE.Group;
  seated: boolean;
  /** Sac, panier sobika, chapeau, parapluie : détachés et projetés lors d'un choc */
  accessories: THREE.Object3D[];
  /** Pose des bras à l'arrêt, propre à chaque silhouette d'homme (voir MALE_LOOKS). */
  pose?: ArmPose;
}

/** Rayon (m) au-delà duquel les PNJ gardent une pose statique. */
export const PERSON_ANIM_RADIUS = 110;

const SKIN_TONES = [0x5a3820, 0x6d472b, 0x7c5032, 0x8a5a3a, 0x9a6a46, 0x4e301c];
const HAIR_COLORS = [0x14100c, 0x1d1510, 0x2a1d14, 0x18120e];
const TOP_COLORS = [0xb8432a, 0xd99a3c, 0x2e6b4f, 0x2f4f86, 0x9a3a5e, 0xeee6d6, 0x2f6f6a, 0x6b4c8a, 0xc9b48a, 0x7a2e2a];
const PANTS_COLORS = [0x1e2533, 0x33394a, 0x4a5240, 0x2a3e64, 0x27272a, 0x6b7280]; // pas de bruns proches de la peau (jambes qui semblaient nues)
const SKIRT_COLORS = [0x8a2f3c, 0x2b4c7e, 0x6b4a2a, 0x3a5f3a, 0x9a6a2a];
const CAP_COLORS = [0xc0392b, 0x1f3a5f, 0xf2f2f2, 0x2d5a27, 0x111111];

type TopStyle = 'tshirt' | 'shirt' | 'sweater' | 'jacket' | 'uniform';
type BottomStyle = 'pants' | 'jeans' | 'skirt' | 'dress' | 'joggers' | 'shorts';
type HairStyle = 'short' | 'braids' | 'bun' | 'cap' | 'satroka' | 'policeCap';
type ShoeStyle = 'sneakers' | 'city' | 'sandals';
type ArmPose = 'pockets' | 'crossed' | 'peace';
type PhotoHair = 'curly' | 'curlyTall' | 'wavy';

/** Les 4 hommes des photos de référence : tous les PNJ hommes (hors police) en reprennent un. */
interface MaleLook {
  face: string | undefined;
  /** moyenne des joues sur la photo (assortie au fondu de la texture du visage) */
  skin: number;
  hair: PhotoHair;
  top: TopStyle;
  topHex: number;
  heatherTop?: boolean;
  pocket?: boolean;
  bottom: BottomStyle;
  bottomHex: number;
  shoeHex: number;
  backpack?: number;
  pose?: ArmPose;
  scale: number;
}
const MALE_LOOKS: MaleLook[] = [
  // t-shirt pistache à poche, jogging gris chiné, Air Force blanches, mains dans les poches
  { face: visage1, skin: 0x8c5742, hair: 'curly', top: 'tshirt', topHex: 0xbfcca4, pocket: true, bottom: 'joggers', bottomHex: 0xa9a9a5, shoeHex: 0xf4f4f2, pose: 'pockets', scale: 1 },
  // t-shirt bleu ardoise, sac à dos gris, jean gris délavé, bras croisés
  { face: visage2, skin: 0x663b2c, hair: 'wavy', top: 'tshirt', topHex: 0x56667a, bottom: 'jeans', bottomHex: 0x9a9a96, shoeHex: 0xd6d8da, backpack: 0x666862, pose: 'crossed', scale: 1.03 },
  // sweat noir, short Nike gris, chaussettes blanches, TN blanc et vert d'eau, signe V
  { face: visage3, skin: 0xa1644d, hair: 'curlyTall', top: 'sweater', topHex: 0x161616, bottom: 'shorts', bottomHex: 0xa4a4a1, shoeHex: 0xcfe2da, pose: 'peace', scale: 1 },
  // t-shirt anthracite chiné, jean noir, baskets blanc-gris, bras le long du corps
  { face: visage4, skin: 0xab7460, hair: 'curly', top: 'tshirt', topHex: 0x4a4b4f, heatherTop: true, bottom: 'jeans', bottomHex: 0x2b2b2e, shoeHex: 0xe6e7e9, scale: 0.98 }
];

// --------------------------------------------------------------------------
// Matériaux textiles
// --------------------------------------------------------------------------
const lambaMat = (accent: string) =>
  canvasMaterial(`lamba:${accent}`, 128, 128, (c, rand) => {
    c.fillStyle = '#f3eee2';
    c.fillRect(0, 0, 128, 128);
    for (const y of [10, 18, 106, 114]) {
      c.fillStyle = accent;
      c.fillRect(0, y, 128, 4);
    }
    for (let i = 0; i < 700; i++) {
      c.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.25)' : 'rgba(120,100,80,0.12)';
      c.fillRect(rand() * 128, rand() * 128, 2, 1);
    }
  }, { side: THREE.DoubleSide, roughness: 0.95 });

const plaidMat = (hex: number) =>
  canvasMaterial(`plaid:${hex}`, 64, 64, (c) => {
    const base = new THREE.Color(hex);
    c.fillStyle = `#${base.getHexString()}`;
    c.fillRect(0, 0, 64, 64);
    c.fillStyle = 'rgba(255,255,255,0.22)';
    for (let i = 0; i < 64; i += 16) {
      c.fillRect(i, 0, 4, 64);
      c.fillRect(0, i, 64, 4);
    }
    c.fillStyle = 'rgba(0,0,0,0.18)';
    for (let i = 8; i < 64; i += 16) {
      c.fillRect(i, 0, 2, 64);
      c.fillRect(0, i, 64, 2);
    }
  }, { roughness: 0.92 });

const denimMat = (base = '#2f4b7c') =>
  canvasMaterial(`denim:${base}`, 64, 64, (c, rand) => {
    c.fillStyle = base;
    c.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 64; i += 2) {
      c.fillStyle = `rgba(200,210,230,${0.05 + rand() * 0.08})`;
      c.fillRect(0, i, 64, 1);
    }
    for (let i = 0; i < 120; i++) {
      c.fillStyle = 'rgba(220,230,245,0.12)';
      c.fillRect(rand() * 64, rand() * 64, 3, 1);
    }
  }, { roughness: 0.95 });

/** Jersey chiné (jogging, t-shirt gris) : mouchetis clair et sombre. */
const heatherMat = (hex: number) =>
  canvasMaterial(`heather:${hex}`, 64, 64, (c, rand) => {
    c.fillStyle = `#${new THREE.Color(hex).getHexString()}`;
    c.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 900; i++) {
      c.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.12)';
      c.fillRect(rand() * 64, rand() * 64, 1 + rand() * 2, 1);
    }
  }, { roughness: 0.97 });

const faceMats = new Map<string, THREE.MeshStandardMaterial>();
/** Visage photo (texture partagée par toutes les copies d'un même homme). */
const faceMat = (url: string) => {
  let m = faceMats.get(url);
  if (!m) {
    const map = new THREE.TextureLoader().load(url);
    map.colorSpace = THREE.SRGBColorSpace;
    m = new THREE.MeshStandardMaterial({ map, roughness: 0.62, envMapIntensity: 0.6 });
    faceMats.set(url, m);
  }
  return m;
};

const strawMat = () =>
  canvasMaterial('straw', 64, 64, (c, rand) => {
    c.fillStyle = '#d6b36a';
    c.fillRect(0, 0, 64, 64);
    for (let y = 0; y < 64; y += 4) {
      for (let x = 0; x < 64; x += 8) {
        c.fillStyle = (x / 8 + y / 4) % 2 === 0 ? 'rgba(120,80,30,0.35)' : 'rgba(255,240,190,0.3)';
        c.fillRect(x, y, 8, 4);
      }
    }
    for (let i = 0; i < 200; i++) {
      c.fillStyle = 'rgba(90,60,20,0.2)';
      c.fillRect(rand() * 64, rand() * 64, 1, 2);
    }
  }, { roughness: 0.95, side: THREE.DoubleSide });

const hairMat = (hex: number) =>
  canvasMaterial(`hair:${hex}`, 64, 64, (c, rand) => {
    c.fillStyle = `#${new THREE.Color(hex).getHexString()}`;
    c.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 900; i++) {
      c.strokeStyle = rand() < 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.35)';
      c.beginPath();
      c.arc(rand() * 64, rand() * 64, 1 + rand() * 1.5, 0, Math.PI * (1 + rand()));
      c.stroke();
    }
  }, { roughness: 0.96 });

const skinMat = (hex: number) => matPlain(hex, 0.62, 0, { envMapIntensity: 0.6 });

// --------------------------------------------------------------------------
// Géométries partagées
// --------------------------------------------------------------------------
const torsoGeo = (female: boolean, bulky: boolean) =>
  sharedGeo(`torso:${female}:${bulky}`, () => {
    const k = bulky ? 1.08 : 1;
    const pts: [number, number][] = female
      ? [[0.125, 0], [0.12, 0.08], [0.125, 0.18], [0.158, 0.3], [0.165, 0.36], [0.172, 0.44], [0.13, 0.5], [0.05, 0.53]]
      : [[0.13, 0], [0.14, 0.08], [0.148, 0.2], [0.165, 0.32], [0.182, 0.42], [0.18, 0.46], [0.12, 0.51], [0.05, 0.53]];
    const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r * k, y)), 14);
    g.scale(1, 1, 0.64);
    return g;
  });

const pelvisGeo = (female: boolean) =>
  sharedGeo(`pelvis:${female}`, () => {
    const w = female ? 0.172 : 0.152;
    const g = new THREE.LatheGeometry(
      ([[0.06, -0.12], [w * 0.92, -0.09], [w, -0.02], [w * 0.95, 0.06], [w * 0.86, 0.1]] as [number, number][]).map(
        ([r, y]) => new THREE.Vector2(r, y)
      ),
      12
    );
    g.scale(1, 1, 0.7);
    return g;
  });

/**
 * Membre galbé façon PS2 (deltoïde, avant-bras, cuisse, mollet), bouts en dôme :
 * le dôme recouvre l'articulation voisine, plus de jour au coude ni au genou.
 * Profils (rayon, y) du bas vers le haut, centrés sur le milieu du segment.
 */
const LIMB_PROFILES = {
  upperArm: [[0, -0.16], [0.03, -0.15], [0.04, -0.12], [0.046, -0.04], [0.05, 0.04], [0.051, 0.1], [0.044, 0.13], [0, 0.145]],
  forearm: [[0, -0.13], [0.028, -0.12], [0.031, -0.09], [0.038, 0], [0.042, 0.07], [0.04, 0.115], [0.025, 0.14], [0, 0.15]],
  thigh: [[0, -0.235], [0.045, -0.22], [0.053, -0.17], [0.066, -0.05], [0.073, 0.1], [0.074, 0.2], [0, 0.23]],
  calf: [[0, -0.21], [0.036, -0.2], [0.039, -0.16], [0.049, -0.03], [0.053, 0.08], [0.05, 0.17], [0.035, 0.21], [0, 0.23]]
} satisfies Record<string, [number, number][]>;
const limbGeo = (part: keyof typeof LIMB_PROFILES, girth = 1) =>
  sharedGeo(`limb:${part}:${girth}`, () => {
    const g = new THREE.LatheGeometry(LIMB_PROFILES[part].map(([r, y]) => new THREE.Vector2(r, y)), 8);
    g.scale(girth, 1, girth);
    return g;
  });

/** Torse avec col rond (t-shirt, sweat) fusionné : aucun appel de dessin en plus. */
const crewTorsoGeo = (bulky: boolean) =>
  sharedGeo(`torsoCrew:${bulky}`, () => {
    const torso = torsoGeo(false, bulky).clone();
    const ring = new THREE.TorusGeometry(0.062, 0.013, 6, 14);
    ring.rotateX(Math.PI / 2);
    // le torse est aplati à 0,64 en profondeur ; le col l'est moins pour ne pas rentrer dans le cou
    ring.scale(1, 1, 0.9);
    ring.translate(0, 0.512, 0);
    return mergeGeometries([torso, ring])!;
  });

type Garment = 'tee' | 'sweat' | 'denim' | 'jog' | 'short';
/**
 * Textile peint façon PS2 : plis ombrés, ourlet, et le détail propre au vêtement
 * (fil et usure du jean, côtes du sweat, logo du short). Haut du canvas = haut de la pièce.
 */
const garmentMat = (kind: Garment, hex: number, heather = false) =>
  canvasMaterial(`garment:${kind}:${hex}:${heather}`, 128, 128, (c, rand) => {
    const base = new THREE.Color(hex);
    const tone = (k: number) => `#${base.clone().multiplyScalar(k).getHexString()}`;
    c.fillStyle = tone(1);
    c.fillRect(0, 0, 128, 128);
    if (heather || kind === 'jog' || kind === 'short') {
      for (let i = 0; i < 2200; i++) {
        c.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.1)';
        c.fillRect(rand() * 128, rand() * 128, 1 + rand() * 2, 1);
      }
    }
    if (kind === 'denim') {
      for (let x = 0; x < 128; x += 2) {
        c.fillStyle = `rgba(255,255,255,${0.03 + rand() * 0.05})`;
        c.fillRect(x, 0, 1, 128);
      }
      // usure claire aux genoux (haut du mollet, bas de la cuisse) et coutures latérales
      const fade = (y0: number, y1: number) => {
        const g = c.createLinearGradient(0, y0, 0, y1);
        g.addColorStop(0, 'rgba(255,255,255,0)');
        g.addColorStop(0.5, 'rgba(255,255,255,0.13)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        c.fillStyle = g;
        c.fillRect(0, y0, 128, y1 - y0);
      };
      fade(0, 34);
      fade(88, 120);
      c.fillStyle = 'rgba(0,0,0,0.25)';
      for (const x of [31, 95]) c.fillRect(x, 0, 2, 128);
    }
    // plis : traits sombres doux, chacun bordé d'un reflet
    for (let i = 0; i < 16; i++) {
      const x = rand() * 128, y = rand() * 128, dx = (rand() - 0.5) * 40, dy = 10 + rand() * 26;
      c.lineWidth = 2 + rand() * 3;
      c.strokeStyle = 'rgba(0,0,0,0.12)';
      c.beginPath();
      c.moveTo(x, y);
      c.quadraticCurveTo(x + dx, y + dy * 0.5, x + dx * 0.4, y + dy);
      c.stroke();
      c.strokeStyle = 'rgba(255,255,255,0.06)';
      c.beginPath();
      c.moveTo(x + 3, y);
      c.quadraticCurveTo(x + dx + 3, y + dy * 0.5, x + dx * 0.4 + 3, y + dy);
      c.stroke();
    }
    // ourlet en bas de pièce (bas du t-shirt, bas de manche, bas de jambe)
    c.fillStyle = tone(0.78);
    c.fillRect(0, 121, 128, 3);
    if (kind === 'sweat') {
      c.fillStyle = 'rgba(255,255,255,0.07)';
      for (let x = 0; x < 128; x += 3) c.fillRect(x, 112, 1, 16);
    }
    if (kind === 'short') {
      // virgule noire sur le devant de la cuisse
      c.strokeStyle = '#1c1c1c';
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(8, 96);
      c.quadraticCurveTo(13, 106, 28, 92);
      c.stroke();
    }
  }, { roughness: 0.95 });

const cyl = (rt: number, rb: number, h: number, seg = 8) =>
  sharedGeo(`cyl:${rt}:${rb}:${h}:${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));
const sphere = (r: number, ws = 10, hs = 8) => sharedGeo(`sph:${r}:${ws}:${hs}`, () => new THREE.SphereGeometry(r, ws, hs));
const box = (x: number, y: number, z: number) => sharedGeo(`box:${x}:${y}:${z}`, () => new THREE.BoxGeometry(x, y, z));

/** Visage stylisé réaliste : crâne, mâchoire, nez, oreilles (fusionnés). */
const headSkinGeo = (variant: number) =>
  sharedGeo(`headSkin:${variant}`, () => {
    const pb = new PartBuilder();
    const jaw = [1.02, 1.08, 0.96][variant];
    pb.add('s', new THREE.SphereGeometry(0.1, 16, 12), [0, 0.112, 0], [0, 0, 0], [0.92, 1.1, 1.04]);
    pb.add('s', new THREE.SphereGeometry(0.074, 12, 10), [0, 0.058, 0.028], [0, 0, 0], [jaw, 0.82, 1]);
    pb.add('s', new THREE.ConeGeometry(0.019, 0.05, 5), [0, 0.098, 0.1], [Math.PI / 2 + 0.35, 0, 0], [1.1, 1, 0.8]);
    pb.add('s', new THREE.SphereGeometry(0.016, 6, 5), [0, 0.082, 0.104], [0, 0, 0], [1.6, 0.7, 0.8]);
    for (const sx of [-1, 1]) {
      pb.add('s', new THREE.SphereGeometry(0.026, 8, 6), [sx * 0.093, 0.1, -0.005], [0, 0, 0], [0.45, 1, 0.75]);
      pb.add('s', new THREE.SphereGeometry(0.022, 8, 6), [sx * 0.055, 0.074, 0.075], [0, 0, 0], [1.2, 0.8, 0.6]);
    }
    return pb.build().get('s')!;
  });

/** Yeux, sourcils et lèvres (sombres) + coiffure dans la même géométrie. */
const hairGeo = (style: HairStyle) =>
  sharedGeo(`hairGeo:${style}`, () => {
    const pb = new PartBuilder();
    for (const sx of [-1, 1]) {
      pb.add('h', new THREE.SphereGeometry(0.012, 6, 5), [sx * 0.036, 0.118, 0.092]);
      pb.add('h', new THREE.BoxGeometry(0.04, 0.008, 0.012), [sx * 0.037, 0.142, 0.094], [0, 0, sx * -0.12]);
    }
    pb.add('h', new THREE.BoxGeometry(0.038, 0.008, 0.01), [0, 0.056, 0.098]);
    if (style !== 'policeCap') {
      pb.add('h', new THREE.SphereGeometry(0.106, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), [0, 0.118, -0.006], [-0.25, 0, 0], [0.95, 1.08, 1.06]);
    }
    if (style === 'braids') {
      for (let i = 0; i < 9; i++) {
        const a = (i / 8 - 0.5) * 2.4;
        pb.add('h', new THREE.CylinderGeometry(0.011, 0.008, 0.26, 5), [Math.sin(a) * 0.085, 0.02, -0.06 - Math.cos(a) * 0.03], [0.25, 0, -Math.sin(a) * 0.2]);
      }
    } else if (style === 'bun') {
      pb.add('h', new THREE.SphereGeometry(0.048, 10, 8), [0, 0.19, -0.075]);
    }
    return pb.build().get('h')!;
  });

/**
 * Tête à visage photo : crâne ovale + oreilles, UV en projection frontale.
 * Repère de la texture : u 0..1 = x -0.09..0.09, v 0..1 = y -0.01..0.23 ; l'arrière pointe sur la peau du bord.
 */
const photoHeadGeo = () =>
  sharedGeo('photoHead', () => {
    const skull = new THREE.SphereGeometry(0.1, 22, 16);
    skull.scale(0.82, 1.15, 1);
    skull.translate(0, 0.11, 0.004);
    const ears = [-1, 1].map((sx) => {
      const e = new THREE.SphereGeometry(0.024, 8, 6);
      e.scale(0.45, 1, 0.75);
      e.translate(sx * 0.081, 0.1, -0.004);
      return e;
    });
    const g = mergeGeometries([skull, ...ears])!;
    const pos = g.getAttribute('position');
    const uv = g.getAttribute('uv');
    for (let i = 0; i < pos.count; i++) {
      // l'arrière pointe sur le bord de peau de son côté (u) et en haut (v) : les triangles de jonction
      // n'interpolent alors que dans la peau, jamais à travers le visage
      const x = pos.getX(i);
      const u = THREE.MathUtils.clamp(0.5 + x / 0.18, 0.015, 0.985);
      if (pos.getZ(i) > 0.012) uv.setXY(i, u, THREE.MathUtils.clamp((pos.getY(i) + 0.01) / 0.24, 0.015, 0.985));
      else uv.setXY(i, x >= 0 ? 0.985 : 0.015, 0.985);
    }
    return g;
  });

/**
 * Cheveux des 4 hommes, collés au crâne : calotte inclinée (front dégagé à la lisière,
 * nuque couverte) puis boucles posées sur sa surface. Même ellipsoïde que photoHeadGeo.
 */
const photoHairGeo = (style: PhotoHair) =>
  sharedGeo(`photoHair:${style}`, () => {
    const pb = new PartBuilder();
    const tall = style === 'curlyTall' ? 1.22 : 1;
    const puff = style === 'wavy' ? 1.1 : 1.05;
    const [ax, ay, az] = [0.082 * puff, 0.115 * puff, 0.1 * puff];
    const tilt = 0.5; // bord avant remonté à la lisière, bord arrière descendu sur la nuque
    const edge = 1.45; // angle polaire du bord de la calotte avant inclinaison
    pb.add('h', new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, edge), [0, 0.11, 0.004], [-tilt, 0, 0], [ax, ay * tall, az]);
    const rand = mulberry32(style.length * 977 + 3);
    const lumps = style === 'wavy' ? 30 : 34;
    for (let i = 0; i < lumps; i++) {
      // point de la calotte (avant inclinaison), puis même inclinaison que la calotte
      const th = Math.sqrt(rand()) * (edge - 0.12);
      const ph = rand() * Math.PI * 2;
      const lx = Math.sin(th) * Math.cos(ph), ly = Math.cos(th), lz = Math.sin(th) * Math.sin(ph);
      const y1 = ly * Math.cos(tilt) - lz * Math.sin(-tilt);
      const z1 = ly * Math.sin(-tilt) + lz * Math.cos(tilt);
      const k = style === 'wavy' ? 0.03 : 0.024;
      pb.add('h', new THREE.SphereGeometry(k, 6, 5), [lx * ax, 0.11 + y1 * ay * tall, 0.004 + z1 * az], [0, 0, 0], [1, style === 'wavy' ? 0.75 : 1, 1]);
    }
    if (style === 'wavy') {
      // mèches en bataille sur le front et au-dessus des oreilles
      for (const [x, y, z, rz] of [[-0.045, 0.19, 0.082, 0.5], [0.0, 0.198, 0.09, 0.1], [0.045, 0.19, 0.082, -0.5], [-0.08, 0.15, 0.035, 0.2], [0.08, 0.15, 0.035, -0.2]] as const) {
        pb.add('h', new THREE.SphereGeometry(0.03, 6, 5), [x, y, z], [0, 0, rz], [1.2, 0.7, 0.8]);
      }
    }
    return pb.build().get('h')!;
  });

const shoeGeo = (style: ShoeStyle, upper: number, skin: number) =>
  sharedGeo(`shoe:${style}:${upper}:${skin}`, () => {
    const pb = new PartBuilder();
    if (style === 'sandals') {
      pb.add('f', new THREE.BoxGeometry(0.085, 0.045, 0.22), [0, -0.022, 0.045], [0, 0, 0], [1, 1, 1], { color: skin });
      pb.add('f', new THREE.BoxGeometry(0.095, 0.018, 0.24), [0, -0.058, 0.045], [0, 0, 0], [1, 1, 1], { color: 0x3a2a1c });
      pb.add('f', new THREE.BoxGeometry(0.1, 0.02, 0.025), [0, -0.03, 0.09], [0, 0, 0], [1, 1, 1], { color: 0x2a1a10 });
    } else {
      const sole = style === 'sneakers' ? 0xf2f0ea : 0x1a1410;
      pb.add('f', new THREE.SphereGeometry(0.06, 10, 8), [0, -0.028, 0.06], [0, 0, 0], [0.82, 0.62, 2.1], { color: upper });
      pb.add('f', new THREE.BoxGeometry(0.1, 0.025, 0.25), [0, -0.058, 0.05], [0, 0, 0], [1, 1, 1], { color: sole });
      if (style === 'sneakers') pb.add('f', new THREE.BoxGeometry(0.102, 0.012, 0.08), [0, -0.01, 0.07], [0, 0, 0], [1, 1, 1], { color: 0xfafafa });
    }
    return pb.build().get('f')!;
  });

/** Main (paume + doigts serrés + pouce). */
const handGeo = () =>
  sharedGeo('hand', () => {
    const pb = new PartBuilder();
    pb.add('h', new THREE.SphereGeometry(0.04, 8, 6), [0, -0.04, 0], [0, 0, 0], [0.62, 1.2, 0.95]);
    pb.add('h', new THREE.SphereGeometry(0.016, 6, 5), [0, -0.035, 0.032], [0.4, 0, 0], [1, 1.6, 1]);
    return pb.build().get('h')!;
  });

// --------------------------------------------------------------------------
// Construction
// --------------------------------------------------------------------------
function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, pos?: [number, number, number], shadow = false) {
  const m = new THREE.Mesh(geo, mat);
  if (pos) m.position.set(pos[0], pos[1], pos[2]);
  m.castShadow = shadow;
  parent.add(m);
  return m;
}

function pick<T>(arr: T[], rand: () => number): T {
  return arr[Math.floor(rand() * arr.length) % arr.length];
}

/**
 * Crée une personne articulée. Rétro-compatible : `createArticulatedPerson(seed, seated)`.
 */
export function createArticulatedPerson(config: PersonConfig | number, seatedArg = false): ArticulatedPersonRig {
  const cfg: PersonConfig = typeof config === 'number' ? { seed: config, seated: seatedArg } : config;
  const rand = mulberry32(cfg.seed * 7919 + 17);
  const seated = !!cfg.seated;
  const role: PersonRole = cfg.role ?? (rand() < 0.22 ? 'student' : rand() < 0.2 ? 'market' : rand() < 0.15 ? 'elder' : rand() < 0.2 ? 'office' : 'commuter');
  const female = cfg.gender ? cfg.gender === 'f' : role === 'market' ? rand() < 0.85 : rand() < 0.48;
  const lite = !!cfg.lite;
  const look = !female && role !== 'police' ? MALE_LOOKS[Math.floor(rand() * MALE_LOOKS.length) % MALE_LOOKS.length] : null;

  const skin = look ? look.skin : pick(SKIN_TONES, rand);
  const hair = role === 'elder' ? 0x8a857c : pick(HAIR_COLORS, rand);
  const topStyle: TopStyle = look ? look.top :
    role === 'police' ? 'uniform' : role === 'office' ? (rand() < 0.5 ? 'shirt' : 'jacket') : role === 'elder' ? 'sweater' : pick<TopStyle>(['tshirt', 'tshirt', 'shirt', 'sweater', 'jacket'], rand);
  const bottom: BottomStyle = look ? look.bottom :
    female && role !== 'police' ? pick<BottomStyle>(['skirt', 'dress', 'jeans', 'skirt'], rand) : role === 'student' ? 'jeans' : pick<BottomStyle>(['pants', 'jeans', 'pants'], rand);
  // le chauffeur reste tête nue : la caméra cockpit est placée à hauteur de ses yeux
  const hairStyle: HairStyle =
    role === 'police'
      ? 'policeCap'
      : role === 'driver'
        ? 'short'
        : role === 'elder' && !female
        ? 'satroka'
        : female
          ? pick<HairStyle>(['braids', 'bun', 'short', 'braids'], rand)
          : pick<HairStyle>(['short', 'short', 'cap', role === 'market' ? 'satroka' : 'short'], rand);
  const shoe: ShoeStyle = look ? 'sneakers' : role === 'office' || role === 'police' ? 'city' : role === 'student' ? 'sneakers' : pick<ShoeStyle>(['sneakers', 'sandals', 'city', 'sandals'], rand);
  const topHex = look ? look.topHex : role === 'police' ? 0x2c3e66 : pick(TOP_COLORS, rand);
  const bottomHex = look ? look.bottomHex : bottom === 'jeans' ? 0x2f4b7c : bottom === 'skirt' || bottom === 'dress' ? pick(SKIRT_COLORS, rand) : role === 'police' ? 0x1e2533 : pick(PANTS_COLORS, rand);
  const wearsLamba = !look && !lite && role !== 'driver' && (role === 'elder' || (role === 'market' && rand() < 0.5) || rand() < 0.12);

  const sMat = skinMat(skin);
  const topMat = look
    ? garmentMat(topStyle === 'sweater' ? 'sweat' : 'tee', topHex, look.heatherTop)
    : topStyle === 'shirt' && rand() < 0.45 ? plaidMat(topHex) : matPlain(topHex, 0.9);
  const bottomMat = look
    ? garmentMat(bottom === 'jeans' ? 'denim' : bottom === 'shorts' ? 'short' : 'jog', bottomHex)
    : bottom === 'jeans'
      ? denimMat(look ? `#${new THREE.Color(bottomHex).getHexString()}` : undefined)
      : bottom === 'joggers' || bottom === 'shorts'
        ? heatherMat(bottomHex)
        : matPlain(bottomHex, 0.92);
  const sleeveLong = topStyle !== 'tshirt';
  const legsSkin = bottom === 'skirt' || bottom === 'dress';
  const dressMat = bottom === 'dress' ? matPlain(bottomHex, 0.9) : topMat;

  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  if (!seated) body.scale.setScalar(look ? look.scale : 0.93 + rand() * 0.12);
  const torso = new THREE.Group();
  body.add(torso);

  const dy = seated ? -0.5 : 0;
  const hipY = 0.9 + dy;
  const waistY = 0.95 + dy;
  const shoulderY = 1.4 + dy;
  const neckY = 1.5 + dy;

  // --- Bassin & buste ---
  mesh(pelvisGeo(female), bottom === 'dress' ? dressMat : bottomMat, torso, [0, hipY, 0], true);
  mesh(look ? crewTorsoGeo(topStyle === 'sweater') : torsoGeo(female, topStyle === 'sweater' || topStyle === 'jacket'), bottom === 'dress' ? dressMat : topMat, torso, [0, waistY, 0], true);
  mesh(cyl(0.048, 0.056, 0.12), sMat, torso, [0, neckY - 0.06, 0.005]);

  if (topStyle === 'shirt' || topStyle === 'uniform') {
    // col de chemise + patte de boutonnage
    const collar = mesh(cyl(0.06, 0.075, 0.05, 10), topMat, torso, [0, neckY - 0.07, 0]);
    collar.scale.set(1, 1, 0.85);
    // ton sur ton : en crème, la patte se lisait comme un défaut d'affichage
    mesh(box(0.014, 0.42, 0.012), matPlain(new THREE.Color(topHex).multiplyScalar(0.7).getHex(), 0.8), torso, [0, waistY + 0.24, 0.108]);
  } else if (topStyle === 'jacket') {
    // veste ouverte sur un t-shirt
    mesh(box(0.1, 0.4, 0.02), matPlain(0x8f8a80, 0.85), torso, [0, waistY + 0.23, 0.098]);
    for (const sx of [-1, 1]) {
      const lapel = mesh(box(0.05, 0.16, 0.015), topMat, torso, [sx * 0.06, waistY + 0.4, 0.104]);
      lapel.rotation.z = sx * 0.3;
    }
  } else if (look?.pocket) {
    // poche poitrine, côté gauche
    mesh(box(0.075, 0.085, 0.008), matPlain(new THREE.Color(topHex).multiplyScalar(0.9).getHex(), 0.9), torso, [0.07, waistY + 0.31, 0.108]);
  } else if (topStyle === 'sweater') {
    mesh(cyl(0.155, 0.15, 0.05, 14), matPlain(new THREE.Color(topHex).multiplyScalar(0.8).getHex(), 0.95), torso, [0, waistY + 0.02, 0]).scale.set(1, 1, 0.66);
  }

  if (bottom === 'shorts') {
    // cordon de serrage du short
    for (const sx of [-1, 1]) mesh(box(0.006, 0.16, 0.006), matPlain(0x1a1a1a, 0.7), torso, [sx * 0.02, hipY - 0.02, 0.112]);
  }

  if (bottom === 'skirt' || bottom === 'dress') {
    const len = seated ? 0.22 : bottom === 'dress' ? 0.58 : 0.5;
    const flare = seated ? 0.27 : 0.25;
    const skirt = mesh(
      sharedGeo(`skirt:${len}:${flare}`, () => {
        const g = new THREE.CylinderGeometry(0.165, flare, len, 14, 1, true);
        g.translate(0, -len / 2, 0);
        return g;
      }),
      matPlain(bottomHex, 0.9, 0, { side: THREE.DoubleSide }),
      torso,
      [0, hipY + 0.08, 0],
      true
    );
    skirt.scale.set(1, 1, 0.8);
    if (seated) skirt.rotation.x = -1.2;
  }

  if (wearsLamba) {
    // lamba drapé sur les épaules, un pan rejeté sur l'épaule gauche
    const lm = lambaMat(pick(['#8a2f3c', '#2b4c7e', '#3a5f3a', '#6b4a2a'], rand));
    const drape = mesh(
      sharedGeo('lambaDrape', () => {
        const g = new THREE.CylinderGeometry(0.2, 0.235, 0.34, 16, 1, true);
        g.scale(1, 1, 0.72);
        return g;
      }),
      lm,
      torso,
      [0, shoulderY - 0.13, 0],
      true
    );
    drape.rotation.x = 0.05;
    const flap = mesh(box(0.14, 0.4, 0.012), lm, torso, [0.11, shoulderY - 0.18, -0.12]);
    flap.rotation.set(0.15, 0.4, -0.2);
  }

  // --- Accessoires du quotidien ---
  const accessories: THREE.Object3D[] = [];
  if (look?.backpack && !lite && !seated) {
    const packMat = matPlain(look.backpack, 0.85);
    const pack = mesh(box(0.29, 0.4, 0.14), packMat, torso, [0, waistY + 0.26, -0.165], true);
    pack.rotation.x = -0.05;
    mesh(box(0.22, 0.13, 0.05), matPlain(new THREE.Color(look.backpack).multiplyScalar(0.8).getHex(), 0.85), pack, [0, -0.1, -0.085]);
    accessories.push(pack);
    // bretelles larges passées par-dessus les épaules, liseré sombre
    for (const sx of [-1, 1]) {
      mesh(box(0.05, 0.36, 0.02), packMat, torso, [sx * 0.1, waistY + 0.3, 0.1]);
      mesh(box(0.012, 0.36, 0.022), matPlain(0x1a1a1a, 0.8), torso, [sx * 0.115, waistY + 0.3, 0.1]);
    }
  } else if (!lite && !seated && !look) {
    if (role === 'student') {
      const pack = mesh(box(0.27, 0.36, 0.13), matPlain(pick([0x1f2937, 0x7f1d1d, 0x14532d, 0x1e3a8a], rand), 0.85), torso, [0, waistY + 0.27, -0.16], true);
      pack.rotation.x = -0.05;
      mesh(box(0.2, 0.12, 0.05), matPlain(0x111827, 0.8), pack, [0, -0.11, -0.08]);
      accessories.push(pack);
      for (const sx of [-1, 1]) mesh(box(0.035, 0.4, 0.02), matPlain(0x111827, 0.8), torso, [sx * 0.1, waistY + 0.3, 0.1]);
    } else if (female && role !== 'market' && rand() < 0.5) {
      const bag = mesh(box(0.22, 0.17, 0.07), matPlain(pick([0x5b2b1a, 0x111111, 0x8a5a2b, 0x6d1f3a], rand), 0.6), torso, [0.2, hipY + 0.06, 0.02], true);
      bag.rotation.z = 0.08;
      accessories.push(bag);
      mesh(box(0.02, 0.5, 0.012), matPlain(0x3a2a1c, 0.7), torso, [0.12, waistY + 0.32, 0.03]).rotation.z = 0.5;
    }
  }

  // --- Tête ---
  const head = new THREE.Group();
  head.position.set(0, neckY, 0);
  torso.add(head);
  if (look) {
    mesh(photoHeadGeo(), look.face ? faceMat(look.face) : sMat, head, undefined, true);
    mesh(photoHairGeo(look.hair), hairMat(0x15100c), head);
  } else {
    mesh(headSkinGeo(Math.floor(rand() * 3)), sMat, head, undefined, true);
    mesh(hairGeo(hairStyle === 'cap' || hairStyle === 'satroka' ? 'short' : hairStyle), hairMat(hair), head);
  }
  // chapeau / sobika porté sur la tête : un seul groupe, détachable d'un bloc
  const hat = new THREE.Group();
  head.add(hat);
  if (look) {
    // tête nue : les cheveux font la ressemblance
  } else if (hairStyle === 'cap' || hairStyle === 'policeCap') {
    const capMat = matPlain(hairStyle === 'policeCap' ? 0x1e2a44 : pick(CAP_COLORS, rand), 0.85);
    mesh(sharedGeo('capCrown', () => new THREE.SphereGeometry(0.11, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5)), capMat, hat, [0, 0.14, -0.005]).scale.set(0.98, 0.75, 1.05);
    const visor = mesh(sharedGeo('capVisor', () => new THREE.CylinderGeometry(0.075, 0.075, 0.01, 12, 1, false, -Math.PI / 2, Math.PI)), hairStyle === 'policeCap' ? matPlain(0x0b0b0b, 0.3) : capMat, hat, [0, 0.145, 0.07]);
    visor.rotation.x = 0.12;
    if (hairStyle === 'policeCap') mesh(box(0.05, 0.03, 0.01), matPlain(0xd4af37, 0.3, 0.8), hat, [0, 0.19, 0.105]);
  } else if (hairStyle === 'satroka') {
    const sm = strawMat();
    mesh(cyl(0.2, 0.215, 0.012, 20), sm, hat, [0, 0.17, 0]);
    mesh(cyl(0.095, 0.112, 0.1, 14), sm, hat, [0, 0.225, 0]);
    mesh(cyl(0.114, 0.114, 0.022, 14), matPlain(0x2a1d14, 0.8), hat, [0, 0.19, 0]);
  }
  if (!lite && !seated && role === 'market' && female && rand() < 0.5) {
    // sobika porté sur la tête
    const sob = mesh(cyl(0.16, 0.12, 0.16, 14), strawMat(), hat, [0, 0.31, 0], true);
    sob.rotation.z = 0.04;
    mesh(cyl(0.15, 0.15, 0.03, 14), matPlain(0xd84f2a, 0.8), hat, [0, 0.4, 0]);
  }
  if (hat.children.length > 0) accessories.push(hat);

  // --- Bras (épaule → coude → main) ---
  const sleeveMat = topMat;
  const createArm = (side: number) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * (female ? 0.19 : 0.2), shoulderY, 0);
    torso.add(shoulder);
    // moignon d'épaule élargi vers le torse : sans lui le bras semble décollé (torse étroit à cette hauteur)
    mesh(sphere(0.056), bottom === 'dress' ? dressMat : sleeveMat, shoulder, [-side * 0.025, -0.012, 0]).scale.set(1.45, 1.05, 1.05);
    mesh(limbGeo('upperArm'), sleeveMat, shoulder, [0, -0.135, 0], true);
    const elbow = new THREE.Group();
    elbow.position.set(0, -0.27, 0);
    shoulder.add(elbow);
    mesh(limbGeo('forearm'), sleeveLong ? sleeveMat : sMat, elbow, [0, -0.12, 0]);
    const hand = mesh(handGeo(), sMat, elbow, [0, -0.235, 0]);
    hand.rotation.y = side * 0.2;
    return { shoulder, elbow };
  };
  const L = createArm(1);
  const R = createArm(-1);

  if (!lite && !seated && role === 'market' && female && rand() < 0.6) {
    // sobika tenu à la main (panier tressé du marché)
    const sob = mesh(cyl(0.13, 0.1, 0.15, 14), strawMat(), R.elbow, [0, -0.33, 0.04], true);
    mesh(sharedGeo('sobHandle', () => new THREE.TorusGeometry(0.1, 0.008, 4, 12, Math.PI)), strawMat(), sob, [0, 0.075, 0]);
    accessories.push(sob);
  } else if (!look && !lite && !seated && rand() < 0.12) {
    // parapluie coloré
    const umb = new THREE.Group();
    umb.position.set(0, -0.24, 0.02);
    R.elbow.add(umb);
    accessories.push(umb);
    mesh(cyl(0.008, 0.008, 0.85, 5), matPlain(0x222222, 0.5, 0.6), umb, [0, 0.4, 0]);
    const canopy = mesh(sharedGeo('umbrella', () => new THREE.ConeGeometry(0.55, 0.22, 8, 1, true)), matPlain(pick([0xd62828, 0x1d4ed8, 0xf59e0b, 0x15803d, 0x7c3aed], rand), 0.7, 0, { side: THREE.DoubleSide }), umb, [0, 0.82, 0], true);
    canopy.rotation.y = 0.3;
  }

  // --- Jambes (hanche → genou → pied) ---
  const shoeHex = look ? look.shoeHex : shoe === 'sneakers' ? pick([0xf5f5f5, 0x1f2937, 0xb91c1c, 0x2563eb], rand) : shoe === 'city' ? pick([0x1a1410, 0x3b2416], rand) : 0x3a2a1c;
  const createLeg = (side: number) => {
    const hip = new THREE.Group();
    hip.position.set(side * (female ? 0.092 : 0.088), hipY, 0);
    body.add(hip);
    const knee = new THREE.Group();
    knee.position.set(0, -0.43, 0);
    hip.add(knee);
    if (!lite) {
      // jogging et short sont amples : cuisse et mollet plus larges
      const loose = bottom === 'joggers' || bottom === 'shorts' ? 1.14 : 1;
      mesh(limbGeo('thigh', loose), legsSkin ? sMat : bottomMat, hip, [0, -0.215, 0], true);
      mesh(limbGeo('calf', bottom === 'joggers' ? 1.12 : 1), legsSkin || bottom === 'shorts' ? sMat : bottomMat, knee, [0, -0.2, 0], true);
      if (bottom === 'shorts') {
        // ourlet du short sur le genou, chaussettes blanches montantes
        mesh(cyl(0.064, 0.062, 0.07, 8), bottomMat, knee, [0, 0.0, 0]);
        mesh(cyl(0.043, 0.041, 0.11, 8), matPlain(0xf2f2f0, 0.9), knee, [0, -0.31, 0]);
      } else if (bottom === 'joggers') {
        mesh(cyl(0.046, 0.046, 0.05, 8), bottomMat, knee, [0, -0.34, 0]);
      }
      mesh(shoeGeo(shoe, shoeHex, skin), matVertexColor(0.7), knee, [0, -0.37, 0]);
    }
    return { hip, knee };
  };
  const LL = createLeg(1);
  const RL = createLeg(-1);

  const rig: ArticulatedPersonRig = {
    group,
    body,
    torso,
    head,
    leftArm: L.shoulder,
    rightArm: R.shoulder,
    leftElbow: L.elbow,
    rightElbow: R.elbow,
    leftLeg: LL.hip,
    rightLeg: RL.hip,
    leftKnee: LL.knee,
    rightKnee: RL.knee,
    seated,
    accessories,
    pose: look?.pose
  };
  resetPersonPose(rig);
  return rig;
}

// --------------------------------------------------------------------------
// Animations procédurales
// --------------------------------------------------------------------------

/** Cycle de marche complet : bras/jambes opposés, flexion des genoux, rebond du bassin. */
export function animatePersonWalk(rig: ArticulatedPersonRig, phase: number, amplitude = 0.55) {
  if (rig.seated) return;
  const s = Math.sin(phase);
  const c = Math.cos(phase);
  rig.leftLeg.rotation.x = -s * amplitude;
  rig.rightLeg.rotation.x = s * amplitude;
  // le genou se plie pendant la phase de lever du pied
  rig.leftKnee.rotation.x = 0.06 + Math.max(0, c) * amplitude * 1.55;
  rig.rightKnee.rotation.x = 0.06 + Math.max(0, -c) * amplitude * 1.55;
  rig.leftArm.rotation.set(s * amplitude * 0.75, 0, 0.06);
  rig.rightArm.rotation.set(-s * amplitude * 0.75, 0, -0.06);
  rig.leftElbow.rotation.x = -0.25 - Math.max(0, s) * amplitude * 0.6;
  rig.rightElbow.rotation.x = -0.25 - Math.max(0, -s) * amplitude * 0.6;
  rig.body.position.y = -0.035 + Math.abs(c) * 0.035;
  rig.torso.rotation.set(0.04, s * amplitude * 0.14, 0);
  rig.head.rotation.set(0.02, -s * amplitude * 0.08, 0);
}

/** Attente naturelle : transfert du poids, regard vers `lookYaw` (rad, repère local). */
export function animatePersonIdle(rig: ArticulatedPersonRig, t: number, lookYaw = 0) {
  if (rig.seated) return;
  const sway = Math.sin(t * 0.9);
  rig.body.position.set(sway * 0.025, -0.004 * Math.abs(sway), 0);
  rig.torso.rotation.set(0.02, 0, -sway * 0.03);
  rig.leftLeg.rotation.set(0, 0, 0.02 + Math.max(0, sway) * 0.05);
  rig.rightLeg.rotation.set(0, 0, -0.02 + Math.min(0, sway) * 0.05);
  rig.leftKnee.rotation.x = 0.04 + Math.max(0, -sway) * 0.12;
  rig.rightKnee.rotation.x = 0.04 + Math.max(0, sway) * 0.12;
  rig.leftArm.rotation.set(Math.sin(t * 0.7) * 0.04, 0, 0.08);
  rig.rightArm.rotation.set(-Math.sin(t * 0.7) * 0.04, 0, -0.08);
  rig.leftElbow.rotation.x = -0.18;
  rig.rightElbow.rotation.x = -0.18;
  rig.head.rotation.set(0.04 + Math.sin(t * 0.5) * 0.03, THREE.MathUtils.clamp(lookYaw, -1.1, 1.1), 0);
  applyArmPose(rig);
}

/**
 * Pose de bras propre à la silhouette (photo de référence), à l'arrêt.
 * Coudes : x plie l'avant-bras vers l'avant, z le ramène vers l'intérieur.
 */
function applyArmPose(rig: ArticulatedPersonRig) {
  switch (rig.pose) {
    case 'pockets':
      rig.leftArm.rotation.set(0.12, 0, 0.13);
      rig.rightArm.rotation.set(0.12, 0, -0.13);
      rig.leftElbow.rotation.set(-0.45, 0, -0.2);
      rig.rightElbow.rotation.set(-0.45, 0, 0.2);
      break;
    case 'crossed':
      rig.leftArm.rotation.set(-0.3, 0, 0.12);
      rig.rightArm.rotation.set(-0.3, 0, -0.12);
      rig.leftElbow.rotation.set(-1.62, 0, -1.05);
      rig.rightElbow.rotation.set(-1.78, 0, 1.05);
      break;
    case 'peace':
      rig.rightArm.rotation.set(-0.35, 0, -0.08);
      rig.rightElbow.rotation.set(-2.15, 0, 0.55);
      break;
  }
}

/** Geste de la main levée pour héler le taxibe qui approche. */
export function animatePersonHail(rig: ArticulatedPersonRig, t: number, lookYaw = 0) {
  animatePersonIdle(rig, t, lookYaw);
  const wave = Math.sin(t * 7);
  rig.rightArm.rotation.set(-0.45, 0, -2.45 + wave * 0.18);
  rig.rightElbow.rotation.x = -0.55 + wave * 0.35;
  rig.torso.rotation.z = 0.06;
}

/**
 * Réflexe de protection face au taxibe qui arrive : pas bloqué, genoux fléchis,
 * avant-bras levés devant le visage, regard vers le véhicule (`lookYaw`, repère local).
 */
export function animatePersonBrace(rig: ArticulatedPersonRig, lookYaw: number) {
  if (rig.seated) return;
  rig.body.position.set(0, -0.02, 0);
  rig.torso.rotation.set(-0.05, THREE.MathUtils.clamp(lookYaw, -1.6, 1.6) * 0.3, 0);
  rig.head.rotation.set(-0.08, THREE.MathUtils.clamp(lookYaw * 0.7, -1.1, 1.1), 0);
  rig.leftArm.rotation.set(-1.35, 0, -0.3);
  rig.rightArm.rotation.set(-1.35, 0, 0.3);
  rig.leftElbow.rotation.x = -1.9;
  rig.rightElbow.rotation.x = -1.9;
  rig.leftLeg.rotation.set(-0.22, 0, 0.06);
  rig.rightLeg.rotation.set(0.12, 0, -0.06);
  rig.leftKnee.rotation.x = 0.42;
  rig.rightKnee.rotation.x = 0.28;
}

/** Le receveur penché hors de la porte : main gauche sur la barre, grands gestes du bras droit. */
export function animateReceveur(rig: ArticulatedPersonRig, t: number, calling: boolean) {
  rig.leftArm.rotation.set(-0.2, 0, 2.6);
  rig.leftElbow.rotation.x = -0.4;
  rig.leftLeg.rotation.set(-0.12, 0, 0.12);
  rig.rightLeg.rotation.set(0.05, 0, -0.05);
  rig.leftKnee.rotation.x = 0.25;
  rig.rightKnee.rotation.x = 0.1;
  rig.body.position.set(0, 0, 0);
  if (calling) {
    const w = Math.sin(t * 6.5);
    rig.rightArm.rotation.set(-0.9 + w * 0.6, 0, -1.3 - Math.abs(w) * 0.6);
    rig.rightElbow.rotation.x = -0.3 - Math.max(0, w) * 0.9;
    rig.torso.rotation.set(0.06, w * 0.12, -0.12);
    rig.head.rotation.set(0, 0.35 + w * 0.2, 0);
  } else {
    rig.rightArm.rotation.set(-0.15 + Math.sin(t * 1.3) * 0.08, 0, -0.35);
    rig.rightElbow.rotation.x = -0.5;
    rig.torso.rotation.set(0.02, 0, -0.06);
    rig.head.rotation.set(0, Math.sin(t * 0.6) * 0.4, 0);
  }
}

export function resetPersonPose(rig: ArticulatedPersonRig) {
  rig.body.position.set(0, 0, 0);
  rig.torso.rotation.set(0, 0, 0);
  rig.head.rotation.set(0, 0, 0);
  if (rig.seated) {
    rig.leftLeg.rotation.set(-1.45, 0, 0.06);
    rig.rightLeg.rotation.set(-1.45, 0, -0.06);
    rig.leftKnee.rotation.x = 1.45;
    rig.rightKnee.rotation.x = 1.45;
    rig.leftArm.rotation.set(-0.3, 0, 0.05);
    rig.rightArm.rotation.set(-0.3, 0, -0.05);
    rig.leftElbow.rotation.set(-1.35, 0, 0);
    rig.rightElbow.rotation.set(-1.35, 0, 0);
  } else {
    rig.leftLeg.rotation.set(0, 0, 0.02);
    rig.rightLeg.rotation.set(0, 0, -0.02);
    rig.leftKnee.rotation.set(0.03, 0, 0);
    rig.rightKnee.rotation.set(0.03, 0, 0);
    rig.leftArm.rotation.set(0, 0, 0.08);
    rig.rightArm.rotation.set(0, 0, -0.08);
    // le ragdoll plie aussi les coudes dans le plan du corps (z) : remise à zéro complète
    rig.leftElbow.rotation.set(-0.15, 0, 0);
    rig.rightElbow.rotation.set(-0.15, 0, 0);
    applyArmPose(rig);
  }
}

// --------------------------------------------------------------------------
// Foules d'arrière-plan instanciées (marchés, trottoirs commerçants)
// --------------------------------------------------------------------------

/** Silhouette humaine statique à couleurs de sommets (jambes, buste, tête, bras) — 1 draw call par variante. */
export function crowdGeometry(variant: number): THREE.BufferGeometry {
  return sharedGeo(`crowd:${variant}`, () => {
    const rand = mulberry32(variant * 131 + 7);
    let skin = pick(SKIN_TONES, rand);
    let top = pick(TOP_COLORS, rand);
    let low = rand() < 0.4 ? pick(SKIRT_COLORS, rand) : pick(PANTS_COLORS, rand);
    const female = rand() < 0.5;
    if (!female) {
      const look = MALE_LOOKS[variant % MALE_LOOKS.length];
      skin = look.skin;
      top = look.topHex;
      low = look.bottomHex;
    }
    const pb = new PartBuilder();
    const step = (rand() - 0.5) * 0.5;
    for (const sx of [-1, 1]) {
      pb.add('c', new THREE.CylinderGeometry(0.07, 0.045, 0.86, 7), [sx * 0.09, 0.46, sx * step * 0.15], [sx * step, 0, 0], [1, 1, 1], { color: low });
      pb.add('c', new THREE.BoxGeometry(0.1, 0.07, 0.24), [sx * 0.09, 0.035, 0.05 + sx * step * 0.3], [0, 0, 0], [1, 1, 1], { color: 0x1d1712 });
      pb.add('c', new THREE.CylinderGeometry(0.048, 0.034, 0.56, 7), [sx * 0.22, 1.13, 0], [0, 0, sx * 0.08], [1, 1, 1], { color: top });
      pb.add('c', new THREE.SphereGeometry(0.04, 6, 5), [sx * 0.245, 0.83, 0], [0, 0, 0], [0.7, 1.2, 0.9], { color: skin });
    }
    if (female) pb.add('c', new THREE.CylinderGeometry(0.16, 0.25, 0.55, 12, 1), [0, 0.7, 0], [0, 0, 0], [1, 1, 0.8], { color: low });
    pb.add('c', torsoGeo(female, false).clone(), [0, 0.95, 0], [0, 0, 0], [1, 1, 1], { color: top });
    pb.add('c', new THREE.CylinderGeometry(0.048, 0.056, 0.12, 7), [0, 1.44, 0], [0, 0, 0], [1, 1, 1], { color: skin });
    pb.add('c', new THREE.SphereGeometry(0.1, 12, 10), [0, 1.61, 0], [0, 0, 0], [0.92, 1.1, 1.04], { color: skin });
    pb.add('c', new THREE.SphereGeometry(0.106, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), [0, 1.62, -0.006], [-0.25, 0, 0], [0.95, 1.08, 1.06], { color: pick(HAIR_COLORS, rand) });
    if (rand() < 0.3) pb.add('c', new THREE.CylinderGeometry(0.15, 0.11, 0.15, 10), [0, 1.82, 0], [0, 0, 0], [1, 1, 1], { color: 0xc9a25a });
    return pb.build().get('c')!;
  });
}
