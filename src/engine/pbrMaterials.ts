import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * pbrMaterials — Cache global des textures PBR procédurales (map + bumpMap + roughnessMap)
 * et des matériaux partagés d'Antananarivo. Une seule instance par texture / matériau :
 * aucune création dans la boucle requestAnimationFrame.
 */

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

type Ctx = CanvasRenderingContext2D;
type Painter = (c: Ctx, h: Ctx, r: Ctx, rand: () => number, w: number, hh: number) => void;

const setCache = new Map<string, PbrTextureSet>();
const matCache = new Map<string, THREE.Material>();
const texCache = new Map<string, THREE.Texture>();

/** Matériaux qui s'allument en Golden Hour (fenêtres, lampadaires, phares). */
const litMaterials: { mat: THREE.MeshStandardMaterial; intensity: number }[] = [];

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function canvas(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return [cv, cv.getContext('2d')!];
}

function toTexture(cv: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  // sols vus en rasant (à pied, au volant) : à 4, ils devenaient flous puis granuleux à quelques mètres
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

function makeSet(key: string, w: number, h: number, painter: Painter): PbrTextureSet {
  const cached = setCache.get(key);
  if (cached) return cached;
  const [cc, c] = canvas(w, h);
  const [hc, hctx] = canvas(w, h);
  const [rc, r] = canvas(w, h);
  painter(c, hctx, r, mulberry32(hashString(key)), w, h);
  const set = { map: toTexture(cc, true), bumpMap: toTexture(hc, false), roughnessMap: toTexture(rc, false) };
  setCache.set(key, set);
  return set;
}

const gray = (v: number, a = 1) => `rgba(${v | 0},${v | 0},${v | 0},${a})`;

function jitterHex(hex: string, rand: () => number, amount: number): string {
  const col = new THREE.Color(hex);
  const k = 1 + (rand() - 0.5) * amount;
  col.r = Math.min(1, col.r * k * (1 + (rand() - 0.5) * amount * 0.3));
  col.g = Math.min(1, col.g * k);
  col.b = Math.min(1, col.b * k * (1 + (rand() - 0.5) * amount * 0.3));
  return `#${col.getHexString()}`;
}

/** Grain fin multi-échelle (granulat, crépi, grain de pierre). */
function grain(ctx: Ctx, rand: () => number, w: number, h: number, count: number, light: string, dark: string, size = 2) {
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = rand() < 0.5 ? light : dark;
    const s = size * (0.5 + rand());
    ctx.fillRect(rand() * w, rand() * h, s, s);
  }
}

/** Taches douces (patine, salissures, humidité) — dessinées en tuile (wrap). */
function blotches(ctx: Ctx, rand: () => number, w: number, h: number, count: number, rMin: number, rMax: number, rgba: () => string) {
  for (let i = 0; i < count; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const rad = rMin + rand() * (rMax - rMin);
    const col = rgba();
    for (const [ox, oy] of [[0, 0], [w, 0], [-w, 0], [0, h], [0, -h]]) {
      const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
      g.addColorStop(0, col);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
    }
  }
}

/** Coulures verticales de pluie tropicale. */
function rainStreaks(ctx: Ctx, rand: () => number, w: number, h: number, count: number, alpha: number) {
  for (let i = 0; i < count; i++) {
    const x = rand() * w;
    const len = h * (0.25 + rand() * 0.75);
    const y0 = rand() * h;
    const wid = 2 + rand() * 7;
    const g = ctx.createLinearGradient(0, y0, 0, y0 + len);
    g.addColorStop(0, `rgba(45,32,22,${alpha})`);
    g.addColorStop(1, 'rgba(45,32,22,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y0, wid, len);
    if (y0 + len > h) ctx.fillRect(x, y0 - h, wid, len);
  }
}

// ---------------------------------------------------------------------------
// 1. BRIQUE ROUGE MALGACHE (tuile 1.6 m × 1.6 m)
// ---------------------------------------------------------------------------
export function brickSet(): PbrTextureSet {
  return makeSet('brick', 512, 512, (c, h, r, rand, W, H) => {
    const mortar = '#b9a58e';
    c.fillStyle = mortar;
    c.fillRect(0, 0, W, H);
    h.fillStyle = gray(70);
    h.fillRect(0, 0, W, H);
    r.fillStyle = gray(242);
    r.fillRect(0, 0, W, H);
    grain(c, rand, W, H, 2500, 'rgba(255,245,225,0.25)', 'rgba(60,45,30,0.25)');
    grain(h, rand, W, H, 2500, gray(95), gray(45));

    const palette = ['#a8452b', '#9b3c24', '#b5512f', '#8e3520', '#c0633a', '#7f2f1d', '#a34a2e'];
    const rows = 22;
    const rowH = H / rows;
    for (let row = 0; row < rows; row++) {
      let x = row % 2 === 0 ? 0 : -35;
      while (x < W) {
        const bw = 62 + rand() * 18;
        const j = () => (rand() - 0.5) * 1.6;
        const bx = x + 1.8 + j();
        const by = row * rowH + 1.6 + j();
        const bWid = bw - 3.4 + j();
        const bHei = rowH - 3.2 + j();
        const col = jitterHex(palette[Math.floor(rand() * palette.length)], rand, 0.22);
        for (const ox of [0, W]) {
          if (bx + ox > W) continue;
          c.fillStyle = col;
          c.fillRect(bx + ox, by, bWid, bHei);
          // brûlures de four et grain de la terre cuite
          const g = c.createLinearGradient(bx + ox, by, bx + ox + bWid, by + bHei);
          g.addColorStop(0, 'rgba(255,190,140,0.10)');
          g.addColorStop(1, 'rgba(40,10,5,0.18)');
          c.fillStyle = g;
          c.fillRect(bx + ox, by, bWid, bHei);
          h.fillStyle = gray(180 + rand() * 50);
          h.fillRect(bx + ox, by, bWid, bHei);
          r.fillStyle = gray(200 + rand() * 25);
          r.fillRect(bx + ox, by, bWid, bHei);
          // éclats d'arêtes
          for (let k = 0; k < 4; k++) {
            const ex = bx + ox + rand() * bWid;
            const ey = rand() < 0.5 ? by : by + bHei - 2;
            c.fillStyle = 'rgba(70,40,25,0.55)';
            c.fillRect(ex, ey, 2 + rand() * 4, 2);
            h.fillStyle = gray(80);
            h.fillRect(ex, ey, 2 + rand() * 4, 2);
          }
        }
        x += bw;
      }
    }
    grain(c, rand, W, H, 9000, 'rgba(255,220,180,0.10)', 'rgba(30,10,5,0.14)', 1.5);
    // patine : salissures, efflorescences blanchâtres, coulures
    blotches(c, rand, W, H, 18, 30, 110, () => `rgba(40,25,15,${0.08 + rand() * 0.12})`);
    blotches(c, rand, W, H, 8, 20, 60, () => `rgba(235,225,205,${0.06 + rand() * 0.08})`);
    rainStreaks(c, rand, W, H, 10, 0.14);
  });
}

// ---------------------------------------------------------------------------
// 2. CRÉPI COLONIAL OCRE / CRÈME USÉ PAR LA PLUIE (tuile 2.5 m)
// ---------------------------------------------------------------------------
export function stuccoSet(baseHex: string): PbrTextureSet {
  return makeSet(`stucco:${baseHex}`, 512, 512, (c, h, r, rand, W, H) => {
    c.fillStyle = baseHex;
    c.fillRect(0, 0, W, H);
    h.fillStyle = gray(150);
    h.fillRect(0, 0, W, H);
    r.fillStyle = gray(232);
    r.fillRect(0, 0, W, H);
    blotches(c, rand, W, H, 30, 40, 150, () =>
      rand() < 0.5 ? `rgba(255,248,230,${0.08 + rand() * 0.1})` : `rgba(110,80,50,${0.06 + rand() * 0.1})`
    );
    grain(c, rand, W, H, 16000, 'rgba(255,255,245,0.16)', 'rgba(70,50,30,0.16)', 1.6);
    grain(h, rand, W, H, 16000, gray(190), gray(110), 1.6);
    // peu de coulures : répétées tuile après tuile, 34 par tuile faisaient des rayures régulières
    rainStreaks(c, rand, W, H, 10, 0.15);
    rainStreaks(r, rand, W, H, 8, 0.1);
    // écaillures révélant la brique sous l'enduit : 0 à 2 par tuile, sinon le motif « à pois » se répète sur toute la ville
    const flakes = Math.floor(rand() * 3);
    for (let i = 0; i < flakes; i++) {
      const cx = rand() * W;
      const cy = rand() * H;
      const pts: [number, number][] = [];
      const n = 9;
      const rad = 8 + rand() * 16;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const rr = rad * (0.55 + rand() * 0.6);
        pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.7]);
      }
      const path = () => {
        c.beginPath();
        pts.forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
        c.closePath();
      };
      path();
      c.globalAlpha = 0.7;
      c.fillStyle = jitterHex('#9a5a42', rand, 0.2);
      c.fill();
      c.globalAlpha = 1;
      c.strokeStyle = 'rgba(250,240,220,0.3)';
      c.lineWidth = 1.5;
      c.stroke();
      h.beginPath();
      pts.forEach(([x, y], k) => (k ? h.lineTo(x, y) : h.moveTo(x, y)));
      h.closePath();
      h.fillStyle = gray(70);
      h.fill();
    }
  });
}

// ---------------------------------------------------------------------------
// 3. TUILES EN TERRE CUITE PATINÉES (tuile 1 m, v = sens de la pente)
// ---------------------------------------------------------------------------
export function roofTileSet(): PbrTextureSet {
  return makeSet('roofTile', 512, 512, (c, h, r, rand, W, H) => {
    const cols = 6;
    const rows = 4;
    const cw = W / cols;
    const rh = H / rows;
    const palette = ['#9a3f24', '#8a3a22', '#a8502e', '#7a3420', '#b25a34', '#6e3a2a', '#94462c'];
    c.fillStyle = '#3a1a10';
    c.fillRect(0, 0, W, H);
    h.fillStyle = gray(20);
    h.fillRect(0, 0, W, H);
    r.fillStyle = gray(220);
    r.fillRect(0, 0, W, H);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const x = col * cw + (row % 2) * cw * 0.5;
        const y = row * rh;
        const base = jitterHex(palette[Math.floor(rand() * palette.length)], rand, 0.25);
        for (const ox of [0, -W]) {
          const gx = c.createLinearGradient(x + ox, 0, x + ox + cw, 0);
          gx.addColorStop(0, 'rgba(20,8,4,0.55)');
          gx.addColorStop(0.5, 'rgba(255,200,160,0.18)');
          gx.addColorStop(1, 'rgba(20,8,4,0.55)');
          c.fillStyle = base;
          c.fillRect(x + ox + 1, y + 2, cw - 2, rh - 2);
          c.fillStyle = gx;
          c.fillRect(x + ox + 1, y + 2, cw - 2, rh - 2);
          // courbure de la tuile canal (hauteur)
          const hg = h.createLinearGradient(x + ox, 0, x + ox + cw, 0);
          hg.addColorStop(0, gray(60));
          hg.addColorStop(0.5, gray(235));
          hg.addColorStop(1, gray(60));
          h.fillStyle = hg;
          h.fillRect(x + ox + 1, y + 2, cw - 2, rh - 2);
          // ombre de recouvrement en bas de tuile
          c.fillStyle = 'rgba(15,5,2,0.45)';
          c.fillRect(x + ox + 1, y + rh - 10, cw - 2, 10);
          r.fillStyle = gray(195 + rand() * 40);
          r.fillRect(x + ox + 1, y + 2, cw - 2, rh - 2);
        }
      }
    }
    // lichens, mousses et salissures noires
    blotches(c, rand, W, H, 26, 6, 26, () =>
      rand() < 0.4 ? `rgba(70,80,40,${0.25 + rand() * 0.2})` : `rgba(25,20,15,${0.2 + rand() * 0.25})`
    );
    grain(c, rand, W, H, 7000, 'rgba(255,210,170,0.12)', 'rgba(20,8,4,0.18)', 1.5);
  });
}

// ---------------------------------------------------------------------------
// 4. BOIS SCULPTÉ SOMBRE (varangues, volets) — tuile 1 m, fil vertical
// ---------------------------------------------------------------------------
export function woodSet(): PbrTextureSet {
  return makeSet('wood', 256, 512, (c, h, r, rand, W, H) => {
    c.fillStyle = '#4a2e1c';
    c.fillRect(0, 0, W, H);
    h.fillStyle = gray(140);
    h.fillRect(0, 0, W, H);
    r.fillStyle = gray(185);
    r.fillRect(0, 0, W, H);
    const planks = 4;
    const pw = W / planks;
    for (let p = 0; p < planks; p++) {
      c.fillStyle = jitterHex('#4f311e', rand, 0.3);
      c.fillRect(p * pw + 1, 0, pw - 2, H);
      for (let g = 0; g < 18; g++) {
        const gx = p * pw + rand() * pw;
        c.strokeStyle = `rgba(${rand() < 0.5 ? '25,14,8' : '120,80,50'},${0.25 + rand() * 0.3})`;
        c.lineWidth = 0.8 + rand() * 1.4;
        h.strokeStyle = gray(rand() < 0.5 ? 100 : 175);
        h.lineWidth = c.lineWidth;
        c.beginPath();
        h.beginPath();
        const ph = rand() * 6;
        for (let y = 0; y <= H; y += 16) {
          const xx = gx + Math.sin(y * 0.02 + ph) * 3;
          if (y === 0) {
            c.moveTo(xx, y);
            h.moveTo(xx, y);
          } else {
            c.lineTo(xx, y);
            h.lineTo(xx, y);
          }
        }
        c.stroke();
        h.stroke();
      }
      // joint entre planches
      c.fillStyle = 'rgba(10,5,2,0.8)';
      c.fillRect(p * pw, 0, 1.5, H);
      h.fillStyle = gray(30);
      h.fillRect(p * pw, 0, 2, H);
      // nœuds
      if (rand() < 0.7) {
        const kx = p * pw + pw * (0.3 + rand() * 0.4);
        const ky = rand() * H;
        const g = c.createRadialGradient(kx, ky, 0, kx, ky, 7);
        g.addColorStop(0, 'rgba(20,10,5,0.9)');
        g.addColorStop(1, 'rgba(20,10,5,0)');
        c.fillStyle = g;
        c.fillRect(kx - 8, ky - 8, 16, 16);
      }
    }
    // patine : bois grisé par le soleil, peinture écaillée
    blotches(c, rand, W, H, 10, 15, 50, () => `rgba(150,130,110,${0.06 + rand() * 0.08})`);
  });
}

// ---------------------------------------------------------------------------
// 5a. PIERRE DE TAILLE GRISE (soubassements, murs de soutènement) — tuile 2 m
// ---------------------------------------------------------------------------
export function stoneSet(): PbrTextureSet {
  return makeSet('stone', 512, 512, (c, h, r, rand, W, H) => {
    c.fillStyle = '#a39a8c';
    c.fillRect(0, 0, W, H);
    h.fillStyle = gray(60);
    h.fillRect(0, 0, W, H);
    r.fillStyle = gray(245);
    r.fillRect(0, 0, W, H);
    const rows = 5;
    const rh = H / rows;
    for (let row = 0; row < rows; row++) {
      let x = -rand() * 60;
      while (x < W) {
        const bw = 120 + rand() * 110;
        const col = jitterHex(['#8a857c', '#7d776d', '#958f84', '#6f6a62'][Math.floor(rand() * 4)], rand, 0.18);
        for (const ox of [0, W]) {
          c.fillStyle = col;
          c.fillRect(x + ox + 3, row * rh + 3, bw - 6, rh - 6);
          h.fillStyle = gray(170 + rand() * 60);
          h.fillRect(x + ox + 3, row * rh + 3, bw - 6, rh - 6);
          r.fillStyle = gray(215 + rand() * 25);
          r.fillRect(x + ox + 3, row * rh + 3, bw - 6, rh - 6);
        }
        x += bw;
      }
    }
    grain(c, rand, W, H, 14000, 'rgba(240,235,225,0.22)', 'rgba(30,28,25,0.25)', 1.6);
    grain(h, rand, W, H, 14000, gray(210), gray(120), 1.6);
    blotches(c, rand, W, H, 16, 30, 120, () => `rgba(60,70,40,${0.06 + rand() * 0.08})`);
    rainStreaks(c, rand, W, H, 18, 0.18);
  });
}

// ---------------------------------------------------------------------------
// 5b. PAVÉS DE GRANIT (trottoirs) — tuile 1.2 m, latérite rouge dans les joints
// ---------------------------------------------------------------------------
export function graniteSet(): PbrTextureSet {
  return makeSet('granite', 512, 512, (c, h, r, rand, W, H) => {
    c.fillStyle = '#8d5a40';
    c.fillRect(0, 0, W, H);
    h.fillStyle = gray(40);
    h.fillRect(0, 0, W, H);
    r.fillStyle = gray(250);
    r.fillRect(0, 0, W, H);
    const n = 4;
    const s = W / n;
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) {
        const off = (row % 2) * s * 0.5;
        const x = col * s + off;
        const y = row * s;
        const col0 = jitterHex(['#9a958d', '#8a857d', '#a8a196', '#7e7a74'][Math.floor(rand() * 4)], rand, 0.15);
        for (const ox of [0, -W]) {
          c.fillStyle = col0;
          c.beginPath();
          c.roundRect(x + ox + 4, y + 4, s - 8, s - 8, 10);
          c.fill();
          const hg = h.createRadialGradient(x + ox + s / 2, y + s / 2, 4, x + ox + s / 2, y + s / 2, s * 0.6);
          hg.addColorStop(0, gray(230));
          hg.addColorStop(1, gray(130));
          h.fillStyle = hg;
          h.beginPath();
          h.roundRect(x + ox + 4, y + 4, s - 8, s - 8, 10);
          h.fill();
          r.fillStyle = gray(190 + rand() * 40);
          r.fillRect(x + ox + 6, y + 6, s - 12, s - 12);
        }
      }
    }
    grain(c, rand, W, H, 20000, 'rgba(250,250,245,0.3)', 'rgba(15,15,15,0.35)', 1.4);
    blotches(c, rand, W, H, 14, 30, 90, () => `rgba(160,70,40,${0.08 + rand() * 0.1})`);
  });
}

// ---------------------------------------------------------------------------
// 5c. CHAUSSÉE : ASPHALTE USÉ ou PAVÉS (Haute-Ville) — largeur entière de la route
// ---------------------------------------------------------------------------
/** `edges` : poussière rouge et lignes de rive sur les bords (sans : motif raccordable dans tous les sens, ruelles). */
export function roadSet(baseHex: string, cobble: boolean, edges = true): PbrTextureSet {
  return makeSet(`road:${baseHex}:${cobble}${edges ? '' : ':nu'}`, 1024, 512, (c, h, r, rand, W, H) => {
    c.fillStyle = cobble ? '#57524c' : baseHex;
    c.fillRect(0, 0, W, H);
    h.fillStyle = gray(130);
    h.fillRect(0, 0, W, H);
    r.fillStyle = gray(cobble ? 215 : 225);
    r.fillRect(0, 0, W, H);

    if (cobble) {
      const cols = 46;
      const rows = 26;
      const cw = W / cols;
      const rh = H / rows;
      for (let row = 0; row < rows; row++) {
        for (let col = -1; col <= cols; col++) {
          const x = col * cw + (row % 2) * cw * 0.5;
          const y = row * rh;
          c.fillStyle = jitterHex('#6f6a64', rand, 0.3);
          c.beginPath();
          c.roundRect(x + 1.5, y + 1.5, cw - 3, rh - 3, 3);
          c.fill();
          h.fillStyle = gray(170 + rand() * 70);
          h.beginPath();
          h.roundRect(x + 1.5, y + 1.5, cw - 3, rh - 3, 3);
          h.fill();
          r.fillStyle = gray(150 + rand() * 60); // pavés polis par les pneus
          r.fillRect(x + 2, y + 2, cw - 4, rh - 4);
        }
      }
      grain(c, rand, W, H, 26000, 'rgba(230,225,215,0.18)', 'rgba(15,12,10,0.25)', 1.2);
    } else {
      grain(c, rand, W, H, 60000, 'rgba(210,205,195,0.22)', 'rgba(10,10,12,0.3)', 1.6);
      grain(h, rand, W, H, 60000, gray(190), gray(80), 1.6);
      // rustines de bitume plus sombres (raccords)
      for (let i = 0; i < 9; i++) {
        const px = W * (0.12 + rand() * 0.76);
        const py = rand() * H;
        const pw = 60 + rand() * 160;
        const ph = 40 + rand() * 90;
        c.save();
        c.translate(px, py);
        c.rotate((rand() - 0.5) * 0.3);
        c.fillStyle = `rgba(22,22,26,${0.35 + rand() * 0.25})`;
        c.fillRect(-pw / 2, -ph / 2, pw, ph);
        c.strokeStyle = 'rgba(8,8,10,0.7)';
        c.lineWidth = 3;
        c.strokeRect(-pw / 2, -ph / 2, pw, ph);
        c.restore();
        r.save();
        r.translate(px, py);
        r.fillStyle = gray(175);
        r.fillRect(-pw / 2, -ph / 2, pw, ph);
        r.restore();
      }
      // joints de goudron brillants (raccords)
      for (let i = 0; i < 7; i++) {
        let x = W * (0.1 + rand() * 0.8);
        let y = rand() * H;
        c.strokeStyle = 'rgba(5,5,6,0.85)';
        c.lineWidth = 2.5 + rand() * 2;
        r.strokeStyle = gray(70);
        r.lineWidth = c.lineWidth + 1;
        c.beginPath();
        r.beginPath();
        c.moveTo(x, y);
        r.moveTo(x, y);
        for (let k = 0; k < 12; k++) {
          x += (rand() - 0.5) * 40;
          y += 10 + rand() * 25;
          c.lineTo(x, y);
          r.lineTo(x, y);
        }
        c.stroke();
        r.stroke();
      }
      // faïençage (fissures en peau de crocodile)
      for (let i = 0; i < 70; i++) {
        let x = rand() * W;
        let y = rand() * H;
        c.strokeStyle = 'rgba(8,8,8,0.55)';
        h.strokeStyle = gray(30);
        c.lineWidth = h.lineWidth = 1 + rand();
        c.beginPath();
        h.beginPath();
        c.moveTo(x, y);
        h.moveTo(x, y);
        for (let k = 0; k < 4; k++) {
          x += (rand() - 0.5) * 26;
          y += (rand() - 0.5) * 26;
          c.lineTo(x, y);
          h.lineTo(x, y);
        }
        c.stroke();
        h.stroke();
      }
      // traces de roues polies (rugosité plus faible)
      for (const cx of [0.27, 0.42, 0.58, 0.73]) {
        const g = r.createLinearGradient(W * cx - 40, 0, W * cx + 40, 0);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(0.5, 'rgba(0,0,0,0.22)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        r.fillStyle = g;
        r.fillRect(W * cx - 40, 0, 80, H);
        const gc = c.createLinearGradient(W * cx - 40, 0, W * cx + 40, 0);
        gc.addColorStop(0, 'rgba(0,0,0,0)');
        gc.addColorStop(0.5, 'rgba(15,15,18,0.2)');
        gc.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = gc;
        c.fillRect(W * cx - 40, 0, 80, H);
      }
    }
    // poussière de latérite rouge sur les bas-côtés
    for (const [x0, x1, flip] of (edges ? [[0, 0.13, false], [0.87, 1, true]] : []) as [number, number, boolean][]) {
      const g = c.createLinearGradient(W * x0, 0, W * x1, 0);
      g.addColorStop(flip ? 1 : 0, 'rgba(168,64,34,0.75)');
      g.addColorStop(flip ? 0 : 1, 'rgba(168,64,34,0)');
      c.fillStyle = g;
      c.fillRect(W * x0, 0, W * (x1 - x0), H);
      const rg = r.createLinearGradient(W * x0, 0, W * x1, 0);
      rg.addColorStop(flip ? 1 : 0, gray(255, 0.8));
      rg.addColorStop(flip ? 0 : 1, gray(255, 0));
      r.fillStyle = rg;
      r.fillRect(W * x0, 0, W * (x1 - x0), H);
    }
    blotches(c, rand, W, H, 22, 20, 70, () => `rgba(160,62,32,${0.08 + rand() * 0.12})`);
    // lignes de rive blanches effacées
    for (const ex of edges ? [0.045, 0.947] : []) {
      for (let y = 0; y < H; y += 3) {
        c.fillStyle = `rgba(240,236,225,${0.25 + rand() * 0.35})`;
        c.fillRect(W * ex + (rand() - 0.5) * 2, y, 7, 3);
      }
    }
  });
}

// ---------------------------------------------------------------------------
// 6. PEINTURE AUTOMOBILE PATINÉE (teinte via material.color)
// ---------------------------------------------------------------------------
export function carPaintSet(): PbrTextureSet {
  return makeSet('carPaint', 256, 256, (c, h, r, rand, W, H) => {
    c.fillStyle = '#f4f4f2';
    c.fillRect(0, 0, W, H);
    h.fillStyle = gray(128);
    h.fillRect(0, 0, W, H);
    r.fillStyle = gray(80);
    r.fillRect(0, 0, W, H);
    // peau d'orange & poussière
    grain(h, rand, W, H, 9000, gray(138), gray(118), 1.2);
    blotches(c, rand, W, H, 16, 10, 50, () => `rgba(150,95,60,${0.05 + rand() * 0.08})`);
    blotches(r, rand, W, H, 16, 10, 50, () => gray(200, 0.35));
    // micro-rayures
    for (let i = 0; i < 60; i++) {
      const x = rand() * W;
      const y = rand() * H;
      const a = rand() * Math.PI;
      const l = 4 + rand() * 22;
      c.strokeStyle = 'rgba(255,255,255,0.18)';
      r.strokeStyle = gray(170, 0.6);
      c.lineWidth = r.lineWidth = 0.6;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      c.stroke();
      r.beginPath();
      r.moveTo(x, y);
      r.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      r.stroke();
    }
    // éclats de rouille légers
    blotches(c, rand, W, H, 5, 2, 6, () => `rgba(120,50,20,${0.3 + rand() * 0.3})`);
  });
}

/** Rideau métallique ondulé des boutiques. */
function shutterMetalSet(): PbrTextureSet {
  return makeSet('shutter', 256, 256, (c, h, r, rand, W, H) => {
    for (let y = 0; y < H; y += 8) {
      const g = c.createLinearGradient(0, y, 0, y + 8);
      g.addColorStop(0, '#9aa0a6');
      g.addColorStop(0.5, '#cfd3d6');
      g.addColorStop(1, '#6b7075');
      c.fillStyle = g;
      c.fillRect(0, y, W, 8);
      const hg = h.createLinearGradient(0, y, 0, y + 8);
      hg.addColorStop(0, gray(60));
      hg.addColorStop(0.5, gray(220));
      hg.addColorStop(1, gray(60));
      h.fillStyle = hg;
      h.fillRect(0, y, W, 8);
    }
    r.fillStyle = gray(120);
    r.fillRect(0, 0, W, H);
    blotches(c, rand, W, H, 14, 10, 40, () => `rgba(120,55,25,${0.15 + rand() * 0.2})`);
    blotches(r, rand, W, H, 14, 10, 40, () => gray(230, 0.5));
    rainStreaks(c, rand, W, H, 12, 0.25);
  });
}

// ---------------------------------------------------------------------------
// MATÉRIAUX PARTAGÉS
// ---------------------------------------------------------------------------
function cached<T extends THREE.Material>(key: string, make: () => T): T {
  const m = matCache.get(key);
  if (m) return m as T;
  const created = make();
  matCache.set(key, created);
  return created;
}

function pbr(set: PbrTextureSet, opts: THREE.MeshStandardMaterialParameters & { bump?: number }): THREE.MeshStandardMaterial {
  const { bump = 1, ...rest } = opts;
  return new THREE.MeshStandardMaterial({
    map: set.map,
    bumpMap: set.bumpMap,
    bumpScale: bump,
    roughnessMap: set.roughnessMap,
    roughness: 1,
    ...rest
  });
}

export const matBrick = () => cached('brick', () => pbr(brickSet(), { bump: 1.6 }));
export const matStucco = (hex: string) => cached(`stucco:${hex}`, () => pbr(stuccoSet(hex), { bump: 0.9 }));
export const matRoofTile = () => cached('roofTile', () => pbr(roofTileSet(), { bump: 2.2 }));
export const matWood = () => cached('wood', () => pbr(woodSet(), { bump: 1.2 }));
export const matStone = () => cached('stone', () => pbr(stoneSet(), { bump: 2 }));
export const matGranite = () => cached('granite', () => pbr(graniteSet(), { bump: 1.6 }));
export const matShutter = () => cached('shutter', () => pbr(shutterMetalSet(), { bump: 1.2, metalness: 0.55 }));
export const matRoad = (hex: string, cobble: boolean, edges = true) =>
  cached(`road:${hex}:${cobble}${edges ? '' : ':nu'}`, () => pbr(roadSet(hex, cobble, edges), { bump: cobble ? 2.2 : 1.2 }));

/** Peinture carrosserie avec vernis et légère patine (MeshPhysical clearcoat). */
export const matCarPaint = (hex: number) =>
  cached(`paint:${hex}`, () => {
    const set = carPaintSet();
    return new THREE.MeshPhysicalMaterial({
      color: hex,
      map: set.map,
      bumpMap: set.bumpMap,
      bumpScale: 0.25,
      roughnessMap: set.roughnessMap,
      // × la carte (0,31) ≈ 0,5 sous le vernis, peinture diélectrique : à 0,28 et métal 0,18, l'arrière plat d'une
      // camionnette blanche renvoyait à nos phares ~6 fois leur lumière, un bloc blanc la nuit
      roughness: 1.6,
      metalness: 0,
      clearcoat: 0.55,
      clearcoatRoughness: 0.45,
      envMapIntensity: 1.25
    });
  });

export const matPlain = (hex: number, roughness = 0.8, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) =>
  cached(`plain:${hex}:${roughness}:${metalness}:${JSON.stringify(extra)}`, () =>
    new THREE.MeshStandardMaterial({ color: hex, roughness, metalness, ...extra })
  );

export const matVertexColor = (roughness = 0.85) =>
  cached(`vcol:${roughness}`, () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness }));

export const matChrome = () =>
  cached('chrome', () => new THREE.MeshStandardMaterial({ color: 0xe8ecef, metalness: 1, roughness: 0.12, envMapIntensity: 1.6 }));
export const matRubber = () => cached('rubber', () => new THREE.MeshStandardMaterial({ color: 0x161618, roughness: 0.93 }));
export const matTrim = () => cached('trim', () => new THREE.MeshStandardMaterial({ color: 0x1c1c1f, roughness: 0.78, metalness: 0.1 }));
export const matIron = () => cached('iron', () => new THREE.MeshStandardMaterial({ color: 0x1f2326, roughness: 0.55, metalness: 0.75 }));
export const matConcrete = () =>
  cached('concrete', () => pbr(stuccoSet('#a8a39a'), { bump: 0.8 }));

/** Vitre réfléchissante ; `lit` = fenêtre éclairée de l'intérieur en Golden Hour. */
export const matGlass = (lit: boolean) =>
  cached(`glass:${lit}`, () => {
    const m = new THREE.MeshStandardMaterial({
      // verre « métallique » : le reflet prend cette teinte ; quasi noire, les fenêtres faisaient des trous noirs
      color: lit ? 0x5a4c3c : 0x4f5f6c,
      metalness: 0.85,
      roughness: 0.06,
      envMapIntensity: 1.6,
      emissive: lit ? 0xffa64a : 0x000000,
      emissiveIntensity: 0
    });
    if (lit) {
      litMaterials.push({ mat: m, intensity: 1.05 });
      // couleur d'instance (staggerLitWindows) = lumière de la pièce : elle module l'émissif seul ; sur le diffus,
      // une fenêtre éteinte ferait un trou noir en plein jour. Sans couleur d'instance, rien ne change.
      m.onBeforeCompile = (s) => {
        s.fragmentShader = s.fragmentShader
          .replace('#include <color_fragment>', '')
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n#ifdef USE_COLOR\n\ttotalEmissiveRadiance *= vColor.rgb;\n#endif');
      };
    }
    return m;
  });

/** Vitres éclairées instanciées (une instance par bâtiment) : seuil d'allumage et teinte par bâtiment. */
const litWindowSets: { mesh: THREE.InstancedMesh; on: number[]; tint: THREE.Color[] }[] = [];
const WINDOW_DARK = new THREE.Color(0, 0, 0);
let windowsK = 0;

function paintWindows(set: (typeof litWindowSets)[number]) {
  set.on.forEach((on, i) => set.mesh.setColorAt(i, windowsK >= on ? set.tint[i] : WINDOW_DARK));
  if (set.mesh.instanceColor) set.mesh.instanceColor.needsUpdate = true;
}

/**
 * Fenêtres éclairées d'un InstancedMesh de vitres (`matGlass(true)`) : chaque bâtiment s'allume à son tour pendant
 * la rampe du crépuscule (environ 1 sur 6 reste éteint) dans une teinte entre #FFC46B et #FFE3A8. Toutes allumées
 * ensemble et du même jaune, elles faisaient un damier vu d'en haut. `seeds` : un nombre propre à chaque instance.
 */
export function staggerLitWindows(mesh: THREE.InstancedMesh, seeds: number[]): void {
  const base = new THREE.Color(0xffa64a);
  const warm = new THREE.Color(0xffc46b);
  const pale = new THREE.Color(0xffe3a8);
  const hash = (n: number) => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const set = {
    mesh,
    // seuil sur lightsOn (0 à 17 h, 1 à 17 h 30) ; au-delà de 1, la pièce reste noire toute la nuit
    on: seeds.map((s) => 0.05 + hash(s) * 1.15),
    // facteur appliqué à l'émissif orangé du verre (#FFA64A) pour obtenir la teinte voulue
    tint: seeds.map((s) => {
      const c = warm.clone().lerp(pale, hash(s * 7.7 + 1.3));
      return c.setRGB(c.r / base.r, c.g / base.g, c.b / base.b);
    })
  };
  litWindowSets.push(set);
  paintWindows(set);
}

/** Oublie les fenêtres de la partie précédente (à la fermeture de la scène). */
export function clearLitWindows(): void {
  litWindowSets.length = 0;
}

/** Vitrage automobile semi-transparent (laisse voir l'habitacle). */
export const matCarGlass = () =>
  cached('carGlass', () =>
    new THREE.MeshStandardMaterial({
      color: 0x223038,
      metalness: 0.6,
      roughness: 0.04,
      transparent: true,
      opacity: 0.38,
      envMapIntensity: 2,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );

/** Optiques (lampadaires, phares) allumées la nuit et au coucher du soleil (applyTimeOfDay). */
export const matLamp = (hex: number, intensity = 2.2) =>
  cached(`lamp:${hex}:${intensity}`, () => {
    const m = new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: 0.15, roughness: 0.2 });
    litMaterials.push({ mat: m, intensity });
    return m;
  });

/** Halos additifs qui n'existent que lampes allumées (flaques de lumière, coronas, phares du trafic). */
// shortcut: jamais vidée, chaque relance de partie y ajoute les 2 halos neufs de malagasyWorld, les mettre en cache si l'on relance souvent.
const nightGlows: { mat: THREE.Material; opacity: number }[] = [];

/** Inscrit un halo : son opacité suit l'éclairage public (applyTimeOfDay). */
export function nightGlow<M extends THREE.Material>(mat: M): M {
  if (!nightGlows.some((g) => g.mat === mat)) nightGlows.push({ mat, opacity: mat.opacity });
  return mat;
}

/**
 * Allume (1) ou éteint (0) l'éclairage artificiel : fenêtres, échoppes, lampadaires, halos.
 * L'horloge du jeu (gameClock.ts) passe par les valeurs intermédiaires à l'aube et au crépuscule.
 */
export function applyTimeOfDay(lightsOn: number) {
  const k = Math.min(1, Math.max(0, lightsOn));
  for (const { mat, intensity } of litMaterials) {
    // optique de lampe éteinte : reste un peu visible ; vitre éteinte : rien
    const lamp = mat.color.getHex() === mat.emissive.getHex();
    const off = lamp ? 0.15 : 0;
    mat.emissiveIntensity = off + (intensity - off) * k;
  }
  for (const { mat, opacity } of nightGlows) {
    mat.opacity = opacity * k;
    mat.visible = k > 0.02;
  }
  windowsK = k;
  litWindowSets.forEach(paintWindows);
}

// ---------------------------------------------------------------------------
// TEXTURES SPÉCIALES : auvents rayés, lambrequins, enseignes peintes à la main
// ---------------------------------------------------------------------------
function cachedTex(key: string, w: number, h: number, draw: (c: Ctx, rand: () => number) => void, srgb = true): THREE.Texture {
  const t = texCache.get(key);
  if (t) return t;
  const [cv, c] = canvas(w, h);
  draw(c, mulberry32(hashString(key)));
  const tex = toTexture(cv, srgb);
  texCache.set(key, tex);
  return tex;
}

/** Matériau à texture canvas peinte (tissus, paille, vannerie...), mis en cache par clé. */
export function canvasMaterial(
  key: string,
  w: number,
  h: number,
  draw: (c: Ctx, rand: () => number) => void,
  params: THREE.MeshStandardMaterialParameters = {}
): THREE.MeshStandardMaterial {
  return cached(`canvasMat:${key}`, () => {
    const map = cachedTex(key, w, h, draw);
    return new THREE.MeshStandardMaterial({ map, roughness: 0.9, ...params });
  });
}

/** Auvent en toile rayée (blanc/gris → teinté par instanceColor). */
export const matAwning = () =>
  cached('awning', () => {
    const map = cachedTex('awning', 256, 64, (c, rand) => {
      for (let x = 0; x < 256; x += 32) {
        c.fillStyle = (x / 32) % 2 === 0 ? '#f4efe4' : '#9a948a';
        c.fillRect(x, 0, 32, 64);
      }
      grain(c, rand, 256, 64, 1500, 'rgba(255,255,255,0.1)', 'rgba(40,30,20,0.12)', 1.2);
      rainStreaks(c, rand, 256, 64, 10, 0.18);
    });
    return new THREE.MeshStandardMaterial({ map, roughness: 0.92, side: THREE.DoubleSide });
  });

/** Lambrequins festonnés sous les débords de toit (bois découpé, alphaTest). */
export const matLambrequin = () =>
  cached('lambrequin', () => {
    const map = cachedTex('lambrequin', 256, 64, (c) => {
      c.fillStyle = '#5a3a22';
      c.fillRect(0, 0, 256, 26);
      for (let x = 0; x < 256; x += 32) {
        c.beginPath();
        c.moveTo(x, 26);
        c.quadraticCurveTo(x + 4, 52, x + 16, 58);
        c.quadraticCurveTo(x + 28, 52, x + 32, 26);
        c.fill();
        c.clearRect(x + 13, 30, 6, 10);
      }
      c.fillStyle = 'rgba(20,10,5,0.6)';
      c.fillRect(0, 22, 256, 3);
    });
    return new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, roughness: 0.8, side: THREE.DoubleSide });
  });

export const SHOP_SIGNS: { text: string; bg: string; fg: string }[] = [
  { text: 'Epicerie Tsara', bg: '#1f6f43', fg: '#fff6d8' },
  { text: 'Hotely Gasy', bg: '#a3221b', fg: '#ffe9b0' },
  { text: 'Taxiphone - M-Vola', bg: '#f2c230', fg: '#1b2a4a' },
  { text: 'Quincaillerie', bg: '#1e3f73', fg: '#f6efe0' },
  { text: 'Coiffure', bg: '#e8e0cf', fg: '#7a1f4a' }
];

/** Enseigne malgache peinte à la main (pinceau irrégulier, peinture écaillée). */
export const matShopSign = (idx: number) =>
  cached(`sign:${idx}`, () => {
    const s = SHOP_SIGNS[idx % SHOP_SIGNS.length];
    const map = cachedTex(`sign:${s.text}`, 512, 128, (c, rand) => {
      c.fillStyle = s.bg;
      c.fillRect(0, 0, 512, 128);
      blotches(c, rand, 512, 128, 10, 20, 70, () => `rgba(255,255,255,${0.04 + rand() * 0.06})`);
      c.strokeStyle = s.fg;
      c.lineWidth = 5;
      c.strokeRect(10 + rand() * 2, 9 + rand() * 2, 490, 108);
      c.textBaseline = 'middle';
      c.textAlign = 'left';
      const size = s.text.length > 14 ? 46 : 58;
      c.font = `italic bold ${size}px "Trebuchet MS", "Segoe Print", sans-serif`;
      const total = c.measureText(s.text).width;
      let x = 256 - total / 2;
      // lettres posées une à une : le pinceau n'est jamais parfaitement aligné
      for (const ch of s.text) {
        c.save();
        c.translate(x, 66 + (rand() - 0.5) * 5);
        c.rotate((rand() - 0.5) * 0.08);
        c.fillStyle = 'rgba(0,0,0,0.25)';
        c.fillText(ch, 2, 2);
        c.fillStyle = s.fg;
        c.fillText(ch, 0, 0);
        c.restore();
        x += c.measureText(ch).width;
      }
      // peinture écaillée et rouille des fixations
      for (let i = 0; i < 80; i++) {
        c.fillStyle = rand() < 0.5 ? 'rgba(90,60,40,0.45)' : 'rgba(240,235,220,0.35)';
        c.fillRect(rand() * 512, rand() * 128, 1 + rand() * 4, 1 + rand() * 3);
      }
      for (const fx of [22, 490]) {
        c.fillStyle = '#5b3a24';
        c.beginPath();
        c.arc(fx, 24, 5, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = 'rgba(110,50,20,0.4)';
        c.fillRect(fx - 2, 28, 4, 30 + rand() * 30);
      }
    });
    return new THREE.MeshStandardMaterial({ map, roughness: 0.85 });
  });

/** Pancarte de ligne posée derrière le pare-brise des taxibes (« 119 ANKATSO »). */
export const matLinePlacard = (label: string) =>
  cached(`placard:${label}`, () => {
    const map = cachedTex(`placard:${label}`, 256, 96, (c, rand) => {
      c.fillStyle = '#fbf6e9';
      c.fillRect(0, 0, 256, 96);
      c.fillStyle = '#b91c1c';
      c.font = 'bold 54px "Trebuchet MS", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(label, 128, 50);
      grain(c, rand, 256, 96, 400, 'rgba(255,255,255,0.2)', 'rgba(60,40,20,0.15)');
    });
    return new THREE.MeshStandardMaterial({ map, roughness: 0.9, side: THREE.DoubleSide });
  });

/** Halo doux additif (phares, lampadaires) — partagé. */
export const glowTexture = () =>
  cachedTex('glow', 64, 64, (c) => {
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,240,210,0.55)');
    g.addColorStop(1, 'rgba(255,220,170,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
  });

// ---------------------------------------------------------------------------
// GÉOMÉTRIE : UV « monde » et fusion de pièces par matériau
// ---------------------------------------------------------------------------

/** UV planaires par axe dominant de la normale (textures continues à l'échelle réelle). */
export function worldUV(geo: THREE.BufferGeometry, tile: number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  const nor = geo.getAttribute('normal');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    const az = Math.abs(nor.getZ(i));
    let u: number;
    let v: number;
    if (ay >= ax && ay >= az) {
      u = pos.getX(i);
      v = pos.getZ(i);
    } else if (ax >= az) {
      u = pos.getZ(i);
      v = pos.getY(i);
    } else {
      u = pos.getX(i);
      v = pos.getY(i);
    }
    uv[i * 2] = u / tile;
    uv[i * 2 + 1] = v / tile;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

const tmpMatrix = new THREE.Matrix4();
const tmpQuat = new THREE.Quaternion();
const tmpEuler = new THREE.Euler();

/**
 * Accumule des pièces de géométrie par « slot » de matériau puis les fusionne :
 * un modèle détaillé = quelques draw calls seulement.
 */
export class PartBuilder {
  private parts = new Map<string, THREE.BufferGeometry[]>();

  add(
    slot: string,
    geo: THREE.BufferGeometry,
    pos: [number, number, number] = [0, 0, 0],
    rot: [number, number, number] = [0, 0, 0],
    scale: [number, number, number] = [1, 1, 1],
    opts: { uvTile?: number; color?: number } = {}
  ): this {
    tmpEuler.set(rot[0], rot[1], rot[2], 'YXZ');
    tmpQuat.setFromEuler(tmpEuler);
    tmpMatrix.compose(new THREE.Vector3(...pos), tmpQuat, new THREE.Vector3(...scale));
    return this.addMatrix(slot, geo, tmpMatrix, opts);
  }

  addMatrix(slot: string, geo: THREE.BufferGeometry, m: THREE.Matrix4, opts: { uvTile?: number; color?: number } = {}): this {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(m);
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'color') g.deleteAttribute(name);
    }
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (opts.uvTile) g = worldUV(g, opts.uvTile);
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    if (opts.color !== undefined) colorize(g, opts.color);
    const list = this.parts.get(slot) ?? [];
    list.push(g);
    this.parts.set(slot, list);
    return this;
  }

  build(): Map<string, THREE.BufferGeometry> {
    const out = new Map<string, THREE.BufferGeometry>();
    this.parts.forEach((list, slot) => {
      const anyColor = list.some((g) => g.getAttribute('color'));
      if (anyColor) list.forEach((g) => !g.getAttribute('color') && colorize(g, 0xffffff));
      const merged = mergeGeometries(list, false);
      if (!merged) throw new Error(`PartBuilder: fusion impossible pour le slot « ${slot} »`);
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      out.set(slot, merged);
    });
    return out;
  }
}

export function colorize(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const col = new THREE.Color(hex);
  const n = geo.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = col.r;
    arr[i * 3 + 1] = col.g;
    arr[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/** Cache de géométries unitaires partagées (sphères, cylindres, boîtes...). */
const geoCache = new Map<string, THREE.BufferGeometry>();
export function sharedGeo<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
  const g = geoCache.get(key);
  if (g) return g as T;
  const created = make();
  geoCache.set(key, created);
  return created;
}
