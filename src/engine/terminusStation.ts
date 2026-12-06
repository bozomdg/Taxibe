import * as THREE from 'three';
import type { TaxibeLine } from '../data/madagascarData';
import { createAsphaltTexture, createGrassTexture } from './proceduralTextures';
import { createArticulatedPerson } from './malagasyCharacters';
import { buildMalagasyTrafficVehicle } from './malagasyBusModels';
import { createRavinalaTree } from './malagasyWorld';
import { APRON_EDGE, APRON_QA, APRON_QB, PLAZA_R, RING_IN, RING_OUT, RING_WALK, type Terminus } from './terminus';

/**
 * Gares routières des terminus : rond-point (îlot avec stèle, drapeau et ravinala),
 * aire de stationnement le long d'un quai couvert, bâtiment de la gare, parking des
 * taxibe, petits étals, portique d'entrée et barrière de fin de ligne.
 *
 * Tout est construit dans le repère d'arrivée du terminus (cf. terminus.ts) :
 * x local = −p (gauche du taxibe qui arrive), z local = q (sens d'arrivée).
 */

type PQ = [number, number];

/** Demi-largeur de chaussée + bordure (cf. malagasyWorld) */
const CURB_P = 6.67;
/** Bordure extérieure de l'anneau et trottoir circulaire */
const RING_CURB = RING_OUT + 0.2;
const WALK_IN = RING_OUT + 0.4;

interface StationMaterials {
  asphalt: THREE.MeshStandardMaterial;
  paver: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  gravel: THREE.MeshStandardMaterial;
  grass: THREE.MeshStandardMaterial;
  curbA: THREE.MeshStandardMaterial;
  curbB: THREE.MeshStandardMaterial;
  stone: THREE.MeshStandardMaterial;
  white: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  tin: THREE.MeshStandardMaterial;
  plaster: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  paintWhite: THREE.MeshStandardMaterial;
  paintYellow: THREE.MeshStandardMaterial;
  gold: THREE.MeshStandardMaterial;
  bush: THREE.MeshStandardMaterial;
  lampHead: THREE.MeshBasicMaterial;
  stripes: THREE.MeshStandardMaterial;
  line: THREE.MeshStandardMaterial;
}

function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, repeat = 1): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const c = cv.getContext('2d');
  if (c) draw(c);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = 8;
  return tex;
}

/** Générateur pseudo-aléatoire déterministe */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeMaterials(line: TaxibeLine): StationMaterials {
  const asphTex = createAsphaltTexture(line.roadHex, line.id === 'ligne-194').clone();
  asphTex.wrapS = THREE.RepeatWrapping;
  asphTex.wrapT = THREE.RepeatWrapping;
  asphTex.repeat.set(1 / 9, 1 / 9);
  asphTex.needsUpdate = true;

  const R = seeded(77);
  const paverTex = canvasTexture(256, 256, (c) => {
    c.fillStyle = '#b7ad9e';
    c.fillRect(0, 0, 256, 256);
    // Pavés autobloquants posés en chevrons simples, joints sombres
    for (let y = 0; y < 256; y += 32) {
      for (let x = 0; x < 256; x += 64) {
        const off = (y / 32) % 2 === 0 ? 0 : 32;
        const k = 0.88 + R() * 0.2;
        c.fillStyle = `rgb(${Math.round(183 * k)},${Math.round(173 * k)},${Math.round(158 * k)})`;
        c.fillRect(x + off + 1, y + 1, 62, 30);
        if (x + off + 64 > 256) c.fillRect(x + off - 256 + 1, y + 1, 62, 30);
      }
    }
    c.fillStyle = 'rgba(40,32,26,0.10)';
    for (let i = 0; i < 900; i++) c.fillRect(R() * 256, R() * 256, 2 + R() * 3, 2 + R() * 3);
    c.fillStyle = 'rgba(255,255,255,0.06)';
    for (let i = 0; i < 400; i++) c.fillRect(R() * 256, R() * 256, 2, 2);
  });
  paverTex.repeat.set(1 / 4, 1 / 4);
  paverTex.userData.relief = 0.6;

  const concreteTex = canvasTexture(256, 256, (c) => {
    c.fillStyle = '#a9a69f';
    c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 1400; i++) {
      const g = 120 + R() * 70;
      c.fillStyle = `rgba(${g},${g * 0.98},${g * 0.94},0.18)`;
      c.fillRect(R() * 256, R() * 256, 2 + R() * 4, 2 + R() * 4);
    }
    // Taches d'huile et de gazole sous les taxibe
    for (let i = 0; i < 7; i++) {
      const gr = c.createRadialGradient(0, 0, 0, 0, 0, 30 + R() * 30);
      gr.addColorStop(0, 'rgba(30,26,22,0.35)');
      gr.addColorStop(1, 'rgba(30,26,22,0)');
      c.save();
      c.translate(R() * 256, R() * 256);
      c.scale(1, 0.6 + R() * 0.8);
      c.fillStyle = gr;
      c.fillRect(-64, -64, 128, 128);
      c.restore();
    }
    c.strokeStyle = 'rgba(50,46,40,0.55)';
    c.lineWidth = 2;
    c.strokeRect(0, 0, 256, 256);
  });
  concreteTex.repeat.set(1 / 6, 1 / 6);
  concreteTex.userData.relief = 0.5;

  const gravelTex = canvasTexture(256, 256, (c) => {
    c.fillStyle = '#9a5a3a';
    c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) {
      const k = 0.65 + R() * 0.6;
      c.fillStyle = `rgba(${Math.round(160 * k)},${Math.round(100 * k)},${Math.round(70 * k)},0.7)`;
      c.fillRect(R() * 256, R() * 256, 1 + R() * 3, 1 + R() * 3);
    }
    // Traces de pneus
    c.strokeStyle = 'rgba(60,36,24,0.25)';
    c.lineWidth = 9;
    for (const x of [60, 92, 170, 202]) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x + 6, 256);
      c.stroke();
    }
  });
  gravelTex.repeat.set(1 / 6, 1 / 6);
  gravelTex.userData.relief = 0.9;

  const grassTex = createGrassTexture().clone();
  grassTex.wrapS = THREE.RepeatWrapping;
  grassTex.wrapT = THREE.RepeatWrapping;
  grassTex.repeat.set(1 / 4, 1 / 4);
  grassTex.needsUpdate = true;

  const tinTex = canvasTexture(128, 128, (c) => {
    c.fillStyle = '#8a3b26';
    c.fillRect(0, 0, 128, 128);
    for (let x = 0; x < 128; x += 8) {
      c.fillStyle = 'rgba(255,220,190,0.16)';
      c.fillRect(x, 0, 3, 128);
      c.fillStyle = 'rgba(30,10,4,0.22)';
      c.fillRect(x + 5, 0, 2, 128);
    }
    for (let i = 0; i < 60; i++) {
      c.fillStyle = `rgba(${90 + R() * 60},${40 + R() * 30},20,0.35)`;
      c.fillRect(R() * 128, R() * 128, 3 + R() * 10, 2 + R() * 6);
    }
  });
  tinTex.repeat.set(1 / 3, 1 / 3);
  tinTex.userData.relief = 0.8;

  const stripeTex = canvasTexture(128, 16, (c) => {
    for (let i = 0; i < 8; i++) {
      c.fillStyle = i % 2 === 0 ? '#d7261e' : '#f4f2ea';
      c.fillRect(i * 16, 0, 16, 16);
    }
  });
  stripeTex.repeat.set(1, 1);

  const polyOff = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 };
  return {
    asphalt: new THREE.MeshStandardMaterial({ map: asphTex, roughness: 0.86, metalness: 0.04, ...polyOff }),
    paver: new THREE.MeshStandardMaterial({ map: paverTex, roughness: 0.92 }),
    concrete: new THREE.MeshStandardMaterial({ map: concreteTex, roughness: 0.9, ...polyOff }),
    gravel: new THREE.MeshStandardMaterial({ map: gravelTex, roughness: 0.97 }),
    grass: new THREE.MeshStandardMaterial({ map: grassTex, roughness: 0.95 }),
    curbA: new THREE.MeshStandardMaterial({ color: 0x8d877d, roughness: 0.88 }),
    curbB: new THREE.MeshStandardMaterial({ color: 0xa39d92, roughness: 0.88 }),
    stone: new THREE.MeshStandardMaterial({ color: 0x8f8579, roughness: 0.9 }),
    white: new THREE.MeshStandardMaterial({ color: 0xf1ede4, roughness: 0.6 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x3f4650, roughness: 0.5, metalness: 0.6 }),
    tin: new THREE.MeshStandardMaterial({ map: tinTex, roughness: 0.7, metalness: 0.3, side: THREE.DoubleSide }),
    plaster: new THREE.MeshStandardMaterial({ color: 0xe2c49a, roughness: 0.9 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x6b4a32, roughness: 0.85 }),
    paintWhite: new THREE.MeshStandardMaterial({ color: 0xe8e6df, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
    paintYellow: new THREE.MeshStandardMaterial({ color: 0xe0a91c, roughness: 0.65, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xd4a23a, roughness: 0.3, metalness: 0.85 }),
    bush: new THREE.MeshStandardMaterial({ color: 0xc0267a, roughness: 0.8 }),
    lampHead: new THREE.MeshBasicMaterial({ color: 0xfff3d0 }),
    stripes: new THREE.MeshStandardMaterial({ map: stripeTex, roughness: 0.6 }),
    line: new THREE.MeshStandardMaterial({ color: new THREE.Color(line.bannerHex), roughness: 0.6 })
  };
}

/** Nom court d'un arrêt pour les enseignes (sans parenthèses) */
/** Nom court de la gare : sans parenthèses ni « Gare (Routière) » / « Terminus » (le panneau dit déjà GARA) */
export function shortName(name: string): string {
  const s = name
    .replace(/\s*\(.*?\)\s*/g, ' ')
    .replace(/(^|\s)(gare\s+routi[eè]re|gare|gara|terminus)(?=\s|$)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s || name.trim();
}

/** Texte centré, réduit jusqu'à tenir dans la largeur */
function fitText(c: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, size: number, weight = 'bold') {
  let s = size;
  c.font = `${weight} ${s}px sans-serif`;
  while (c.measureText(text).width > maxW && s > 10) {
    s -= 2;
    c.font = `${weight} ${s}px sans-serif`;
  }
  c.fillText(text, x, y);
}

function flagTexture(): THREE.CanvasTexture {
  // Drapeau malgache : bande blanche au mât, rouge au-dessus du vert
  return canvasTexture(192, 128, (c) => {
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, 64, 128);
    c.fillStyle = '#fc3d32';
    c.fillRect(64, 0, 128, 64);
    c.fillStyle = '#007e3a';
    c.fillRect(64, 64, 128, 64);
  });
}

function facadeTexture(line: TaxibeLine, name: string): THREE.CanvasTexture {
  const R = seeded(line.number.length * 131 + name.length);
  return canvasTexture(1024, 272, (c) => {
    // Enduit ocre, soubassement sombre
    c.fillStyle = '#d9a86c';
    c.fillRect(0, 0, 1024, 272);
    for (let i = 0; i < 1600; i++) {
      c.fillStyle = `rgba(${R() < 0.5 ? '120,70,30' : '255,240,210'},0.07)`;
      c.fillRect(R() * 1024, R() * 272, 2 + R() * 6, 2 + R() * 6);
    }
    c.fillStyle = '#7a4a2c';
    c.fillRect(0, 252, 1024, 20);
    // Bandeau d'enseigne aux couleurs de la ligne
    c.fillStyle = line.bannerHex;
    c.fillRect(24, 112, 976, 40);
    c.fillStyle = '#fff7e0';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    fitText(c, `GARA ZOTRA ${line.number}  •  ${name.toUpperCase()}`, 512, 133, 940, 30);
    // Étage : fenêtres à volets
    for (let i = 0; i < 9; i++) {
      const x = 40 + i * 110;
      c.fillStyle = '#2b2622';
      c.fillRect(x, 22, 46, 66);
      c.fillStyle = i % 3 === 1 ? '#2f6b45' : '#2c5f8d';
      c.fillRect(x - 18, 22, 16, 66);
      c.fillRect(x + 48, 22, 16, 66);
      c.fillStyle = 'rgba(255,255,255,0.18)';
      c.fillRect(x + 4, 26, 18, 28);
    }
    // Rez-de-chaussée : arcades, guichets et boutiques
    const shops = ['TAPAKILA', 'HOTELY', 'FIVAROTANA', 'FIANDRASANA', 'TAPAKILA', 'MOFO GASY'];
    for (let i = 0; i < 6; i++) {
      const x = 22 + i * 166;
      c.fillStyle = '#3a2a20';
      c.beginPath();
      c.moveTo(x, 252);
      c.lineTo(x, 196);
      c.quadraticCurveTo(x + 61, 156, x + 122, 196);
      c.lineTo(x + 122, 252);
      c.closePath();
      c.fill();
      c.fillStyle = 'rgba(255,214,140,0.28)';
      c.fillRect(x + 10, 206, 102, 40);
      c.fillStyle = '#f4efe2';
      c.fillRect(x + 6, 160, 110, 22);
      c.fillStyle = '#2a2a2a';
      fitText(c, shops[i], x + 61, 172, 104, 17);
    }
  });
}

function signTexture(line: TaxibeLine, name: string, back: boolean): THREE.CanvasTexture {
  return canvasTexture(1024, 168, (c) => {
    c.fillStyle = line.bannerHex;
    c.fillRect(0, 0, 1024, 168);
    c.strokeStyle = '#fff7e0';
    c.lineWidth = 8;
    c.strokeRect(10, 10, 1004, 148);
    c.fillStyle = '#fff7e0';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    if (back) {
      fitText(c, 'MANDEHANA SOA AMAN-TSARA', 512, 64, 960, 58);
      fitText(c, `ZOTRA ${line.number}`, 512, 122, 900, 36, '600');
    } else {
      fitText(c, `GARA ${name.toUpperCase()}`, 512, 62, 960, 60);
      fitText(c, `ZOTRA ${line.number}  •  TONGASOA`, 512, 122, 900, 36, '600');
    }
  });
}

function endBoardTexture(line: TaxibeLine): THREE.CanvasTexture {
  return canvasTexture(512, 96, (c) => {
    c.fillStyle = '#f4f2ea';
    c.fillRect(0, 0, 512, 96);
    c.strokeStyle = '#d7261e';
    c.lineWidth = 10;
    c.strokeRect(5, 5, 502, 86);
    c.fillStyle = '#b91c1c';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    fitText(c, `FIAFARAN'NY ZOTRA ${line.number}`, 256, 50, 470, 44);
  });
}

function noEntryTexture(): THREE.CanvasTexture {
  return canvasTexture(128, 128, (c) => {
    c.fillStyle = '#d7261e';
    c.beginPath();
    c.arc(64, 64, 62, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#ffffff';
    c.fillRect(20, 54, 88, 20);
  });
}

/** Points d'un arc (repère p, q) : angle θ depuis +p vers +q */
function arcPts(r: number, a0: number, a1: number, n: number): PQ[] {
  const out: PQ[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return out;
}

function buildStation(t: Terminus, line: TaxibeLine, M: StationMaterials, shadows: boolean): THREE.Group {
  const g = new THREE.Group();
  g.name = `gara-${t.kind}`;
  g.position.set(t.cx, t.y, t.cz);
  g.rotation.y = t.arriveDir === 1 ? 0 : Math.PI;
  const stopName = shortName((t.kind === 'end' ? line.stops[line.stops.length - 1] : line.stops[0])?.name ?? '');
  const R = seeded((t.kind === 'end' ? 911 : 313) + line.id.length * 7);

  /** Pose un objet en (p, q), face avant (+z local de l'objet) vers la direction (dp, dq) */
  const put = <T extends THREE.Object3D>(o: T, p: number, q: number, y = 0, dp = 0, dq = 1): T => {
    o.position.set(-p, y, q);
    o.rotation.y = Math.atan2(-dp, dq);
    g.add(o);
    return o;
  };

  /** Surface plane (polygone p, q avec trous) à la hauteur y, UV en mètres */
  const flat = (outer: PQ[], holes: PQ[][], mat: THREE.Material, y: number) => {
    const toV = (pt: PQ) => new THREE.Vector2(-pt[0], -pt[1]);
    const shape = new THREE.Shape(outer.map(toV));
    for (const h of holes) shape.holes.push(new THREE.Path(h.map(toV)));
    const geo = new THREE.ShapeGeometry(shape, 1);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    mesh.receiveShadow = true;
    g.add(mesh);
    return mesh;
  };
  const rect = (p0: number, p1: number, q0: number, q1: number): PQ[] => [
    [p0, q0],
    [p1, q0],
    [p1, q1],
    [p0, q1]
  ];

  // ------------------------------------------------------------------ Sols
  // Place pavée autour du rond-point + côté gare ; parking en latérite côté opposé
  // (deux demi-disques : la bande de chaussée |p| < 6.2 reste au ruban de route / à l'anneau)
  {
    const a = Math.acos(6.2 / PLAZA_R);
    flat(arcPts(PLAZA_R, -a, a, 36), [], M.paver, 0.03);
    flat(arcPts(PLAZA_R, Math.PI - a, Math.PI + a, 36), [], M.paver, 0.03);
  }
  flat(rect(6.2, 40, -50, -14), [], M.paver, 0.03);
  flat(rect(-40, -6.2, -50, -14), [], M.gravel, 0.02);
  // Chaussée de l'anneau
  flat(arcPts(RING_OUT + 0.3, 0, Math.PI * 2, 96), [arcPts(RING_IN - 0.1, 0, Math.PI * 2, 48)], M.asphalt, 0.047);
  // Aire de la gare (béton)
  flat(rect(6.2, APRON_EDGE, APRON_QA, APRON_QB), [], M.concrete, 0.045);
  // Trottoir circulaire (deux arcs entre les deux branches de route)
  for (const side of [1, -1]) {
    const ao = Math.acos(CURB_P / RING_WALK);
    const ai = Math.acos(CURB_P / WALK_IN);
    const base = side > 0 ? 0 : Math.PI;
    const outer = arcPts(RING_WALK, base - ao, base + ao, 40);
    const inner = arcPts(WALK_IN, base + ai, base - ai, 40);
    flat([...outer, ...inner], [], M.paver, 0.17);
  }

  // ------------------------------------------------------------------ Bordures
  const curbBoxes: { p: number; q: number; yaw: number; len: number; w: number; h: number }[] = [];
  const curbArc = (r: number, a0: number, a1: number, w: number, h: number) => {
    const n = Math.max(1, Math.ceil((r * Math.abs(a1 - a0)) / 1.25));
    for (let i = 0; i < n; i++) {
      const a = a0 + ((a1 - a0) * (i + 0.5)) / n;
      // Tangente (−sin a, cos a) → cap local atan2(sin a, cos a) = a
      curbBoxes.push({ p: r * Math.cos(a), q: r * Math.sin(a), yaw: a, len: (r * Math.abs(a1 - a0)) / n + 0.04, w, h });
    }
  };
  const curbLine = (p0: number, q0: number, p1: number, q1: number, w: number, h: number) => {
    const L = Math.hypot(p1 - p0, q1 - q0);
    const n = Math.max(1, Math.ceil(L / 2));
    const yaw = Math.atan2(-(p1 - p0), q1 - q0);
    for (let i = 0; i < n; i++) {
      const f = (i + 0.5) / n;
      curbBoxes.push({ p: p0 + (p1 - p0) * f, q: q0 + (q1 - q0) * f, yaw, len: L / n + 0.03, w, h });
    }
  };
  // Îlot central
  curbArc(RING_IN, 0, Math.PI * 2, 0.5, 0.32);
  // Bord extérieur de l'anneau, ouvert sur la voie d'accès et sur la route barrée
  for (const side of [1, -1]) {
    const a = Math.acos(CURB_P / RING_CURB);
    const base = side > 0 ? 0 : Math.PI;
    curbArc(RING_CURB, base - a, base + a, 0.7, 0.31);
  }
  // Raccords droits entre l'anneau et les bordures de la route
  const qJoin = Math.sqrt(RING_CURB * RING_CURB - CURB_P * CURB_P);
  curbLine(-CURB_P, -qJoin, -CURB_P, -24.5, 1.05, 0.31);
  curbLine(CURB_P, -qJoin, CURB_P, APRON_QB, 1.05, 0.31);
  curbLine(-CURB_P, qJoin, -CURB_P, 24.5, 1.05, 0.31);
  curbLine(CURB_P, qJoin, CURB_P, 24.5, 1.05, 0.31);
  // Aire de la gare : bordures d'extrémité
  curbLine(CURB_P + 0.5, APRON_QA - 0.2, APRON_EDGE, APRON_QA - 0.2, 0.42, 0.31);
  curbLine(CURB_P + 0.5, APRON_QB + 0.2, APRON_EDGE, APRON_QB + 0.2, 0.42, 0.31);
  {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const ims = [M.curbA, M.curbB].map((m) => new THREE.InstancedMesh(geo, m, curbBoxes.length));
    const cnt = [0, 0];
    const d = new THREE.Object3D();
    curbBoxes.forEach((b, i) => {
      d.position.set(-b.p, b.h * 0.5 - 0.02, b.q);
      d.rotation.set(0, b.yaw, 0);
      d.scale.set(b.w, b.h, b.len);
      d.updateMatrix();
      const k = i % 2;
      ims[k].setMatrixAt(cnt[k]++, d.matrix);
    });
    ims.forEach((im, k) => {
      im.count = cnt[k];
      im.receiveShadow = true;
      im.instanceMatrix.needsUpdate = true;
      g.add(im);
    });
  }

  // ------------------------------------------------------------------ Marquages
  {
    const geo = new THREE.PlaneGeometry(1, 1);
    const marks: { p: number; q: number; w: number; l: number; yaw: number; mat: THREE.Material }[] = [];
    // « Cédez le passage » à l'entrée de l'anneau (voie d'arrivée)
    for (let p = 0.6; p < 6; p += 1.1) marks.push({ p, q: -RING_OUT - 0.6, w: 0.55, l: 0.3, yaw: 0, mat: M.paintWhite });
    // Quai : bande de sécurité jaune et séparation de voie de l'aire
    marks.push({ p: APRON_EDGE - 0.35, q: (APRON_QA + APRON_QB) / 2, w: 0.18, l: APRON_QB - APRON_QA - 1, yaw: 0, mat: M.paintYellow });
    marks.push({ p: 16.1, q: (APRON_QA + APRON_QB) / 2, w: 0.14, l: APRON_QB - APRON_QA - 3, yaw: 0, mat: M.paintWhite });
    for (const q of [APRON_QA + 1.5, -30.5, APRON_QB - 1.5]) marks.push({ p: 19.1, q, w: 6, l: 0.14, yaw: 0, mat: M.paintWhite });
    for (const m of marks) {
      const mesh = new THREE.Mesh(geo, m.mat);
      mesh.rotation.set(-Math.PI / 2, 0, m.yaw);
      mesh.scale.set(m.w, m.l, 1);
      mesh.position.set(-m.p, 0.056, m.q);
      mesh.receiveShadow = true;
      g.add(mesh);
    }
  }

  // ------------------------------------------------------------------ Îlot central
  {
    const lawn = new THREE.Mesh(new THREE.CircleGeometry(RING_IN - 0.15, 40), M.grass);
    lawn.rotation.x = -Math.PI / 2;
    lawn.position.y = 0.27;
    lawn.receiveShadow = true;
    g.add(lawn);
    // Stèle sur socle de pierre, couronnée d'or
    const plinth = put(new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.1, 2.8), M.stone), 0, 0, 0.8);
    const shaft = put(new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.62, 6.2, 4), M.white), 0, 0, 4.45);
    shaft.rotation.y = Math.PI / 4;
    const crown = put(new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), M.gold), 0, 0, 7.9);
    for (const m of [plinth, shaft, crown]) m.castShadow = shadows;
    // Mât et drapeau malgache
    const mast = put(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 10, 8), M.white), 3.1, 2.2, 5.0);
    mast.castShadow = shadows;
    const flagMat = new THREE.MeshStandardMaterial({ map: flagTexture(), roughness: 0.8, side: THREE.DoubleSide });
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 1.8, 8, 1), flagMat);
    // Léger drapé
    const fp = flag.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < fp.count; i++) fp.setZ(i, Math.sin((fp.getX(i) + 1.35) * 2.2) * 0.12);
    flag.geometry.computeVertexNormals();
    // Bande blanche côté mât
    flag.position.set(-3.1 + 1.38, 8.9, 2.2);
    flag.castShadow = shadows;
    g.add(flag);
    // Ravinala et bougainvillées
    for (const [p, q, s] of [[-3.2, -2.4, 0.85], [-2.6, 3.0, 0.75], [3.4, -2.6, 0.7]] as const) {
      const tree = put(createRavinalaTree(), p, q, 0.25);
      tree.scale.setScalar(s);
      tree.rotation.y = R() * Math.PI;
      tree.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.castShadow = shadows;
      });
    }
    const bushGeo = new THREE.IcosahedronGeometry(0.75, 0);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + 0.3;
      const r = RING_IN - 1.0 - R() * 0.6;
      const b = put(new THREE.Mesh(bushGeo, i % 3 === 0 ? M.grass : M.bush), r * Math.cos(a), r * Math.sin(a), 0.55);
      b.scale.set(1 + R() * 0.5, 0.7 + R() * 0.3, 1 + R() * 0.5);
    }
  }

  // ------------------------------------------------------------------ Quai couvert et gare
  {
    const qa = APRON_QA;
    const qb = APRON_QB;
    const len = qb - qa;
    const qm = (qa + qb) / 2;
    // Quai surélevé
    const platform = put(new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.26, len), M.concrete), APRON_EDGE + 2.1, qm, 0.13);
    platform.receiveShadow = true;
    // Auvent sur poteaux
    const postGeo = new THREE.CylinderGeometry(0.1, 0.12, 4.3, 8);
    for (let q = qa + 1.2; q <= qb - 1.0; q += (len - 2.2) / 4) {
      put(new THREE.Mesh(postGeo, M.metal), APRON_EDGE + 3.6, q, 2.4).castShadow = shadows;
    }
    // Débord de 1,1 m au-dessus de l'aire : la caméra 3e personne d'un taxibe à quai reste dehors
    const canopy = put(new THREE.Mesh(new THREE.BoxGeometry(6.0, 0.1, len + 0.6), M.tin), APRON_EDGE + 1.9, qm, 4.55);
    canopy.rotation.z = 0.06;
    canopy.castShadow = shadows;
    canopy.receiveShadow = true;
    const fascia = put(new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.45, len + 0.6), M.line), APRON_EDGE - 1.05, qm, 4.42);
    fascia.castShadow = shadows;
    // Bancs
    for (const q of [qa + 5, qm, qb - 5]) {
      put(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 2.2), M.wood), APRON_EDGE + 3.0, q, 0.72);
      put(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 2.2), M.wood), APRON_EDGE + 3.25, q, 1.0);
    }
    // Bâtiment de la gare (façade vers l'aire)
    const facade = new THREE.MeshStandardMaterial({ map: facadeTexture(line, stopName), roughness: 0.88 });
    const bw = 10;
    const bl = len + 1;
    const building = put(
      new THREE.Mesh(new THREE.BoxGeometry(bw, 7, bl), [facade, M.plaster, M.plaster, M.plaster, M.plaster, M.plaster]),
      APRON_EDGE + 4.6 + bw / 2,
      qm,
      3.5
    );
    building.castShadow = shadows;
    building.receiveShadow = true;
    // Toit à deux pans en tôle
    const roofShape = new THREE.Shape([
      new THREE.Vector2(-bw / 2 - 0.7, 0),
      new THREE.Vector2(bw / 2 + 0.7, 0),
      new THREE.Vector2(0, 2.3)
    ]);
    const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: bl + 1.2, bevelEnabled: false });
    roofGeo.translate(0, 0, -(bl + 1.2) / 2);
    const roof = put(new THREE.Mesh(roofGeo, M.tin), APRON_EDGE + 4.6 + bw / 2, qm, 7.0);
    roof.castShadow = shadows;
    // Voyageurs qui attendent sur le quai
    for (let i = 0; i < 6; i++) {
      const rig = createArticulatedPerson(700 + i * 13 + (t.kind === 'end' ? 0 : 5), false);
      put(rig.group, APRON_EDGE + 1.0 + R() * 2.2, qa + 3 + R() * (len - 6), 0.26, -1, (R() - 0.5) * 0.8);
      rig.group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.castShadow = shadows;
      });
    }
  }

  // ------------------------------------------------------------------ Parking des taxibe (en face)
  {
    for (let i = 0; i < 4; i++) {
      const bus = buildMalagasyTrafficVehicle('brousse', 40 + i * 3 + (t.kind === 'end' ? 0 : 17));
      put(bus, -17.5 - (i % 2) * 0.6, -39 + i * 5.2, 0.05, 1, 0.05 * (i - 1.5));
      bus.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.castShadow = shadows;
      });
    }
    // Hotely (gargote) au fond du parking
    const hut = put(new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.7, 3.2), M.plaster), -33, -24, 1.35);
    hut.castShadow = shadows;
    const hutRoof = put(new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.1, 4.6), M.tin), -33, -24, 2.85);
    hutRoof.rotation.x = -0.08;
    hutRoof.castShadow = shadows;
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(3.2, 0.7),
      new THREE.MeshBasicMaterial({
        map: canvasTexture(256, 56, (c) => {
          c.fillStyle = '#1f6f45';
          c.fillRect(0, 0, 256, 56);
          c.fillStyle = '#fff7e0';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          fitText(c, 'HOTELY • KAFE • MOFO GASY', 128, 30, 240, 26);
        })
      })
    );
    put(sign, -30.85, -24, 2.35, 1, 0);
    for (let i = 0; i < 4; i++) {
      const rig = createArticulatedPerson(760 + i * 7 + (t.kind === 'end' ? 0 : 3), false);
      put(rig.group, -27.5 - R() * 3, -27 + R() * 6, 0.02, R() - 0.5, R() - 0.5);
    }
  }

  // ------------------------------------------------------------------ Étals autour de la place
  {
    const pal = [0xe05a2b, 0xf4a236, 0x2563eb, 0x16a34a, 0xdc2626, 0xfacc15];
    const umbGeo = new THREE.ConeGeometry(1.7, 0.6, 8, 1, true);
    const tableGeo = new THREE.BoxGeometry(2.2, 0.9, 1.2);
    const fruitGeo = new THREE.IcosahedronGeometry(0.16, 0);
    const fruitMats = [0xf59e0b, 0x84cc16, 0xef4444].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 }));
    [8, 30, 150, 172, 196].forEach((deg, i) => {
      const a = (deg * Math.PI) / 180;
      const r = 23.6;
      const p = r * Math.cos(a);
      const q = r * Math.sin(a);
      // Face vers le centre de la place
      const table = put(new THREE.Mesh(tableGeo, M.wood), p, q, 0.48, -Math.cos(a), -Math.sin(a));
      table.castShadow = shadows;
      const umbMat = new THREE.MeshStandardMaterial({ color: pal[(i * 2 + (t.kind === 'end' ? 0 : 1)) % pal.length], roughness: 0.7, side: THREE.DoubleSide });
      put(new THREE.Mesh(umbGeo, umbMat), p, q, 2.5).castShadow = shadows;
      put(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.4, 6), M.metal), p, q, 1.25);
      for (let k = 0; k < 7; k++) {
        const fr = new THREE.Mesh(fruitGeo, fruitMats[(k + i) % 3]);
        const lp = (k % 4) * 0.45 - 0.7;
        const lq = Math.floor(k / 4) * 0.4 - 0.2;
        // Posés sur la table (repère de l'étal)
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        put(fr, p - sa * lp + ca * lq * 0.5, q + ca * lp + sa * lq * 0.5, 1.0);
      }
      const vendor = createArticulatedPerson(820 + i * 5 + (t.kind === 'end' ? 0 : 2), false);
      put(vendor.group, (r + 1.3) * Math.cos(a), (r + 1.3) * Math.sin(a), 0.03, -Math.cos(a), -Math.sin(a));
    });
  }

  // ------------------------------------------------------------------ Lampadaires
  {
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.13, 6.4, 6);
    const headGeo = new THREE.BoxGeometry(1.0, 0.16, 0.34);
    for (const deg of [-35, 35, 145, 215, 0, 180]) {
      const a = (deg * Math.PI) / 180;
      const r = deg === 0 || deg === 180 ? RING_WALK - 1.2 : RING_WALK - 1.0;
      const p = r * Math.cos(a);
      const q = r * Math.sin(a);
      put(new THREE.Mesh(poleGeo, M.metal), p, q, 3.37).castShadow = shadows;
      const head = put(new THREE.Mesh(headGeo, M.lampHead), p - 0.45 * Math.cos(a), q - 0.45 * Math.sin(a), 6.5, -Math.cos(a), -Math.sin(a));
      head.rotation.y += Math.PI / 2;
    }
  }

  // ------------------------------------------------------------------ Portique d'entrée
  // Panneau entre 6,25 et 8,65 m : la caméra 3e personne (~5 m) passe dessous sans le traverser
  {
    const qg = -57;
    for (const p of [-11.4, 11.4]) put(new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 9.4, 10), M.metal), p, qg, 4.7).castShadow = shadows;
    put(new THREE.Mesh(new THREE.BoxGeometry(23.4, 0.45, 0.45), M.metal), 0, qg, 9.15).castShadow = shadows;
    const front = new THREE.MeshStandardMaterial({ map: signTexture(line, stopName, false), roughness: 0.6 });
    const back = new THREE.MeshStandardMaterial({ map: signTexture(line, stopName, true), roughness: 0.6 });
    const panel = put(
      new THREE.Mesh(new THREE.BoxGeometry(15, 2.4, 0.22), [M.line, M.line, M.line, M.line, back, front]),
      0,
      qg,
      7.45
    );
    panel.castShadow = shadows;
  }

  // ------------------------------------------------------------------ Barrière de fin de ligne
  {
    const qb = RING_WALK + 1.2;
    for (const p of [-7.0, 7.0]) put(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 1.2, 8), M.white), p, qb, 0.6);
    const beam = put(new THREE.Mesh(new THREE.BoxGeometry(14.4, 0.22, 0.22), M.stripes), 0, qb, 1.05);
    beam.castShadow = shadows;
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(3.6, 0.68, 0.06),
      [M.white, M.white, M.white, M.white, M.white, new THREE.MeshStandardMaterial({ map: endBoardTexture(line), roughness: 0.6 })]
    );
    put(board, 0, qb - 0.15, 1.55);
    const noEntry = new THREE.Mesh(
      new THREE.CircleGeometry(0.5, 24),
      new THREE.MeshStandardMaterial({ map: noEntryTexture(), roughness: 0.6, side: THREE.DoubleSide })
    );
    put(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.6, 6), M.metal), 7.9, qb, 1.3);
    put(noEntry, 7.9, qb - 0.06, 2.45, 0, -1);
    // Plots de béton derrière la barrière
    for (const p of [-4.5, -1.5, 1.5, 4.5]) put(new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.7, 0.9), M.stone), p, qb + 2.2, 0.35);
  }

  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !(m as unknown as THREE.InstancedMesh).isInstancedMesh) m.receiveShadow = true;
  });
  return g;
}

/** Construit les deux gares routières (départ et arrivée) d'une ligne */
export function buildTerminusStations(
  scene: THREE.Scene,
  line: TaxibeLine,
  termini: readonly Terminus[],
  opts: { shadows: boolean }
): THREE.Group {
  const root = new THREE.Group();
  root.name = 'terminusStations';
  const M = makeMaterials(line);
  for (const t of termini) root.add(buildStation(t, line, M, opts.shadows));
  scene.add(root);
  return root;
}
