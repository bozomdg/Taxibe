import * as THREE from 'three';

/**
 * Atlas de façades des maisons de Tana, dessiné une fois au canvas :
 *  - couleur 2048² (cases de 256 px = 3 m × 3 m, gouttières de 8 px recopiées en boucle
 *    pour que le mipmapping ne bave pas d'une case à l'autre) ;
 *  - hauteur 2048² (sert uniquement à calculer la normal map : joints de briques creux,
 *    tuiles en recouvrement, ondes de tôle, fenêtres en retrait) ;
 *  - matière 1024² (G = rugosité, B = métal : vitres brillantes, tôle galvanisée).
 * Les enduits et menuiseries sont peints en gris clair neutre : la couleur réelle vient
 * des couleurs de sommets (teinte du mur / des volets propre à chaque maison).
 */

export const ATLAS_SIZE = 2048;
const CELL = 256;
const GUT = 8;
const INNER = CELL - 2 * GUT;
const PPM = INNER / 3;
const DATA_SCALE = 0.5;

export type UVRect = [number, number, number, number];

/** Rangées de façades : 0 brique, 1 enduit, 2 immeuble (67 Ha) */
export const WALL_BRICK = 0;
export const WALL_PLASTER = 1;
export const WALL_BLOCK = 2;

/** Variantes de travée d'une rangée de façade (tile = rangée × 8 + variante) */
export const BAY = {
  PLAIN: 0,
  WIN: 1,
  SMALL: 2,
  FRENCH: 3,
  PLAIN_GR: 4,
  WIN_GR: 5,
  DOOR: 6,
  SHOP: 7
} as const;

export const TILE = {
  ROOF_TILES: 24,
  ROOF_TILES_OLD: 25,
  TIN: 26,
  TIN_RUST: 27,
  TIN_PAINT: 28,
  CONCRETE: 29,
  STONE: 30,
  PLINTH: 31,
  SLATS: 32,
  DOOR_LEAF: 33,
  ROLLER: 34,
  BALUSTER: 35,
  WOOD: 36,
  WOOD_DARK: 37,
  RAIL: 38,
  PAINT: 39,
  SIGNS: 40,
  FORECOURT: 48,
  PLANKS: 49,
  STREET: 50
} as const;

/** Ouvertures des travées, en mètres dans la case (x gauche→droite, y bas→haut) */
export const OPEN = {
  win: [0.95, 0.9, 2.05, 2.45],
  small: [1.2, 1.65, 1.8, 2.3],
  french: [0.95, 0.0, 2.05, 2.45],
  door: [0.95, 0.0, 2.05, 2.3],
  shop: [0.3, 0.0, 2.7, 2.45]
} as const;

export const SIGN_TEXTS = [
  'ÉPICERIE',
  'HOTELY GASY',
  'QUINCAILLERIE',
  'BOUCHERIE',
  'SALON DE COIFFURE',
  'PHARMACIE',
  'BOULANGERIE',
  'MOFO GASY',
  'COUTURE',
  'LIBRAIRIE',
  'MERCERIE',
  'PHOTOCOPIE',
  'RÉPARATION MOTO',
  'VARY SY LASARY',
  'TSENA KELY',
  'KOBA AKOHO'
];
export const SIGN_COUNT = SIGN_TEXTS.length;

/** UV de la partie utile d'une case (v vers le haut, convention flipY de three) */
export function tileUV(id: number): UVRect {
  const col = id % 8;
  const row = Math.floor(id / 8);
  const x0 = col * CELL + GUT;
  const y0 = row * CELL + GUT;
  return [x0 / ATLAS_SIZE, 1 - (y0 + INNER) / ATLAS_SIZE, (x0 + INNER) / ATLAS_SIZE, 1 - y0 / ATLAS_SIZE];
}

/** UV d'une enseigne (4 enseignes de 3 m × 0,75 m par case) */
export function signUV(k: number): UVRect {
  const id = TILE.SIGNS + Math.floor((k % SIGN_COUNT) / 4);
  const slot = k % 4;
  const [u0, v0, u1, v1] = tileUV(id);
  const h = (v1 - v0) / 4;
  const top = v1 - slot * h;
  return [u0, top - h + h * 0.06, u1, top - h * 0.06];
}

// ------------------------------------------------------------------ peinture

type RGB = [number, number, number];

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rgb = (c: RGB, f = 1, a = 1) => {
  const r = Math.max(0, Math.min(255, Math.round(c[0] * f)));
  const g = Math.max(0, Math.min(255, Math.round(c[1] * f)));
  const b = Math.max(0, Math.min(255, Math.round(c[2] * f)));
  return a >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
};
const grey = (v: number, a = 1) => rgb([v, v, v], 1, a);
const mat = (rough: number, metal = 0) => `rgb(0,${Math.round(rough)},${Math.round(metal)})`;

class Painter {
  ox = 0;
  oy = 0;
  constructor(
    readonly c: CanvasRenderingContext2D,
    readonly h: CanvasRenderingContext2D,
    readonly m: CanvasRenderingContext2D,
    public rnd: () => number
  ) {}

  begin(id: number) {
    this.ox = (id % 8) * CELL + GUT;
    this.oy = Math.floor(id / 8) * CELL + GUT;
    for (const [ctx, s] of [
      [this.c, 1],
      [this.h, 1],
      [this.m, DATA_SCALE]
    ] as const) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(this.ox * s, this.oy * s, INNER * s, INNER * s);
      ctx.clip();
    }
  }

  end() {
    this.c.restore();
    this.h.restore();
    this.m.restore();
    gutters(this.c, this.ox, this.oy, INNER, GUT);
    gutters(this.h, this.ox, this.oy, INNER, GUT);
    gutters(this.m, this.ox * DATA_SCALE, this.oy * DATA_SCALE, INNER * DATA_SCALE, GUT * DATA_SCALE);
  }

  X(x: number) {
    return this.ox + x * PPM;
  }
  Y(y: number) {
    return this.oy + (3 - y) * PPM;
  }

  /** Rectangle en mètres (x, y = coin bas-gauche) dans la couleur / hauteur / matière */
  rect(x: number, y: number, w: number, hh: number, col: string | null, ht?: number | null, rough?: number | null, metal = 0) {
    const px = this.X(x);
    const py = this.Y(y + hh);
    const pw = w * PPM;
    const ph = hh * PPM;
    if (col) {
      this.c.fillStyle = col;
      this.c.fillRect(px, py, pw, ph);
    }
    if (ht !== undefined && ht !== null) {
      this.h.fillStyle = grey(ht);
      this.h.fillRect(px, py, pw, ph);
    }
    if (rough !== undefined && rough !== null) {
      this.m.fillStyle = mat(rough, metal);
      this.m.fillRect(px * DATA_SCALE, py * DATA_SCALE, pw * DATA_SCALE, ph * DATA_SCALE);
    }
  }

  /** Idem, recopié de ±3 m quand il déborde (motifs raccordables) */
  rectWrap(x: number, y: number, w: number, hh: number, col: string | null, ht?: number | null, rough?: number | null, metal = 0) {
    for (const dx of [0, -3, 3]) {
      if (dx !== 0 && (x + dx > 3 || x + w + dx < 0)) continue;
      for (const dy of [0, -3, 3]) {
        if (dy !== 0 && (y + dy > 3 || y + hh + dy < 0)) continue;
        this.rect(x + dx, y + dy, w, hh, col, ht, rough, metal);
      }
    }
  }

  /** Tache radiale douce (couleur seule ou hauteur), raccordable */
  blot(x: number, y: number, r: number, col: string, colEdge: string, target: 'c' | 'h' = 'c') {
    const ctx = target === 'c' ? this.c : this.h;
    for (const dx of [0, -3, 3]) {
      if (dx !== 0 && (x + dx - r > 3 || x + dx + r < 0)) continue;
      for (const dy of [0, -3, 3]) {
        if (dy !== 0 && (y + dy - r > 3 || y + dy + r < 0)) continue;
        const cx = this.X(x + dx);
        const cy = this.Y(y + dy);
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * PPM);
        g.addColorStop(0, col);
        g.addColorStop(1, colEdge);
        ctx.fillStyle = g;
        ctx.fillRect(cx - r * PPM, cy - r * PPM, r * 2 * PPM, r * 2 * PPM);
      }
    }
  }

  /** Dégradé vertical (couleur) entre y0 (colBottom) et y1 (colTop) */
  vgrad(x: number, y0: number, w: number, y1: number, colBottom: string, colTop: string) {
    const g = this.c.createLinearGradient(0, this.Y(y0), 0, this.Y(y1));
    g.addColorStop(0, colBottom);
    g.addColorStop(1, colTop);
    this.c.fillStyle = g;
    this.c.fillRect(this.X(x), this.Y(y1), w * PPM, (y1 - y0) * PPM);
  }

  /** Coulure verticale qui s'estompe vers le bas (salissures sous appuis, moisissures) */
  streak(x: number, yTop: number, w: number, len: number, col: RGB, alpha: number) {
    for (const dx of [0, -3, 3]) {
      if (dx !== 0 && (x + dx > 3 || x + w + dx < 0)) continue;
      const g = this.c.createLinearGradient(0, this.Y(yTop), 0, this.Y(yTop - len));
      g.addColorStop(0, rgb(col, 1, alpha));
      g.addColorStop(1, rgb(col, 1, 0));
      this.c.fillStyle = g;
      this.c.fillRect(this.X(x + dx), this.Y(yTop), w * PPM, len * PPM);
    }
  }

  /** Grains fins (couleur + relief) */
  speckle(n: number, x0: number, y0: number, w: number, hh: number, light: number, dark: number, htAmp = 10, size = 1) {
    for (let i = 0; i < n; i++) {
      const x = x0 + this.rnd() * w;
      const y = y0 + this.rnd() * hh;
      const up = this.rnd() < 0.5;
      const a = 0.05 + this.rnd() * 0.12;
      this.c.fillStyle = up ? `rgba(255,255,255,${(a * light).toFixed(3)})` : `rgba(0,0,0,${(a * dark).toFixed(3)})`;
      const s = size * (this.rnd() < 0.15 ? 2 : 1);
      this.c.fillRect(this.X(x), this.Y(y), s, s);
      if (htAmp > 0) {
        this.h.fillStyle = up ? `rgba(255,255,255,${(htAmp / 255).toFixed(3)})` : `rgba(0,0,0,${(htAmp / 255).toFixed(3)})`;
        this.h.fillRect(this.X(x), this.Y(y), s, s);
      }
    }
  }

  /** Fissure fine (couleur sombre + creux) */
  crack(x: number, y: number, len: number) {
    const pts: [number, number][] = [[x, y]];
    let a = -Math.PI / 2 + (this.rnd() - 0.5) * 1.6;
    let cx = x;
    let cy = y;
    for (let s = 0; s < 8; s++) {
      a += (this.rnd() - 0.5) * 0.9;
      cx += Math.cos(a) * (len / 8);
      cy += Math.sin(a) * (len / 8);
      pts.push([cx, cy]);
    }
    for (const [ctx, col] of [
      [this.c, 'rgba(40,34,30,0.45)'],
      [this.h, 'rgba(0,0,0,0.35)']
    ] as const) {
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.beginPath();
      pts.forEach(([px, py], i) => (i ? ctx.lineTo(this.X(px), this.Y(py)) : ctx.moveTo(this.X(px), this.Y(py))));
      ctx.stroke();
    }
  }
}

function gutters(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, g: number) {
  const cv = ctx.canvas;
  ctx.drawImage(cv, x + size - g, y, g, size, x - g, y, g, size);
  ctx.drawImage(cv, x, y, g, size, x + size, y, g, size);
  ctx.drawImage(cv, x - g, y + size - g, size + 2 * g, g, x - g, y - g, size + 2 * g, g);
  ctx.drawImage(cv, x - g, y, size + 2 * g, g, x - g, y + size, size + 2 * g, g);
}

// ------------------------------------------------------------------ murs

const BRICKS: RGB[] = [
  [165, 70, 44],
  [176, 80, 48],
  [154, 63, 39],
  [186, 96, 58],
  [143, 58, 36],
  [193, 108, 68],
  [170, 82, 50]
];

function brickBase(p: Painter) {
  p.rect(0, 0, 3, 3, '#5d4436', 86, 240);
  for (let j = 0; j < 40; j++) {
    const y = j * 0.075;
    const off = (j % 2) * 0.125;
    for (let i = -1; i < 12; i++) {
      const x = i * 0.25 + off;
      let f = 0.86 + p.rnd() * 0.24;
      const burnt = p.rnd() < 0.035;
      if (burnt) f *= 0.55;
      const c = BRICKS[Math.floor(p.rnd() * BRICKS.length)];
      p.rectWrap(x + 0.006, y + 0.008, 0.238, 0.058, rgb(c, f), 136 + p.rnd() * 30, 222 + p.rnd() * 30);
      // arête supérieure éclairée
      p.rectWrap(x + 0.006, y + 0.058, 0.238, 0.008, rgb(c, f * 1.12), null);
      if (p.rnd() < 0.05) p.rectWrap(x + 0.03, y + 0.015, 0.12, 0.035, 'rgba(225,215,195,0.28)', null);
    }
  }
  for (let k = 0; k < 16; k++) {
    p.blot(p.rnd() * 3, p.rnd() * 3, 0.25 + p.rnd() * 0.6, 'rgba(35,22,16,0.16)', 'rgba(35,22,16,0)');
  }
  for (let k = 0; k < 7; k++) p.streak(p.rnd() * 3, 3, 0.08 + p.rnd() * 0.25, 0.6 + p.rnd() * 1.8, [30, 24, 20], 0.16);
}

function plasterBase(p: Painter, grime: number) {
  p.rect(0, 0, 3, 3, '#e6e2da', 140, 236);
  for (let k = 0; k < 26; k++) {
    const dark = p.rnd() < 0.6;
    p.blot(
      p.rnd() * 3,
      p.rnd() * 3,
      0.25 + p.rnd() * 0.9,
      dark ? `rgba(70,62,52,${(0.05 + p.rnd() * 0.07).toFixed(3)})` : 'rgba(255,255,250,0.09)',
      dark ? 'rgba(70,62,52,0)' : 'rgba(255,255,250,0)'
    );
  }
  for (let k = 0; k < 10; k++) {
    p.blot(p.rnd() * 3, p.rnd() * 3, 0.2 + p.rnd() * 0.5, `rgba(255,255,255,${(0.04 + p.rnd() * 0.06).toFixed(3)})`, 'rgba(255,255,255,0)', 'h');
    p.blot(p.rnd() * 3, p.rnd() * 3, 0.2 + p.rnd() * 0.5, `rgba(0,0,0,${(0.04 + p.rnd() * 0.06).toFixed(3)})`, 'rgba(0,0,0,0)', 'h');
  }
  p.speckle(2600, 0, 0, 3, 3, 0.8, 1, 14);
  for (let k = 0; k < 3; k++) p.crack(0.2 + p.rnd() * 2.6, 0.4 + p.rnd() * 2.4, 0.3 + p.rnd() * 0.5);
  // Coulures noires de moisissure typiques des façades de Tana (saison des pluies)
  const n = Math.round(4 + grime * 8);
  for (let k = 0; k < n; k++) {
    p.streak(p.rnd() * 3, 3, 0.05 + p.rnd() * 0.3, 0.4 + p.rnd() * (1 + grime * 1.6), [52, 54, 46], 0.12 + grime * 0.16);
  }
}

function dirtBand(p: Painter) {
  p.vgrad(0, 0, 3, 0.75, 'rgba(118,54,32,0.55)', 'rgba(118,54,32,0)');
  for (let i = 0; i < 520; i++) {
    const y = Math.pow(p.rnd(), 2.2) * 0.65;
    const x = p.rnd() * 3;
    p.c.fillStyle = `rgba(110,50,30,${(0.15 + p.rnd() * 0.35).toFixed(3)})`;
    const s = 1 + Math.floor(p.rnd() * 3);
    p.c.fillRect(p.X(x), p.Y(y), s, s);
  }
}

/** Bandeau de dalle des immeubles en béton (nez de plancher) */
function slabBand(p: Painter) {
  p.rect(0, 0, 3, 0.2, 'rgba(208,203,194,0.9)', 168, 238);
  p.rect(0, 0.2, 3, 0.02, 'rgba(60,55,50,0.35)', 120);
  p.streak(0, 0, 3, 0.25, [40, 40, 36], 0.12);
}

type WallKind = 'brick' | 'plaster' | 'block';

function lintel(p: Painter, kind: WallKind, x0: number, x1: number, y: number) {
  if (kind === 'brick') {
    // Linteau en briques posées de chant (arc surbaissé simplifié)
    for (let x = x0 - 0.1; x < x1 + 0.08; x += 0.085) {
      const c = BRICKS[Math.floor(p.rnd() * BRICKS.length)];
      p.rect(x, y + 0.01, 0.075, 0.2, rgb(c, 0.85 + p.rnd() * 0.2), 160, 225);
    }
    p.rect(x0 - 0.1, y, x1 - x0 + 0.2, 0.012, '#4a382c', 90);
  } else {
    p.rect(x0 - 0.12, y, x1 - x0 + 0.24, 0.15, '#d8d3c9', 168, 232);
    p.rect(x0 - 0.12, y, x1 - x0 + 0.24, 0.015, 'rgba(50,44,38,0.35)', 110);
  }
}

function sill(p: Painter, x0: number, x1: number, y: number) {
  p.rect(x0 - 0.08, y - 0.07, x1 - x0 + 0.16, 0.07, '#d5cfc5', 206, 228);
  p.rect(x0 - 0.08, y - 0.07, x1 - x0 + 0.16, 0.012, 'rgba(40,35,30,0.4)', 150);
  p.vgrad(x0 - 0.08, y - 0.3, x1 - x0 + 0.16, y - 0.07, 'rgba(35,30,26,0)', 'rgba(35,30,26,0.28)');
  for (let k = 0; k < 4; k++) {
    p.streak(x0 + p.rnd() * (x1 - x0), y - 0.07, 0.03 + p.rnd() * 0.06, 0.4 + p.rnd() * 0.9, [38, 34, 30], 0.22);
  }
}

/** Vitrage : reflet du ciel en haut, intérieur sombre en bas */
function glass(p: Painter, x: number, y: number, w: number, hh: number) {
  p.vgrad(x, y, w, y + hh, '#20262d', '#6d7c88');
  p.c.fillStyle = 'rgba(255,255,255,0.07)';
  p.c.beginPath();
  p.c.moveTo(p.X(x + w * 0.15), p.Y(y));
  p.c.lineTo(p.X(x + w * 0.45), p.Y(y));
  p.c.lineTo(p.X(x + w * 0.85), p.Y(y + hh));
  p.c.lineTo(p.X(x + w * 0.55), p.Y(y + hh));
  p.c.fill();
  p.rect(x, y, w, hh, null, 52, 16);
}

function windowOpening(p: Painter, kind: WallKind, o: readonly number[], curtains: boolean, panels: boolean) {
  const [x0, y0, x1, y1] = o;
  const w = x1 - x0;
  lintel(p, kind, x0, x1, y1);
  // Tableau (retrait) sombre
  p.rect(x0, y0, w, y1 - y0, '#2a231e', 38, 230);
  p.rect(x0, y1 - 0.07, w, 0.07, '#1a1512', 30);
  const frame = kind === 'block' ? '#8d9296' : '#5a4434';
  const fw = 0.055;
  p.rect(x0 + 0.03, y0 + 0.03, w - 0.06, y1 - y0 - 0.06, frame, 96, kind === 'block' ? 120 : 205, kind === 'block' ? 90 : 0);
  const gx0 = x0 + 0.03 + fw;
  const gx1 = x1 - 0.03 - fw;
  const gy0 = y0 + 0.03 + fw + (panels ? 0.5 : 0);
  const gy1 = y1 - 0.03 - fw;
  const mid = (gx0 + gx1) / 2;
  const rows = kind === 'block' ? 2 : 3;
  for (const [a, b] of [
    [gx0, mid - 0.025],
    [mid + 0.025, gx1]
  ]) {
    for (let k = 0; k < rows; k++) {
      const ya = gy0 + ((gy1 - gy0) * k) / rows + 0.02;
      const yb = gy0 + ((gy1 - gy0) * (k + 1)) / rows - 0.02;
      glass(p, a + 0.015, ya, b - a - 0.03, yb - ya);
    }
    if (panels) {
      // Soubassement plein des portes-fenêtres
      p.rect(a, y0 + 0.08, b - a, 0.5, frame, 104, 205);
      p.rect(a + 0.05, y0 + 0.14, b - a - 0.1, 0.38, 'rgba(0,0,0,0.18)', 92);
    }
  }
  if (curtains) {
    const cx = p.rnd() < 0.5 ? gx0 : mid + 0.025;
    const cw = mid - 0.025 - gx0;
    const tone = [
      [214, 205, 188],
      [176, 72, 60],
      [92, 112, 150],
      [210, 190, 120]
    ][Math.floor(p.rnd() * 4)] as RGB;
    p.rect(cx, gy0 + 0.02, cw * (0.55 + p.rnd() * 0.4), gy1 - gy0 - 0.05, rgb(tone, 0.55, 0.85), 60, 235);
    for (let k = 0; k < 5; k++) p.rect(cx + k * cw * 0.12, gy0 + 0.02, 0.012, gy1 - gy0 - 0.05, 'rgba(0,0,0,0.18)', null);
  }
  if (!panels) sill(p, x0, x1, y0);
}

function doorOpening(p: Painter, kind: WallKind) {
  const [x0, , x1, y1] = OPEN.door;
  lintel(p, kind, x0, x1, y1 + 0.32);
  p.rect(x0, 0, x1 - x0, y1 + 0.32, '#241d18', 36, 230);
  // Imposte vitrée au-dessus de la porte
  p.rect(x0 + 0.03, y1 + 0.02, x1 - x0 - 0.06, 0.27, '#5a4434', 96, 205);
  glass(p, x0 + 0.07, y1 + 0.05, x1 - x0 - 0.14, 0.21);
  for (let k = 1; k < 5; k++) p.rect(x0 + 0.07 + ((x1 - x0 - 0.14) * k) / 5, y1 + 0.05, 0.02, 0.21, '#5a4434', 96);
  // Seuil en ciment
  p.rect(x0 - 0.12, 0, x1 - x0 + 0.24, 0.12, '#bdb6aa', 200, 240);
}

function shopOpening(p: Painter, kind: WallKind, grille: boolean) {
  const [x0, , x1, y1] = OPEN.shop;
  // Poutre linteau en béton
  p.rect(x0 - 0.15, y1, x1 - x0 + 0.3, 0.22, kind === 'brick' ? '#bdb4a6' : '#d4cfc4', 175, 236);
  p.rect(x0 - 0.15, y1, x1 - x0 + 0.3, 0.02, 'rgba(40,35,30,0.4)', 110);
  // Intérieur sombre + étagères chargées
  p.rect(x0, 0, x1 - x0, y1, '#1d1916', 30, 236);
  const goods: RGB[] = [
    [176, 58, 46],
    [227, 178, 60],
    [59, 110, 165],
    [93, 138, 58],
    [217, 210, 194],
    [140, 90, 60]
  ];
  for (const sy of [1.05, 1.5, 1.95]) {
    p.rect(x0 + 0.05, sy, x1 - x0 - 0.1, 0.03, '#4a3526', 60);
    for (let x = x0 + 0.08; x < x1 - 0.1; ) {
      const w = 0.05 + p.rnd() * 0.12;
      const hh = 0.12 + p.rnd() * 0.24;
      p.rect(x, sy + 0.03, w, hh, rgb(goods[Math.floor(p.rnd() * goods.length)], 0.45 + p.rnd() * 0.25), 70);
      x += w + 0.01 + p.rnd() * 0.04;
    }
  }
  // Comptoir en bois
  p.rect(x0 + 0.05, 0, x1 - x0 - 0.1, 0.95, '#6a4a32', 150, 215);
  for (let x = x0 + 0.05; x < x1 - 0.1; x += 0.16) p.rect(x, 0, 0.012, 0.95, 'rgba(30,20,14,0.5)', 120);
  p.rect(x0 + 0.02, 0.92, x1 - x0 - 0.04, 0.07, '#8a6a4c', 175, 200);
  for (let k = 0; k < 7; k++) {
    const x = x0 + 0.15 + p.rnd() * (x1 - x0 - 0.4);
    p.rect(x, 0.99, 0.1, 0.12 + p.rnd() * 0.1, rgb(goods[Math.floor(p.rnd() * goods.length)], 0.8), 165);
  }
  if (grille) {
    // Grille de protection des épiceries
    for (let x = x0 + 0.06; x < x1 - 0.04; x += 0.11) p.rect(x, 1.0, 0.018, y1 - 1.0, '#2e2c2a', 150, 150, 120);
    p.rect(x0, 1.6, x1 - x0, 0.025, '#2e2c2a', 150, 150, 120);
  }
  p.rect(x0 - 0.12, 0, x1 - x0 + 0.24, 0.06, '#b5aea2', 190, 240);
}

function smallOpening(p: Painter, kind: WallKind) {
  const [x0, y0, x1, y1] = OPEN.small;
  lintel(p, kind, x0, x1, y1);
  p.rect(x0, y0, x1 - x0, y1 - y0, '#5a4434', 90, 205);
  p.vgrad(x0 + 0.05, y0 + 0.05, x1 - x0 - 0.1, y1 - 0.05, '#7f8688', '#a9b0b2');
  p.rect(x0 + 0.05, y0 + 0.05, x1 - x0 - 0.1, y1 - y0 - 0.1, null, 60, 60);
  for (let x = x0 + 0.12; x < x1 - 0.06; x += 0.1) p.rect(x, y0 + 0.03, 0.02, y1 - y0 - 0.06, '#2b2b2b', 140, 160, 100);
  sill(p, x0, x1, y0);
}

function paintWallRow(p: Painter, row: number, kind: WallKind) {
  const base = () => (kind === 'brick' ? brickBase(p) : plasterBase(p, kind === 'block' ? 1 : 0.45));
  for (let v = 0; v < 8; v++) {
    p.begin(row * 8 + v);
    base();
    if (kind === 'block' && v < 4) slabBand(p);
    const ground = v >= 4;
    if (ground) dirtBand(p);
    if (v === BAY.WIN) windowOpening(p, kind, OPEN.win, p.rnd() < 0.7, false);
    else if (v === BAY.WIN_GR) windowOpening(p, kind, OPEN.win, true, false);
    else if (v === BAY.SMALL) smallOpening(p, kind);
    else if (v === BAY.FRENCH) windowOpening(p, kind, OPEN.french, true, true);
    else if (v === BAY.DOOR) doorOpening(p, kind);
    else if (v === BAY.SHOP) shopOpening(p, kind, kind === 'brick');
    p.end();
  }
}

// ------------------------------------------------------------------ toitures & matières

function roofTiles(p: Painter, old: boolean) {
  p.rect(0, 0, 3, 3, '#3a2218', 60, 230);
  const rows = 15;
  const rh = 3 / rows;
  const base: RGB[] = old
    ? [
        [122, 60, 40],
        [104, 52, 36],
        [132, 72, 48],
        [92, 50, 38]
      ]
    : [
        [160, 78, 48],
        [172, 88, 54],
        [146, 70, 44],
        [182, 100, 62],
        [138, 64, 42]
      ];
  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    const n = 16;
    const tw = 3 / n;
    const off = (r % 2) * tw * 0.5;
    for (let i = -1; i < n; i++) {
      const x = i * tw + off;
      const c = base[Math.floor(p.rnd() * base.length)];
      const f = 0.85 + p.rnd() * 0.28;
      p.rectWrap(x + 0.006, y, tw - 0.012, rh, rgb(c, f), null, old ? 238 : 225);
      // Ombre portée de la rangée supérieure + arête basse éclairée
      p.rectWrap(x + 0.006, y + rh * 0.72, tw - 0.012, rh * 0.28, rgb(c, f * 0.62));
      p.rectWrap(x + 0.006, y, tw - 0.012, rh * 0.1, rgb(c, f * 1.15));
      if (old && p.rnd() < 0.05) p.rectWrap(x + 0.006, y, tw - 0.012, rh, '#241712');
    }
    // Relief en marches : chaque rangée est plus épaisse en bas
    const g = p.h.createLinearGradient(0, p.Y(y + rh), 0, p.Y(y));
    g.addColorStop(0, grey(95));
    g.addColorStop(1, grey(185));
    p.h.fillStyle = g;
    p.h.fillRect(p.X(0), p.Y(y + rh), 3 * PPM, rh * PPM);
  }
  const lichen = old ? 26 : 10;
  for (let k = 0; k < lichen; k++) {
    p.blot(p.rnd() * 3, p.rnd() * 3, 0.1 + p.rnd() * 0.35, 'rgba(48,50,36,0.32)', 'rgba(48,50,36,0)');
  }
  for (let k = 0; k < (old ? 14 : 5); k++) {
    p.blot(p.rnd() * 3, p.rnd() * 3, 0.08 + p.rnd() * 0.2, 'rgba(190,182,150,0.22)', 'rgba(190,182,150,0)');
  }
  if (old) {
    // Rapiéçage en tôle
    const x = 0.4 + p.rnd() * 1.6;
    const y = 0.4 + p.rnd() * 1.6;
    p.rect(x, y, 0.9, 0.7, '#8a8f90', 150, 120, 120);
    for (let k = 0; k < 9; k++) p.rect(x + k * 0.1, y, 0.03, 0.7, 'rgba(0,0,0,0.2)', 120);
  }
}

function corrugated(p: Painter, palette: RGB[], rust: number, rough: number, metal: number) {
  const period = 0.1;
  const step = 1 / PPM;
  for (let x = 0; x < 3; x += step) {
    // Relief léger : plus marqué, le soleil rasant en fait des hachures à distance
    const s = Math.sin((x / period) * Math.PI * 2);
    p.c.fillStyle = rgb(palette[0], 0.87 + 0.13 * s);
    p.c.fillRect(p.X(x), p.Y(3), 1.05, INNER);
    p.h.fillStyle = grey(128 + 22 * s);
    p.h.fillRect(p.X(x), p.Y(3), 1.05, INNER);
  }
  p.rect(0, 0, 3, 3, null, null, rough, metal);
  // Recouvrement des plaques (largeur utile 0,9 m) et joint transversal
  for (const sx of [0, 0.9, 1.8, 2.7]) p.rect(sx, 0, 0.025, 3, 'rgba(20,20,20,0.35)', 80);
  p.rect(0, 2.97, 3, 0.03, 'rgba(15,15,15,0.4)', 70);
  // Clous
  for (let y = 0.3; y < 3; y += 0.75) {
    for (let x = 0.05; x < 3; x += 0.3) p.rect(x, y, 0.025, 0.025, 'rgba(230,230,225,0.7)', 200);
  }
  // Rouille / oxydation
  const n = Math.round(10 + rust * 40);
  for (let k = 0; k < n; k++) {
    const c = palette[1 + Math.floor(p.rnd() * (palette.length - 1))];
    const x = p.rnd() * 3;
    const y = p.rnd() * 3;
    p.blot(x, y, 0.08 + p.rnd() * (0.2 + rust * 0.5), rgb(c, 1, 0.35 + rust * 0.4), rgb(c, 1, 0));
    if (p.rnd() < 0.5) p.streak(x - 0.02, y, 0.04 + p.rnd() * 0.08, 0.3 + p.rnd() * 1.2, c, 0.25 + rust * 0.3);
  }
  if (rust > 0.5) {
    for (let k = 0; k < 18; k++) {
      p.m.fillStyle = mat(215, 30);
      const x = p.rnd() * 3;
      const y = p.rnd() * 3;
      p.m.fillRect(p.X(x) * DATA_SCALE, p.Y(y) * DATA_SCALE, 10 + p.rnd() * 30, 10 + p.rnd() * 30);
    }
  }
}

function concrete(p: Painter, tone: number, ht = 140) {
  p.rect(0, 0, 3, 3, grey(tone), ht, 238);
  for (let k = 0; k < 22; k++) {
    p.blot(p.rnd() * 3, p.rnd() * 3, 0.3 + p.rnd() * 0.8, `rgba(40,36,32,${(0.05 + p.rnd() * 0.1).toFixed(3)})`, 'rgba(40,36,32,0)');
  }
  p.speckle(2600, 0, 0, 3, 3, 1, 1, 18);
  for (let k = 0; k < 4; k++) p.crack(p.rnd() * 3, p.rnd() * 3, 0.4 + p.rnd() * 0.6);
}

function stone(p: Painter) {
  p.rect(0, 0, 3, 3, '#4a4540', 70, 240);
  let y = 0;
  const rows = [0.3, 0.26, 0.34, 0.28, 0.32, 0.25, 0.3, 0.27, 0.36, 0.32];
  let r = 0;
  while (y < 3 - 0.01) {
    const hh = Math.min(rows[r % rows.length], 3 - y);
    let x = p.rnd() * 0.3;
    while (x < 3 + 0.2) {
      const w = 0.32 + p.rnd() * 0.32;
      const t = 100 + p.rnd() * 45;
      const c: RGB = [t + 6, t + 2, t - 4];
      p.rectWrap(x + 0.015, y + 0.015, w - 0.03, hh - 0.03, rgb(c), 150 + p.rnd() * 40, 236);
      p.rectWrap(x + 0.015, y + hh - 0.05, w - 0.03, 0.035, rgb(c, 1.12));
      x += w;
    }
    y += hh;
    r++;
  }
  for (let k = 0; k < 14; k++) p.blot(p.rnd() * 3, p.rnd() * 3, 0.15 + p.rnd() * 0.4, 'rgba(40,44,30,0.22)', 'rgba(40,44,30,0)');
  p.speckle(1800, 0, 0, 3, 3, 1, 1, 16);
}

// ------------------------------------------------------------------ menuiseries (teintées)

function slats(p: Painter) {
  // Une case = un vantail de persienne (~0,55 × 1,55 m une fois posé)
  p.rect(0, 0, 3, 3, '#cfcac0', 150, 205);
  const fx = 0.32;
  const fy = 0.12;
  p.rect(fx, fy, 3 - 2 * fx, 3 - 2 * fy, '#2a2622', 70);
  const n = 22;
  const sh = (3 - 2 * fy) / n;
  for (let k = 0; k < n; k++) {
    const y = fy + k * sh;
    p.vgrad(fx, y, 3 - 2 * fx, y + sh * 0.9, '#8f8a82', '#ddd8ce');
    const g = p.h.createLinearGradient(0, p.Y(y + sh), 0, p.Y(y));
    g.addColorStop(0, grey(110));
    g.addColorStop(1, grey(175));
    p.h.fillStyle = g;
    p.h.fillRect(p.X(fx), p.Y(y + sh), (3 - 2 * fx) * PPM, sh * PPM);
  }
  p.rect(0, 1.45, 3, 0.1, '#cfcac0', 150);
  for (let k = 0; k < 30; k++) p.streak(p.rnd() * 3, 3 - p.rnd() * 2, 0.05, 0.3 + p.rnd() * 0.8, [60, 55, 48], 0.12);
  p.speckle(900, 0, 0, 3, 3, 0.6, 1.2, 10);
}

function doorLeaf(p: Painter) {
  // Double porte en bois à panneaux (~1,1 × 2,3 m une fois posée)
  p.rect(0, 0, 3, 3, '#cdc6b8', 150, 200);
  p.rect(1.47, 0, 0.06, 3, '#3a332c', 90);
  for (const x0 of [0.18, 1.62]) {
    for (const [y0, hh] of [
      [0.18, 0.85],
      [1.2, 0.7],
      [2.05, 0.75]
    ]) {
      p.rect(x0, y0, 1.2, hh, '#b9b1a2', 175);
      p.rect(x0, y0 + hh - 0.04, 1.2, 0.04, '#e6e0d4');
      p.rect(x0, y0, 1.2, 0.04, '#857e72');
      p.rect(x0 + 0.1, y0 + 0.08, 1.0, hh - 0.16, '#c4bcad', 150);
    }
  }
  p.rect(1.3, 1.35, 0.1, 0.18, '#2b2723', 210, 120, 160);
  p.rect(1.6, 1.35, 0.1, 0.18, '#2b2723', 210, 120, 160);
  for (let k = 0; k < 18; k++) p.streak(p.rnd() * 3, 0.6, 0.05 + p.rnd() * 0.1, 0.6, [70, 50, 35], 0.18);
  p.vgrad(0, 0, 3, 0.5, 'rgba(110,52,30,0.45)', 'rgba(110,52,30,0)');
  p.speckle(900, 0, 0, 3, 3, 0.6, 1.2, 10);
}

function roller(p: Painter) {
  // Rideau métallique de boutique (bas de la case = lame finale)
  p.rect(0, 0, 3, 3, '#c9c8c4', 140, 120, 140);
  for (let y = 0.12; y < 3; y += 0.075) {
    p.vgrad(0, y, 3, y + 0.075, '#8e8d89', '#e0dfdb');
    p.rect(0, y, 3, 0.012, 'rgba(30,30,30,0.45)', 80);
    const g = p.h.createLinearGradient(0, p.Y(y + 0.075), 0, p.Y(y));
    g.addColorStop(0, grey(100));
    g.addColorStop(1, grey(170));
    p.h.fillStyle = g;
    p.h.fillRect(p.X(0), p.Y(y + 0.075), 3 * PPM, 0.075 * PPM);
  }
  p.rect(0, 0, 3, 0.12, '#5d5c58', 200, 140, 150);
  p.rect(1.35, 0.03, 0.3, 0.05, '#2b2a28', 220);
  for (let k = 0; k < 16; k++) {
    const x = p.rnd() * 3;
    p.streak(x, 0.6 + p.rnd() * 2.4, 0.04 + p.rnd() * 0.15, 0.4 + p.rnd() * 1.5, [120, 62, 32], 0.35);
  }
  for (let k = 0; k < 4; k++) {
    // Tags / affiches
    const x = p.rnd() * 2.3;
    const y = 0.4 + p.rnd() * 1.8;
    p.rect(x, y, 0.4 + p.rnd() * 0.4, 0.25 + p.rnd() * 0.3, rgb([230, 225, 200], 0.9 + p.rnd() * 0.1, 0.55), 150);
  }
}

function baluster(p: Painter) {
  // Garde-corps de varangue : case = 3 m × ~1 m une fois posée
  p.rect(0, 0, 3, 3, '#18140f', 40, 240);
  p.rect(0, 2.6, 3, 0.4, '#d6d0c4', 190, 200);
  p.rect(0, 2.6, 3, 0.05, 'rgba(0,0,0,0.3)', 150);
  p.rect(0, 0, 3, 0.28, '#d6d0c4', 180, 200);
  for (let x = 0.02; x < 3; x += 0.125) {
    p.rect(x, 0.28, 0.05, 2.32, '#cfc9bc', 170, 205);
    p.rect(x + 0.04, 0.28, 0.012, 2.32, 'rgba(0,0,0,0.25)');
  }
  for (const x of [0.0, 1.47, 2.94]) p.rect(x, 0, 0.06, 3, '#ddd7cb', 200);
  for (let k = 0; k < 14; k++) p.streak(p.rnd() * 3, 2.6, 0.05, 0.8, [70, 60, 50], 0.2);
}

function wood(p: Painter, dark: boolean) {
  const base: RGB = dark ? [72, 52, 38] : [160, 122, 84];
  p.rect(0, 0, 3, 3, rgb(base), 140, 215);
  for (let x = 0; x < 3; x += 0.2) {
    const f = 0.88 + p.rnd() * 0.24;
    p.rect(x, 0, 0.2, 3, rgb(base, f), 140 + p.rnd() * 10);
    p.rect(x, 0, 0.012, 3, rgb(base, 0.5), 90);
    for (let k = 0; k < 7; k++) p.rect(x + 0.02 + p.rnd() * 0.16, 0, 0.006, 3, rgb(base, 0.8 + p.rnd() * 0.15));
  }
  p.speckle(1200, 0, 0, 3, 3, 0.8, 1.2, 8);
}

function railing(p: Painter) {
  // Garde-corps en fer forgé (barreaux + volutes), case = 3 m × ~1 m
  p.rect(0, 0, 3, 3, '#141210', 40, 240);
  p.rect(0, 2.7, 3, 0.3, '#cfcfcb', 180, 150, 120);
  p.rect(0, 0, 3, 0.18, '#cfcfcb', 170, 150, 120);
  for (let x = 0.05; x < 3; x += 0.12) p.rect(x, 0.18, 0.03, 2.52, '#cfcfcb', 170, 150, 120);
  p.c.strokeStyle = '#cfcfcb';
  p.c.lineWidth = 2;
  for (let x = 0.3; x < 3; x += 0.6) {
    p.c.beginPath();
    p.c.arc(p.X(x), p.Y(1.5), 0.18 * PPM, 0, Math.PI * 2);
    p.c.stroke();
  }
}

function paint(p: Painter) {
  p.rect(0, 0, 3, 3, '#e4e0d8', 140, 190);
  for (let k = 0; k < 18; k++) {
    p.blot(p.rnd() * 3, p.rnd() * 3, 0.2 + p.rnd() * 0.6, 'rgba(60,55,48,0.1)', 'rgba(60,55,48,0)');
  }
  p.speckle(1500, 0, 0, 3, 3, 0.8, 1, 10);
}

function planks(p: Painter) {
  // Bardage de planches verticales grisées (cabanons de périphérie)
  const base: RGB = [138, 120, 100];
  p.rect(0, 0, 3, 3, rgb(base), 140, 230);
  for (let x = 0; x < 3; x += 0.18 + p.rnd() * 0.08) {
    const f = 0.8 + p.rnd() * 0.3;
    p.rect(x, 0, 0.25, 3, rgb(base, f), 140 + p.rnd() * 20);
    p.rect(x, 0, 0.015, 3, '#2a221c', 70);
    for (let k = 0; k < 5; k++) p.rect(x + 0.03 + p.rnd() * 0.18, 0, 0.006, 3, rgb(base, f * 0.8));
  }
  for (const y of [0.4, 2.5]) for (let x = 0.1; x < 3; x += 0.2) p.rect(x, y, 0.02, 0.02, '#2b2b2b', 180);
  dirtBand(p);
}

function forecourt(p: Painter) {
  // Parvis : ciment usé + poussière de latérite
  p.rect(0, 0, 3, 3, '#a59a8c', 140, 240);
  for (let k = 0; k < 30; k++) {
    p.blot(p.rnd() * 3, p.rnd() * 3, 0.3 + p.rnd() * 1.0, `rgba(150,70,40,${(0.12 + p.rnd() * 0.22).toFixed(3)})`, 'rgba(150,70,40,0)');
  }
  for (let k = 0; k < 14; k++) {
    p.blot(p.rnd() * 3, p.rnd() * 3, 0.2 + p.rnd() * 0.6, 'rgba(40,34,28,0.16)', 'rgba(40,34,28,0)');
  }
  p.speckle(3200, 0, 0, 3, 3, 1, 1.2, 20);
  for (let k = 0; k < 6; k++) p.crack(p.rnd() * 3, p.rnd() * 3, 0.5 + p.rnd() * 0.8);
  // Joints de dalles tous les 1,5 m
  for (const t of [0, 1.5]) {
    p.rectWrap(t, 0, 0.02, 3, 'rgba(40,34,28,0.35)', 90);
    p.rectWrap(0, t, 3, 0.02, 'rgba(40,34,28,0.35)', 90);
  }
}

function streetSurface(p: Painter) {
  // Ruelle : vieux bitume rapiécé et bords en terre
  p.rect(0, 0, 3, 3, '#4c4844', 130, 225);
  for (let k = 0; k < 20; k++) {
    p.blot(p.rnd() * 3, p.rnd() * 3, 0.2 + p.rnd() * 0.7, `rgba(${p.rnd() < 0.5 ? '90,86,80' : '30,28,26'},0.3)`, 'rgba(60,56,50,0)');
  }
  for (let k = 0; k < 8; k++) {
    p.blot(p.rnd() * 3, p.rnd() * 3, 0.2 + p.rnd() * 0.6, 'rgba(140,66,38,0.35)', 'rgba(140,66,38,0)');
  }
  p.speckle(4000, 0, 0, 3, 3, 1.4, 1, 22);
  for (let k = 0; k < 5; k++) p.crack(p.rnd() * 3, p.rnd() * 3, 0.5 + p.rnd() * 0.9);
}

function signs(p: Painter) {
  const bgs: [string, string][] = [
    ['#b91c1c', '#fff4dc'],
    ['#1d4ed8', '#ffffff'],
    ['#15803d', '#fdf6e3'],
    ['#f2ede0', '#b42318'],
    ['#f59e0b', '#1f2937'],
    ['#111827', '#facc15'],
    ['#0f766e', '#f8fafc'],
    ['#7c2d12', '#fde68a']
  ];
  for (let cell = 0; cell < SIGN_COUNT / 4; cell++) {
    p.begin(TILE.SIGNS + cell);
    for (let s = 0; s < 4; s++) {
      const k = cell * 4 + s;
      const yTop = 3 - s * 0.75;
      const [bg, fg] = bgs[k % bgs.length];
      p.rect(0, yTop - 0.75, 3, 0.75, bg, 160, 170);
      p.rect(0.04, yTop - 0.71, 2.92, 0.67, null, 150);
      const c = p.c;
      c.save();
      c.fillStyle = fg;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = 'bold 34px Arial, sans-serif';
      const txt = SIGN_TEXTS[k];
      const tw = c.measureText(txt).width;
      const maxW = INNER - 24;
      const sx = tw > maxW ? maxW / tw : 1;
      c.translate(p.X(1.5), p.Y(yTop - 0.375));
      c.scale(sx, 1.15);
      c.fillText(txt, 0, 1);
      c.restore();
      c.strokeStyle = fg;
      c.lineWidth = 3;
      c.strokeRect(p.X(0.06), p.Y(yTop - 0.06), 2.88 * PPM, 0.63 * PPM);
      // Usure : rouille, coulures, décoloration
      for (let k2 = 0; k2 < 6; k2++) p.streak(p.rnd() * 3, yTop - 0.05, 0.03 + p.rnd() * 0.08, 0.3 + p.rnd() * 0.35, [90, 50, 30], 0.3);
      p.vgrad(0, yTop - 0.75, 3, yTop, 'rgba(255,255,255,0)', 'rgba(255,255,255,0.12)');
    }
    p.end();
  }
}

// ------------------------------------------------------------------ assemblage

export interface HouseAtlas {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  ormMap: THREE.CanvasTexture;
}

let cached: HouseAtlas | null = null;

function heightToNormal(hc: HTMLCanvasElement, k: number): HTMLCanvasElement {
  const w = hc.width;
  const h = hc.height;
  const src = hc.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;
  const H = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) H[i] = src[i * 4];
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d')!;
  const img = octx.createImageData(w, h);
  const d = img.data;
  const s = k / 255;
  for (let y = 0; y < h; y++) {
    const ym = ((y - 1 + h) % h) * w;
    const y0 = y * w;
    const yp = ((y + 1) % h) * w;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1 + w) % w;
      const xp = (x + 1) % w;
      const dx = H[ym + xp] + 2 * H[y0 + xp] + H[yp + xp] - (H[ym + xm] + 2 * H[y0 + xm] + H[yp + xm]);
      const dy = H[yp + xm] + 2 * H[yp + x] + H[yp + xp] - (H[ym + xm] + 2 * H[ym + x] + H[ym + xp]);
      let nx = -dx * s;
      let ny = dy * s;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      nx *= inv;
      ny *= inv;
      const o = (y0 + x) * 4;
      d[o] = (nx * 0.5 + 0.5) * 255;
      d[o + 1] = (ny * 0.5 + 0.5) * 255;
      d[o + 2] = (inv * 0.5 + 0.5) * 255;
      d[o + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

export function getHouseAtlas(): HouseAtlas {
  if (cached) return cached;
  const mk = (s: number) => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = s;
    return cv;
  };
  const cCv = mk(ATLAS_SIZE);
  const hCv = mk(ATLAS_SIZE);
  const mCv = mk(ATLAS_SIZE * DATA_SCALE);
  const c = cCv.getContext('2d')!;
  const h = hCv.getContext('2d', { willReadFrequently: true })!;
  const m = mCv.getContext('2d')!;
  c.fillStyle = '#808080';
  c.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
  h.fillStyle = grey(128);
  h.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
  m.fillStyle = mat(230);
  m.fillRect(0, 0, mCv.width, mCv.height);

  const p = new Painter(c, h, m, mulberry(1987));
  paintWallRow(p, WALL_BRICK, 'brick');
  paintWallRow(p, WALL_PLASTER, 'plaster');
  paintWallRow(p, WALL_BLOCK, 'block');

  const one = (id: number, fn: () => void) => {
    p.begin(id);
    fn();
    p.end();
  };
  one(TILE.ROOF_TILES, () => roofTiles(p, false));
  one(TILE.ROOF_TILES_OLD, () => roofTiles(p, true));
  one(TILE.TIN, () =>
    corrugated(
      p,
      [
        [168, 174, 176],
        [222, 224, 220],
        [150, 92, 58]
      ],
      0.15,
      95,
      150
    )
  );
  one(TILE.TIN_RUST, () =>
    corrugated(
      p,
      [
        [138, 78, 46],
        [104, 56, 34],
        [160, 96, 56],
        [120, 118, 112]
      ],
      0.9,
      200,
      40
    )
  );
  one(TILE.TIN_PAINT, () =>
    corrugated(
      p,
      [
        [222, 218, 210],
        [150, 92, 58],
        [170, 172, 170]
      ],
      0.35,
      150,
      30
    )
  );
  one(TILE.CONCRETE, () => concrete(p, 168));
  one(TILE.STONE, () => stone(p));
  one(TILE.PLINTH, () => {
    concrete(p, 150, 150);
    dirtBand(p);
  });
  one(TILE.SLATS, () => slats(p));
  one(TILE.DOOR_LEAF, () => doorLeaf(p));
  one(TILE.ROLLER, () => roller(p));
  one(TILE.BALUSTER, () => baluster(p));
  one(TILE.WOOD, () => wood(p, false));
  one(TILE.WOOD_DARK, () => wood(p, true));
  one(TILE.RAIL, () => railing(p));
  one(TILE.PAINT, () => paint(p));
  signs(p);
  one(TILE.FORECOURT, () => forecourt(p));
  one(TILE.PLANKS, () => planks(p));
  one(TILE.STREET, () => streetSurface(p));

  const map = new THREE.CanvasTexture(cCv);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  map.name = 'houseAtlas';
  const normalMap = new THREE.CanvasTexture(heightToNormal(hCv, 2.6));
  normalMap.anisotropy = 8;
  normalMap.name = 'houseAtlas.normal';
  const ormMap = new THREE.CanvasTexture(mCv);
  ormMap.name = 'houseAtlas.orm';
  cached = { map, normalMap, ormMap };
  return cached;
}

let material: THREE.MeshStandardMaterial | null = null;

/** Matériau unique de toutes les maisons (un seul appel de dessin par tronçon) */
export function getHouseMaterial(maxAnisotropy = 8): THREE.MeshStandardMaterial {
  const atlas = getHouseAtlas();
  if (atlas.map.anisotropy !== maxAnisotropy) {
    atlas.map.anisotropy = maxAnisotropy;
    atlas.normalMap.anisotropy = maxAnisotropy;
    atlas.map.needsUpdate = true;
    atlas.normalMap.needsUpdate = true;
  }
  if (material) return material;
  material = new THREE.MeshStandardMaterial({
    map: atlas.map,
    normalMap: atlas.normalMap,
    normalScale: new THREE.Vector2(1, 1),
    roughnessMap: atlas.ormMap,
    metalnessMap: atlas.ormMap,
    roughness: 1,
    metalness: 1,
    vertexColors: true
  });
  material.name = 'tanaHouses';
  return material;
}
