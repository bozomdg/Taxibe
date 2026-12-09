import * as THREE from 'three';

/**
 * Procedural Canvas Textures for authentic Madagascar surfaces, signage, and sky.
 * Cached per parameter signature to keep memory low and WebGL fast.
 */
const textureCache = new Map<string, THREE.CanvasTexture>();
const canvasCache = new Map<string, HTMLCanvasElement>();
const heightCache = new Map<string, HTMLCanvasElement>();

const ROAD_TEX_SIZE = 1024;
const ROAD_SCALE = ROAD_TEX_SIZE / 512;

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  srgb = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (srgb) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/**
 * Dérive une normal map (tangent space) d'un canvas couleur via Sobel sur la luminance.
 * Si une height map est fournie, elle domine (trous, pavés) et la luminance
 * ajoute le grain / les fissures.
 * Linear (NoColorSpace) — à utiliser comme material.normalMap.
 */
function createNormalMapFromCanvas(
  source: HTMLCanvasElement,
  strength = 1.15,
  repeatX = 1,
  repeatY = 1,
  heightSource?: HTMLCanvasElement,
  lumWeight = 0.3
): THREE.CanvasTexture {
  const w = source.width;
  const h = source.height;
  const srcData = source.getContext('2d')!.getImageData(0, 0, w, h).data;
  const heightData = heightSource
    ? heightSource.getContext('2d')!.getImageData(0, 0, w, h).data
    : null;
  const [out, outCtx] = createCanvas(w, h);
  const outImg = outCtx.createImageData(w, h);
  const outData = outImg.data;

  const lum = (x: number, y: number): number => {
    const xi = ((x % w) + w) % w;
    const yi = ((y % h) + h) % h;
    const i = (yi * w + xi) * 4;
    const l = (srcData[i] * 0.299 + srcData[i + 1] * 0.587 + srcData[i + 2] * 0.114) / 255;
    if (!heightData) return l;
    return l * lumWeight + heightData[i] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = lum(x - 1, y - 1);
      const t = lum(x, y - 1);
      const tr = lum(x + 1, y - 1);
      const l = lum(x - 1, y);
      const r = lum(x + 1, y);
      const bl = lum(x - 1, y + 1);
      const b = lum(x, y + 1);
      const br = lum(x + 1, y + 1);
      const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dy = (bl + 2 * b + br) - (tl + 2 * t + tr);
      let nx = -dx * strength;
      let ny = -dy * strength;
      const nz = 1;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= inv;
      ny *= inv;
      const nzz = nz * inv;
      const i = (y * w + x) * 4;
      outData[i] = Math.round((nx * 0.5 + 0.5) * 255);
      outData[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      outData[i + 2] = Math.round((nzz * 0.5 + 0.5) * 255);
      outData[i + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);

  const tex = new THREE.CanvasTexture(out);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

function getOrCreateNormal(
  cacheKey: string,
  sourceCanvas: HTMLCanvasElement,
  strength: number,
  repeatX: number,
  repeatY: number,
  heightCanvas?: HTMLCanvasElement
): THREE.CanvasTexture {
  const cached = textureCache.get(cacheKey);
  if (cached) return cached;
  const tex = createNormalMapFromCanvas(sourceCanvas, strength, repeatX, repeatY, heightCanvas);
  textureCache.set(cacheKey, tex);
  return tex;
}

/* ------------------------------------------------------------------ */
/*  Helpers de dessin : formes irrégulières, pavés, trous, asphalte arraché */
/* ------------------------------------------------------------------ */

/** Rayons irréguliers pour une forme de trou / plaque arrachée. */
function makeBlob(prng: () => number, pts = 24, irregularity = 0.3): number[] {
  const radii: number[] = [];
  let prev = 1;
  for (let k = 0; k < pts; k++) {
    const target = 1 - irregularity * 0.5 + prng() * irregularity;
    prev = prev * 0.45 + target * 0.55;
    radii.push(prev);
  }
  return radii;
}

/** Ajoute la forme au path courant (sans beginPath). */
function traceBlob(
  ctx: CanvasRenderingContext2D,
  rx: number,
  ry: number,
  radii: number[],
  scale = 1
): void {
  const n = radii.length;
  for (let k = 0; k <= n; k++) {
    const idx = k % n;
    const a = (idx / n) * Math.PI * 2;
    const x = Math.cos(a) * rx * radii[idx] * scale;
    const y = Math.sin(a) * ry * radii[idx] * scale;
    if (k === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Pavés irréguliers (couleur + hauteur). Joints en terre, pavés manquants
 * (trous), pavés enfoncés, un peu de mousse.
 */
function drawCobbles(
  ctx: CanvasRenderingContext2D,
  hctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  w: number,
  h: number,
  cellW: number,
  cellH: number,
  prng: () => number,
  damage = 0.06
): void {
  ctx.fillStyle = 'rgb(46, 34, 27)';
  ctx.fillRect(x0, y0, w, h);
  hctx.fillStyle = '#2a2a2a';
  hctx.fillRect(x0, y0, w, h);

  const rows = Math.ceil(h / cellH) + 1;
  const cols = Math.ceil(w / cellW) + 2;

  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * cellW * 0.5;
    for (let c = -1; c < cols; c++) {
      const sx = x0 + c * cellW + off + (prng() - 0.5) * 2.5;
      const sy = y0 + r * cellH + (prng() - 0.5) * 2;
      const sw = cellW - 3 - prng() * 2.5;
      const sh = cellH - 3 - prng() * 2.5;
      const cx = sx + sw / 2;
      const cy = sy + sh / 2;
      const radius = Math.min(sw, sh) * 0.28;
      const roll = prng();
      const path = (c2: CanvasRenderingContext2D) => {
        c2.beginPath();
        roundedRectPath(c2, sx, sy, sw, sh, radius);
      };

      // Pavé arraché : trou avec terre rouge au fond
      if (roll < damage) {
        path(ctx);
        ctx.fillStyle = 'rgb(28, 19, 14)';
        ctx.fill();
        ctx.fillStyle = 'rgba(140, 58, 32, 0.35)';
        ctx.fillRect(sx + sw * 0.2, sy + sh * 0.55, sw * 0.6, sh * 0.3);
        path(hctx);
        hctx.fillStyle = '#0c0c0c';
        hctx.fill();
        continue;
      }

      const sunk = roll < damage * 2.4; // pavé enfoncé
      const shade = 56 + prng() * 44 - (sunk ? 16 : 0);
      path(ctx);
      ctx.fillStyle = `rgb(${Math.round(shade + prng() * 10)}, ${Math.round(shade + 3)}, ${Math.round(shade + 7)})`;
      ctx.fill();

      const g = ctx.createLinearGradient(sx, sy, sx + sw, sy + sh);
      g.addColorStop(0, 'rgba(255, 245, 230, 0.18)');
      g.addColorStop(1, 'rgba(0, 0, 0, 0.25)');
      path(ctx);
      ctx.fillStyle = g;
      ctx.fill();

      if (prng() < 0.12) {
        ctx.fillStyle = 'rgba(70, 90, 45, 0.35)';
        ctx.beginPath();
        ctx.ellipse(cx + (prng() - 0.5) * sw * 0.4, cy + sh * 0.3, sw * 0.25, sh * 0.12, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Height : pavé bombé
      const hg = hctx.createRadialGradient(cx, cy, 1, cx, cy, Math.max(sw, sh) * 0.62);
      hg.addColorStop(0, sunk ? '#6a6a6a' : '#c4c4c4');
      hg.addColorStop(1, sunk ? '#4c4c4c' : '#8c8c8c');
      path(hctx);
      hctx.fillStyle = hg;
      hctx.fill();
    }
  }
}

interface Pothole {
  x: number;
  y: number;
  rx: number;
  ry: number;
  rot: number;
  water: boolean;
}

/** Nid-de-poule bien lisible : lèvre cassée, débris, fond sombre, ombre, flaque. */
function drawPothole(
  ctx: CanvasRenderingContext2D,
  hctx: CanvasRenderingContext2D,
  p: Pothole,
  prng: () => number
): void {
  const radii = makeBlob(prng, 26, 0.34);
  const k = Math.min(p.rx, p.ry) * 0.18;

  ctx.save();
  hctx.save();
  for (const c of [ctx, hctx]) {
    c.translate(p.x, p.y);
    c.rotate(p.rot);
  }

  // 1. Halo d'asphalte écrasé autour du trou
  ctx.beginPath();
  traceBlob(ctx, p.rx, p.ry, radii, 1.45);
  ctx.fillStyle = 'rgba(14, 12, 10, 0.38)';
  ctx.fill();
  hctx.beginPath();
  traceBlob(hctx, p.rx, p.ry, radii, 1.45);
  hctx.fillStyle = 'rgba(112, 112, 112, 0.6)';
  hctx.fill();

  // 2. Lèvre claire (tranche d'asphalte cassé) légèrement surélevée
  ctx.beginPath();
  traceBlob(ctx, p.rx, p.ry, radii, 1.18);
  ctx.fillStyle = 'rgba(122, 114, 103, 0.85)';
  ctx.fill();
  hctx.beginPath();
  traceBlob(hctx, p.rx, p.ry, radii, 1.18);
  hctx.fillStyle = '#a8a8a8';
  hctx.fill();

  // 3. Débris et morceaux d'asphalte autour
  const debris = 10 + Math.floor(p.rx / 3);
  for (let i = 0; i < debris; i++) {
    const a = prng() * Math.PI * 2;
    const d = 1.05 + prng() * 0.5;
    const bx = Math.cos(a) * p.rx * d;
    const by = Math.sin(a) * p.ry * d;
    const s = 1.5 + prng() * 3.5;
    ctx.fillStyle = prng() > 0.5 ? 'rgba(170, 162, 150, 0.7)' : 'rgba(12, 10, 8, 0.7)';
    ctx.fillRect(bx, by, s, s * (0.6 + prng() * 0.6));
    hctx.fillStyle = '#b4b4b4';
    hctx.fillRect(bx, by, s, s * 0.8);
  }

  // 4. Intérieur : fond creusé
  ctx.beginPath();
  traceBlob(ctx, p.rx, p.ry, radii, 1);
  ctx.clip();
  const bg = ctx.createRadialGradient(0, 0, 1, 0, 0, Math.max(p.rx, p.ry));
  bg.addColorStop(0, '#070605');
  bg.addColorStop(0.55, '#1b1410');
  bg.addColorStop(1, '#4a3223');
  ctx.fillStyle = bg;
  ctx.fillRect(-p.rx * 2, -p.ry * 2, p.rx * 4, p.ry * 4);

  // Gravier et terre rouge au fond
  for (let i = 0; i < 46; i++) {
    const a = prng() * Math.PI * 2;
    const d = Math.sqrt(prng()) * 0.95;
    ctx.fillStyle = prng() > 0.45 ? 'rgba(160, 128, 100, 0.4)' : 'rgba(0, 0, 0, 0.45)';
    ctx.fillRect(Math.cos(a) * p.rx * d, Math.sin(a) * p.ry * d, 1 + prng() * 2.2, 1 + prng() * 2.2);
  }
  ctx.fillStyle = 'rgba(150, 60, 30, 0.25)';
  ctx.beginPath();
  ctx.ellipse(p.rx * 0.2, p.ry * 0.3, p.rx * 0.5, p.ry * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();

  // Ombre portée sur le bord haut-gauche (même direction de lumière partout)
  const sdx = k * Math.cos(p.rot) + k * 1.2 * Math.sin(p.rot);
  const sdy = -k * Math.sin(p.rot) + k * 1.2 * Math.cos(p.rot);
  ctx.beginPath();
  ctx.rect(-p.rx * 2, -p.ry * 2, p.rx * 4, p.ry * 4);
  ctx.save();
  ctx.translate(sdx, sdy);
  traceBlob(ctx, p.rx, p.ry, radii, 1);
  ctx.restore();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
  ctx.fill('evenodd');

  // Flaque d'eau boueuse qui reflète le ciel
  if (p.water) {
    ctx.beginPath();
    ctx.ellipse(k * 0.3, k * 0.4, p.rx * 0.74, p.ry * 0.66, 0, 0, Math.PI * 2);
    const wg = ctx.createLinearGradient(0, -p.ry, 0, p.ry);
    wg.addColorStop(0, 'rgba(150, 178, 200, 0.82)');
    wg.addColorStop(1, 'rgba(88, 98, 96, 0.85)');
    ctx.fillStyle = wg;
    ctx.fill();
    ctx.strokeStyle = 'rgba(120, 84, 56, 0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.beginPath();
    ctx.ellipse(-p.rx * 0.2, -p.ry * 0.2, p.rx * 0.28, p.ry * 0.08, -0.3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Contour sombre intérieur
  ctx.beginPath();
  traceBlob(ctx, p.rx, p.ry, radii, 1);
  ctx.strokeStyle = 'rgba(5, 4, 3, 0.85)';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.restore();

  // Height : cuvette profonde, parois raides, eau = surface plate
  hctx.beginPath();
  traceBlob(hctx, p.rx, p.ry, radii, 1);
  hctx.clip();
  const hg = hctx.createRadialGradient(0, 0, 1, 0, 0, Math.max(p.rx, p.ry));
  hg.addColorStop(0, '#000000');
  hg.addColorStop(0.5, '#141414');
  hg.addColorStop(1, '#3a3a3a');
  hctx.fillStyle = hg;
  hctx.fillRect(-p.rx * 2, -p.ry * 2, p.rx * 4, p.ry * 4);
  if (p.water) {
    hctx.fillStyle = '#262626';
    hctx.beginPath();
    hctx.ellipse(k * 0.3, k * 0.4, p.rx * 0.74, p.ry * 0.66, 0, 0, Math.PI * 2);
    hctx.fill();
  }
  hctx.restore();
}

/** Asphalte arraché qui laisse voir les vieux pavés dessous. */
function drawCobbleReveal(
  ctx: CanvasRenderingContext2D,
  hctx: CanvasRenderingContext2D,
  p: { x: number; y: number; rx: number; ry: number; rot: number },
  prng: () => number
): void {
  const radii = makeBlob(prng, 20, 0.4);
  ctx.save();
  hctx.save();
  for (const c of [ctx, hctx]) {
    c.translate(p.x, p.y);
    c.rotate(p.rot);
  }

  // Bord d'asphalte arraché (lèvre claire surélevée)
  ctx.beginPath();
  traceBlob(ctx, p.rx, p.ry, radii, 1.1);
  ctx.fillStyle = 'rgba(120, 112, 102, 0.75)';
  ctx.fill();
  hctx.beginPath();
  traceBlob(hctx, p.rx, p.ry, radii, 1.1);
  hctx.fillStyle = '#a0a0a0';
  hctx.fill();

  // Pavés, clippés dans la zone arrachée
  ctx.beginPath();
  traceBlob(ctx, p.rx, p.ry, radii, 1);
  ctx.clip();
  hctx.beginPath();
  traceBlob(hctx, p.rx, p.ry, radii, 1);
  hctx.clip();
  drawCobbles(ctx, hctx, -p.rx * 1.5, -p.ry * 1.5, p.rx * 3, p.ry * 3, 17, 12, prng, 0.05);

  // Les pavés sont en contrebas de l'asphalte
  hctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
  hctx.fillRect(-p.rx * 2, -p.ry * 2, p.rx * 4, p.ry * 4);

  ctx.beginPath();
  traceBlob(ctx, p.rx, p.ry, radii, 1);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.restore();
  hctx.restore();
}

/* ------------------------------------------------------------------ */
/*  Asphalte / pavés                                                   */
/* ------------------------------------------------------------------ */

/**
 * Worn Malagasy asphalt with aggregate grain, tar repair patches ("rustines"),
 * cracks, granite cobbles ("pavés") for Haute-Ville, and dusty laterite shoulder edges.
 * Les nids-de-poule (lavakas) ne sont PAS peints ici : ils sont creusés dans la
 * géométrie de la route (malagasyWorld.ts) et recouverts de décals (createPotholeDecal).
 */
export function createAsphaltTexture(baseHex: string, isCobble: boolean): THREE.CanvasTexture {
  const key = `asphalt:${baseHex}:${isCobble}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createCanvas(ROAD_TEX_SIZE, ROAD_TEX_SIZE);
  const [heightCanvas, hctx] = createCanvas(ROAD_TEX_SIZE, ROAD_TEX_SIZE);
  ctx.scale(ROAD_SCALE, ROAD_SCALE); // tout le code reste en coordonnées 512
  hctx.scale(ROAD_SCALE, ROAD_SCALE);
  hctx.fillStyle = '#808080'; // niveau de l'asphalte
  hctx.fillRect(0, 0, 512, 512);
  const prng = makeRng(20240611);

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);

  if (isCobble) {
    // Antananarivo Haute-Ville granite sett ("pavés") pattern, irrégulier
    drawCobbles(ctx, hctx, 0, 0, 512, 512, 512 / 14, 512 / 16, prng, 0.07);
  } else {
    // Aggregate grain
    for (let i = 0; i < 6500; i++) {
      const x = (i * 97) % 512;
      const y = (i * 233) % 512;
      const v = (i % 45) - 20;
      ctx.fillStyle = v > 0 ? `rgba(255,255,255,${v / 260})` : `rgba(0,0,0,${-v / 180})`;
      ctx.fillRect(x, y, 2, 2);
    }

    // Authentic Malagasy dark tar repair patches ("rustines de bitume")
    // with jagged, hand-poured edges instead of neat rectangles.
    const patches = [
      [120, 78, 72, 46, 0.12],
      [310, 220, 88, 54, -0.08],
      [155, 375, 64, 42, 0.06],
      [340, 440, 74, 38, 0.15],
      [245, 130, 96, 40, -0.2]
    ];
    for (const [px, py, pw, ph, rot] of patches) {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(rot);
      ctx.fillStyle = 'rgba(18, 18, 22, 0.4)';
      ctx.beginPath();
      const pts = 14;
      for (let k = 0; k <= pts; k++) {
        const a = (k / pts) * Math.PI * 2;
        const jag = 0.78 + ((k * 37) % 11) / 30;
        const jx = Math.cos(a) * pw * 0.5 * jag;
        const jy = Math.sin(a) * ph * 0.5 * jag;
        if (k === 0) ctx.moveTo(jx, jy);
        else ctx.lineTo(jx, jy);
      }
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(10, 10, 12, 0.5)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }

    // Subtle longitudinal tire wear tracks
    const gradL = ctx.createLinearGradient(110, 0, 195, 0);
    gradL.addColorStop(0, 'rgba(0,0,0,0)');
    gradL.addColorStop(0.5, 'rgba(15,15,20,0.22)');
    gradL.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradL;
    ctx.fillRect(110, 0, 85, 512);
    const gradR = ctx.createLinearGradient(317, 0, 402, 0);
    gradR.addColorStop(0, 'rgba(0,0,0,0)');
    gradR.addColorStop(0.5, 'rgba(15,15,20,0.22)');
    gradR.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradR;
    ctx.fillRect(317, 0, 85, 512);

    // --- Route délabrée : fissures, faïençage, taches et zones lessivées ---
    let crackSeed = 1337;
    const rnd = () => {
      crackSeed = (crackSeed * 1664525 + 1013904223) % 4294967296;
      return crackSeed / 4294967296;
    };

    const drawCrack = (
      startX: number,
      startY: number,
      length: number,
      baseAngle: number,
      lineWidth: number,
      alpha: number
    ) => {
      let x = startX;
      let y = startY;
      let a = baseAngle;
      const segments = Math.max(4, Math.floor(length / 7));
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let s = 0; s < segments; s++) {
        a += (rnd() - 0.5) * 0.85;
        x += Math.cos(a) * (length / segments);
        y += Math.sin(a) * (length / segments);
        ctx.lineTo(x, y);
      }
      // Fissure sombre + lèvre claire qui souligne le relief.
      ctx.strokeStyle = `rgba(9, 8, 7, ${alpha})`;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
      ctx.strokeStyle = `rgba(155, 148, 138, ${alpha * 0.28})`;
      ctx.lineWidth = lineWidth * 0.5;
      ctx.stroke();
    };

    // Longues fissures longitudinales et transversales.
    for (let i = 0; i < 8; i++) {
      drawCrack(
        35 + rnd() * 440,
        rnd() * 512,
        90 + rnd() * 170,
        Math.PI / 2 + (rnd() - 0.5) * 0.8,
        1 + rnd() * 1.7,
        0.45 + rnd() * 0.3
      );
    }

    // Faïençage « peau de crocodile » autour de zones fatiguées.
    for (let k = 0; k < 7; k++) {
      const cx = 55 + rnd() * 400;
      const cy = 35 + rnd() * 440;
      const cells = 5 + Math.floor(rnd() * 5);
      for (let c = 0; c < cells; c++) {
        const ang = rnd() * Math.PI * 2;
        const dist = 5 + rnd() * 28;
        drawCrack(
          cx + Math.cos(ang) * dist,
          cy + Math.sin(ang) * dist,
          13 + rnd() * 28,
          rnd() * Math.PI * 2,
          0.8 + rnd() * 0.9,
          0.4 + rnd() * 0.22
        );
      }
    }

    // Taches d'huile / gasoil.
    for (let i = 0; i < 5; i++) {
      const ox = 50 + rnd() * 410;
      const oy = rnd() * 512;
      const rr = 12 + rnd() * 28;
      const g = ctx.createRadialGradient(ox, oy, 1, ox, oy, rr);
      g.addColorStop(0, 'rgba(8, 7, 6, 0.5)');
      g.addColorStop(0.7, 'rgba(12, 10, 8, 0.2)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(ox, oy, rr, rr * (0.5 + rnd() * 0.6), rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }

    // Zones lessivées par le soleil (asphalte blanchi).
    for (let i = 0; i < 6; i++) {
      const bx = 40 + rnd() * 430;
      const by = rnd() * 512;
      const br = 18 + rnd() * 42;
      const g = ctx.createRadialGradient(bx, by, 1, bx, by, br);
      g.addColorStop(0, 'rgba(196, 190, 178, 0.16)');
      g.addColorStop(1, 'rgba(196, 190, 178, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(bx - br, by - br, br * 2, br * 2);
    }

    // Gravillons arrachés / nids-de-poule naissants.
    for (let i = 0; i < 1200; i++) {
      const gx = 30 + rnd() * 452;
      const gy = rnd() * 512;
      const v = rnd();
      ctx.fillStyle =
        v > 0.5
          ? `rgba(210, 205, 195, ${0.05 + rnd() * 0.12})`
          : `rgba(10, 9, 8, ${0.08 + rnd() * 0.18})`;
      ctx.fillRect(gx, gy, 1 + rnd() * 2, 1 + rnd() * 2);
    }
  }

  // Red laterite dust bleed on left and right road edges
  const dustLeft = ctx.createLinearGradient(0, 0, 44, 0);
  dustLeft.addColorStop(0, 'rgba(168, 56, 32, 0.65)');
  dustLeft.addColorStop(1, 'rgba(168, 56, 32, 0)');
  ctx.fillStyle = dustLeft;
  ctx.fillRect(0, 0, 44, 512);
  const dustRight = ctx.createLinearGradient(468, 0, 512, 0);
  dustRight.addColorStop(0, 'rgba(168, 56, 32, 0)');
  dustRight.addColorStop(1, 'rgba(168, 56, 32, 0.65)');
  ctx.fillStyle = dustRight;
  ctx.fillRect(468, 0, 44, 512);

  // Subtle weathered white edge lines
  ctx.fillStyle = 'rgba(245, 240, 230, 0.55)';
  ctx.fillRect(28, 0, 6, 512);
  ctx.fillRect(478, 0, 6, 512);

  // Bords de chaussée éboulés : encoches et gravats irréguliers qui rongent
  // la bande blanche et la rive de l'asphalte.
  for (let i = 0; i < 90; i++) {
    const side = i % 2 === 0;
    const ex = side ? (i * 53) % 36 : 476 + ((i * 71) % 36);
    const ey = (i * 131) % 512;
    const er = 2 + ((i * 29) % 7);
    ctx.fillStyle =
      i % 3 === 0
        ? `rgba(148, 120, 96, ${0.18 + ((i * 13) % 20) / 100})`
        : `rgba(26, 19, 15, ${0.2 + ((i * 17) % 25) / 100})`;
    ctx.beginPath();
    ctx.ellipse(ex, ey, er, er * (0.55 + ((i * 7) % 8) / 10), i, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = finalizeTexture(canvas, 1, 1);
  textureCache.set(key, tex);
  canvasCache.set(key, canvas);
  heightCache.set(key, heightCanvas);
  return tex;
}

/** Normal map dérivée de l'asphalte/pavés + height map (pavés, lèvres). */
export function createAsphaltNormalTexture(baseHex: string, isCobble: boolean): THREE.CanvasTexture {
  const key = `asphalt:${baseHex}:${isCobble}`;
  createAsphaltTexture(baseHex, isCobble);
  const canvas = canvasCache.get(key);
  const heightCanvas = heightCache.get(key);
  if (!canvas || !heightCanvas) throw new Error('asphalt canvas missing');
  return getOrCreateNormal(`n:${key}`, canvas, isCobble ? 3.2 : 3.6, 1, 1, heightCanvas);
}

/* ------------------------------------------------------------------ */
/*  Décals de lavakas / asphalte arraché                               */
/* ------------------------------------------------------------------ */

export interface PotholeDecal {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
}

const DECAL_PX = 512;
const DECAL_UNITS = 128; // le code de dessin travaille en coordonnées 128

/**
 * Décal de lavaka (trou) ou d'asphalte arraché (pavés), fond transparent,
 * avec sa normal map issue d'une height map. Utilisé par buildPotholeDecals().
 */
export function createPotholeDecal(
  kind: 'hole' | 'reveal',
  variant: number,
  water = false
): PotholeDecal {
  const key = `decal:${kind}:${variant}:${water}`;
  const cachedMap = textureCache.get(key);
  const cachedNormal = textureCache.get(`n:${key}`);
  if (cachedMap && cachedNormal) return { map: cachedMap, normalMap: cachedNormal };

  const [canvas, ctx] = createCanvas(DECAL_PX, DECAL_PX);
  const [heightCanvas, hctx] = createCanvas(DECAL_PX, DECAL_PX);
  const s = DECAL_PX / DECAL_UNITS;
  ctx.scale(s, s);
  hctx.scale(s, s);
  hctx.fillStyle = '#808080'; // niveau de l'asphalte
  hctx.fillRect(0, 0, DECAL_UNITS, DECAL_UNITS);

  const prng = makeRng(9100 + variant * 7919 + (kind === 'reveal' ? 31 : 0));
  const c = DECAL_UNITS / 2;
  if (kind === 'hole') {
    drawPothole(ctx, hctx, { x: c, y: c, rx: 33, ry: 29, rot: prng() * Math.PI, water }, prng);
  } else {
    drawCobbleReveal(ctx, hctx, { x: c, y: c, rx: 44, ry: 32, rot: (prng() - 0.5) * 0.8 }, prng);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 16;
  map.needsUpdate = true;

  const normalMap = createNormalMapFromCanvas(canvas, 3.0, 1, 1, heightCanvas, 0.15);
  normalMap.wrapS = THREE.ClampToEdgeWrapping;
  normalMap.wrapT = THREE.ClampToEdgeWrapping;

  textureCache.set(key, map);
  textureCache.set(`n:${key}`, normalMap);
  return { map, normalMap };
}

/* ------------------------------------------------------------------ */
/*  Latérite                                                           */
/* ------------------------------------------------------------------ */

/**
 * Red Malagasy Laterite soil ("Tany Mena") with earthy terracotta striations & grass tufts.
 */
export function createLateriteTexture(baseHex: string): THREE.CanvasTexture {
  const key = `laterite:${baseHex}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createCanvas(512, 512);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);

  const palette = [
    'rgba(185, 62, 32, 0.22)',
    'rgba(122, 42, 24, 0.2)',
    'rgba(214, 118, 58, 0.16)',
    'rgba(96, 112, 52, 0.24)'
  ];
  // Taches douces placées au hasard et dessinées en tuile (raccord invisible) : plus de motif « léopard »
  const rand = makeRng(0x1a7e);
  for (let i = 0; i < 140; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const r = 20 + rand() * 70;
    const col = palette[Math.floor(rand() * palette.length)];
    for (const ox of [-512, 0, 512]) {
      for (const oy of [-512, 0, 512]) {
        const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        g.addColorStop(0, col);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
  }
  // touffes d'herbe sèche et cailloux
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = rand() < 0.5 ? 'rgba(92,110,48,0.35)' : 'rgba(150,140,70,0.25)';
    ctx.fillRect(rand() * 512, rand() * 512, 1 + rand() * 2, 3 + rand() * 4);
  }
  for (let i = 0; i < 4000; i++) {
    ctx.fillStyle = rand() < 0.5 ? 'rgba(0,0,0,0.12)' : 'rgba(255,220,180,0.08)';
    ctx.fillRect(rand() * 512, rand() * 512, 2, 2);
  }

  const tex = finalizeTexture(canvas, 8, 8);
  textureCache.set(key, tex);
  canvasCache.set(key, canvas);
  return tex;
}

/** Normal map dérivée de la latérite (repeat identique à la map couleur). */
export function createLateriteNormalTexture(baseHex: string): THREE.CanvasTexture {
  const key = `laterite:${baseHex}`;
  createLateriteTexture(baseHex);
  const canvas = canvasCache.get(key);
  if (!canvas) throw new Error('laterite canvas missing');
  return getOrCreateNormal(`n:${key}`, canvas, 1.25, 8, 8);
}

/* ------------------------------------------------------------------ */
/*  Brique / toit / rizière                                            */
/* ------------------------------------------------------------------ */

/**
 * Terracotta brick facade texture for Trano Gasy & Analakely Arcades.
 */
export function createBrickTexture(baseHex: string): THREE.CanvasTexture {
  const key = `brick:${baseHex}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createCanvas(256, 256);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  const rows = 16;
  const cols = 8;
  const bh = 256 / rows;
  const bw = 256 / cols;

  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (bw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const alpha = ((r * 13 + c * 29) % 10) * 0.025;
      ctx.fillStyle = (r + c) % 2 === 0 ? `rgba(0,0,0,${alpha})` : `rgba(255,210,170,${alpha})`;
      ctx.fillRect(c * bw + off + 1, r * bh + 1, bw - 2, bh - 2);
    }
    ctx.fillStyle = 'rgba(235, 215, 195, 0.22)';
    ctx.fillRect(0, r * bh, 256, 1.2);
  }

  const tex = finalizeTexture(canvas, 2, 2);
  textureCache.set(key, tex);
  canvasCache.set(key, canvas);
  return tex;
}

/** Normal map dérivée de la brique (repeat 2×2). */
export function createBrickNormalTexture(baseHex: string): THREE.CanvasTexture {
  const key = `brick:${baseHex}`;
  createBrickTexture(baseHex);
  const canvas = canvasCache.get(key);
  if (!canvas) throw new Error('brick canvas missing');
  return getOrCreateNormal(`n:${key}`, canvas, 1.5, 2, 2);
}

/**
 * Clay roof tile texture for Malagasy pitched roofs.
 */
export function createRoofTileTexture(): THREE.CanvasTexture {
  const key = 'roof-tile';
  const cached = textureCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createCanvas(256, 256);
  ctx.fillStyle = '#6c281c';
  ctx.fillRect(0, 0, 256, 256);

  for (let y = 0; y < 256; y += 16) {
    ctx.fillStyle = 'rgba(30, 10, 6, 0.35)';
    ctx.fillRect(0, y, 256, 3);
    for (let x = 0; x < 256; x += 16) {
      ctx.fillStyle = (x + y) % 32 === 0 ? 'rgba(210, 95, 55, 0.24)' : 'rgba(90, 28, 18, 0.22)';
      ctx.fillRect(x + 1, y + 3, 14, 12);
    }
  }

  const tex = finalizeTexture(canvas, 2, 2);
  textureCache.set(key, tex);
  canvasCache.set(key, canvas);
  return tex;
}

/** Normal map dérivée des tuiles de toit (repeat 2×2). */
export function createRoofTileNormalTexture(): THREE.CanvasTexture {
  const key = 'roof-tile';
  createRoofTileTexture();
  const canvas = canvasCache.get(key);
  if (!canvas) throw new Error('roof-tile canvas missing');
  return getOrCreateNormal(`n:${key}`, canvas, 1.6, 2, 2);
}

/**
 * Emerald terraced rice paddy texture ("Tanimbary").
 */
export function createRicePaddyTexture(): THREE.CanvasTexture {
  const key = 'rice-paddy';
  const cached = textureCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createCanvas(256, 256);
  ctx.fillStyle = '#2d8a47';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 650; i++) {
    const x = (i * 53) % 256;
    const y = (i * 89) % 256;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(134, 239, 172, 0.32)' : 'rgba(22, 101, 52, 0.35)';
    ctx.fillRect(x, y, 4, 10);
  }

  ctx.fillStyle = 'rgba(147, 197, 253, 0.14)';
  for (let y = 12; y < 256; y += 42) {
    ctx.fillRect(0, y, 256, 6);
  }

  const tex = finalizeTexture(canvas, 3, 3);
  textureCache.set(key, tex);
  return tex;
}

/* ------------------------------------------------------------------ */
/*  Signalétique                                                       */
/* ------------------------------------------------------------------ */

/**
 * Illuminated roof line number sign ("119", "194", "RN7") + destination text.
 */
export function createLineSignTexture(
  lineNumber: string,
  bannerHex: string,
  subtitle: string
): THREE.CanvasTexture {
  const key = `linesign:${lineNumber}:${bannerHex}:${subtitle}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createCanvas(512, 160);
  ctx.fillStyle = '#FAF6F0';
  ctx.fillRect(0, 0, 512, 160);

  ctx.fillStyle = bannerHex;
  ctx.fillRect(0, 0, 175, 160);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 84px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(lineNumber, 87, 84);

  ctx.fillStyle = '#1C1613';
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('TAXI-BE', 195, 52);

  ctx.fillStyle = bannerHex;
  ctx.font = 'bold 28px sans-serif';
  const shortLabel = subtitle.split('↔').slice(0, 2).join(' - ').slice(0, 24);
  ctx.fillText(shortLabel, 195, 106);

  ctx.strokeStyle = '#1C1613';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 504, 152);

  const tex = finalizeTexture(canvas, 1, 1);
  textureCache.set(key, tex);
  return tex;
}

/**
 * Iconic windshield motto sun-strip banner ("JESOA NO MPAMONJY", etc.)
 */
export function createWindshieldBannerTexture(
  motto: string,
  bannerHex: string
): THREE.CanvasTexture {
  const key = `windshield:${motto}:${bannerHex}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createCanvas(512, 96);
  ctx.fillStyle = bannerHex;
  ctx.fillRect(0, 0, 512, 96);

  ctx.fillStyle = '#FAF6F0';
  ctx.fillRect(0, 82, 512, 14);

  ctx.fillStyle = '#1C1613';
  ctx.fillRect(0, 0, 512, 10);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 32px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(motto.replace(/[«»]/g, '').trim(), 256, 48);

  const tex = finalizeTexture(canvas, 1, 1);
  textureCache.set(key, tex);
  return tex;
}

/**
 * Malagasy license plate ("1234 TAA" / "5409 TAB")
 */
export function createLicensePlateTexture(plateText: string): THREE.CanvasTexture {
  const key = `plate:${plateText}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createCanvas(256, 64);
  ctx.fillStyle = '#F5F5F4';
  ctx.fillRect(0, 0, 256, 64);

  ctx.strokeStyle = '#18181B';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 250, 58);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(8, 8, 16, 48);
  ctx.fillStyle = '#DC2626';
  ctx.fillRect(24, 8, 18, 24);
  ctx.fillStyle = '#16A34A';
  ctx.fillRect(24, 32, 18, 24);

  ctx.fillStyle = '#111827';
  ctx.font = 'bold 34px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(plateText, 148, 34);

  const tex = finalizeTexture(canvas, 1, 1);
  textureCache.set(key, tex);
  return tex;
}

/**
 * Side cooperative livery decal with route number badge and Malagasy tri-color guardakor motif.
 */
export function createBusSideBadgeTexture(
  lineNumber: string,
  stripeHex: string,
  nickname: string
): THREE.CanvasTexture {
  const key = `sidebadge:${lineNumber}:${stripeHex}:${nickname}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createCanvas(512, 128);
  ctx.fillStyle = stripeHex;
  ctx.fillRect(0, 0, 512, 128);

  ctx.fillStyle = '#FAF6F0';
  ctx.fillRect(0, 0, 512, 14);
  ctx.fillRect(0, 114, 512, 14);

  ctx.fillStyle = '#FAF6F0';
  ctx.beginPath();
  ctx.ellipse(90, 64, 62, 40, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#1C1613';
  ctx.font = 'bold 44px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(lineNumber, 90, 66);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 30px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(nickname.toUpperCase(), 172, 54);

  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.font = '600 20px sans-serif';
  ctx.fillText('ANTANANARIVO • TRANSPORT EN COMMUN', 172, 88);

  const tex = finalizeTexture(canvas, 1, 1);
  textureCache.set(key, tex);
  return tex;
}

/* ------------------------------------------------------------------ */
/*  Ciel                                                               */
/* ------------------------------------------------------------------ */

/**
 * Atmospheric gradient Sky Dome mesh (Golden Hour or Tropical Highland Midday).
 */
export function createSkyDome(topHex: string, horizonHex: string, isGolden: boolean): THREE.Mesh {
  const geo = new THREE.SphereGeometry(480, 32, 20);
  const topColor = new THREE.Color(isGolden ? topHex : '#1D4ED8');
  const midColor = new THREE.Color(isGolden ? '#EA580C' : '#60A5FA');
  const botColor = new THREE.Color(isGolden ? horizonHex : '#DBEAFE');

  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: topColor },
      midColor: { value: midColor },
      bottomColor: { value: botColor },
      uOvercast: { value: 0 },
      uFlash: { value: 0 },
      uTime: { value: 0 },
      // nuages : face éclairée / dessous à l'ombre (rosés au couchant)
      uCloudLit: { value: new THREE.Color(isGolden ? '#ffd2a8' : '#ffffff') },
      uCloudShade: { value: new THREE.Color(isGolden ? '#b9727a' : '#aeb9c8') }
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = position;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 bottomColor;
      uniform float uOvercast;
      uniform float uFlash;
      uniform float uTime;
      uniform vec3 uCloudLit;
      uniform vec3 uCloudShade;
      varying vec3 vWorldPos;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
        return v;
      }
      void main() {
        vec3 dir = normalize(vWorldPos);
        float h = dir.y;
        vec3 col = mix(bottomColor, midColor, smoothstep(-0.04, 0.22, h));
        col = mix(col, topColor, smoothstep(0.18, 0.72, h));
        // Nuages volumétriques simulés (bruit projeté sur un plafond) : remplacent les maillages « galets »
        if (h > 0.0) {
          vec2 uv = dir.xz / (h + 0.12) * 1.4 + vec2(uTime * 0.006, uTime * 0.002);
          float n = fbm(uv);
          float cover = mix(0.5, 0.3, clamp(uOvercast, 0.0, 1.0));
          float c = smoothstep(cover, cover + 0.2, n) * smoothstep(0.0, 0.16, h);
          float lit = clamp((n - fbm(uv + vec2(0.06, 0.04))) * 4.0 + 0.55, 0.0, 1.0);
          col = mix(col, mix(uCloudShade, uCloudLit, lit), c * 0.92);
        }
        float lum = dot(col, vec3(0.299, 0.587, 0.114));
        vec3 stormCol = mix(vec3(lum * 0.75), vec3(0.32, 0.37, 0.44), 0.55);
        col = mix(col, stormCol, clamp(uOvercast, 0.0, 1.0));
        col = mix(col, vec3(0.95, 0.97, 1.0), clamp(uFlash * 0.5, 0.0, 0.65));
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });

  return new THREE.Mesh(geo, mat);
}