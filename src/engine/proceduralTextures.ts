import * as THREE from 'three';
import { rippleNormalTexture } from './road/potholes';

/**
 * Procedural Canvas Textures for authentic Madagascar surfaces, signage, and sky.
 * Cached per parameter signature to keep memory low and WebGL fast.
 */

const textureCache = new Map<string, THREE.CanvasTexture>();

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
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Chaussée des lignes : une répétition couvre toute la largeur (12,4 m, axe x du canevas)
 * sur 6,5 m de long (axe y). Canevas 1024 × 512 → ≈ 1,2 cm par pixel dans les deux sens,
 * donc rien n'est étiré. Raccord sans couture dans le sens de la longueur.
 *  - bitume : grain de granulats aléatoire (pas de motif en treillis), marbrures douces,
 *    lignes de rive usées ;
 *  - pavés (Haute-Ville) : pavés de granit d'environ 24 × 17 cm, joints sombres.
 * L'usure (traces de pneus, rustines, fissures, poussière des bords) est ajoutée par le
 * shader de chaussée (road/potholes.ts), en coordonnées monde.
 */
export function createAsphaltTexture(baseHex: string, isCobble: boolean): THREE.CanvasTexture {
  const key = `asphalt2:${baseHex}:${isCobble}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const W = 1024;
  const H = 512;
  const [canvas, ctx] = createCanvas(W, H);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, W, H);
  let seed = isCobble ? 7771 : 1913;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Dessine en répétant verticalement (raccord le long de la route)
  const wrapY = (y: number, r: number, draw: (yy: number) => void) => {
    draw(y);
    if (y - r < 0) draw(y + H);
    if (y + r > H) draw(y - H);
  };

  if (isCobble) {
    // Pavés de granit : rangées décalées, teintes variées, arêtes usées
    const cw = 20;
    const rh = 14;
    const rows = Math.round(H / rh);
    const rowH = H / rows;
    for (let r = 0; r < rows; r++) {
      const shift = (r % 2) * cw * 0.5 + (rnd() - 0.5) * 4;
      for (let x = -cw + shift; x < W + cw; x += cw * (0.8 + rnd() * 0.45)) {
        const w = cw * (0.78 + rnd() * 0.4);
        const shade = 58 + Math.floor(rnd() * 46);
        const warm = Math.floor(rnd() * 9);
        ctx.fillStyle = `rgb(${shade + warm}, ${shade + 2}, ${shade + 4 - Math.floor(warm / 2)})`;
        ctx.beginPath();
        ctx.roundRect(x + 1.5, r * rowH + 1.5, w - 3, rowH - 3, 3);
        ctx.fill();
        // Face polie claire au centre, arêtes plus sombres
        ctx.fillStyle = `rgba(255,255,255,${0.05 + rnd() * 0.07})`;
        ctx.fillRect(x + 4, r * rowH + 4, w - 8, rowH - 8);
      }
    }
    // Terre et mousse dans les joints, taches
    for (let i = 0; i < 900; i++) {
      const x = rnd() * W;
      const y = rnd() * H;
      const r = 6 + rnd() * 26;
      const dark = rnd() < 0.6;
      wrapY(y, r, (yy) => {
        const g = ctx.createRadialGradient(x, yy, 0, x, yy, r);
        g.addColorStop(0, dark ? 'rgba(20,16,12,0.16)' : 'rgba(150,120,90,0.08)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - r, yy - r, r * 2, r * 2);
      });
    }
  } else {
    // Marbrures : bitume plus ou moins lessivé
    for (let i = 0; i < 260; i++) {
      const x = rnd() * W;
      const y = rnd() * H;
      const r = 30 + rnd() * 120;
      const light = rnd() < 0.5;
      const a = 0.025 + rnd() * 0.05;
      wrapY(y, r, (yy) => {
        const g = ctx.createRadialGradient(x, yy, 0, x, yy, r);
        g.addColorStop(0, light ? `rgba(170,165,155,${a})` : `rgba(8,8,10,${a * 1.4})`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - r, yy - r, r * 2, r * 2);
      });
    }
    // Granulats : gravillons clairs (granit, quartz), sombres et quelques roux
    for (let i = 0; i < 52000; i++) {
      const x = rnd() * W;
      const y = rnd() * H;
      const k = rnd();
      const s = rnd() < 0.86 ? 1 : rnd() < 0.85 ? 2 : 3;
      if (k < 0.5) {
        const v = 140 + Math.floor(rnd() * 80);
        ctx.fillStyle = `rgba(${v},${v - 4},${v - 10},${0.05 + rnd() * 0.11})`;
      } else if (k < 0.9) {
        ctx.fillStyle = `rgba(0,0,0,${0.1 + rnd() * 0.25})`;
      } else {
        ctx.fillStyle = `rgba(150,96,64,${0.08 + rnd() * 0.12})`;
      }
      ctx.fillRect(Math.floor(x), Math.floor(y), s, s);
    }
    // Lignes de rive (à ≈ 0,6 m des bords), effacées par endroits
    for (const x0 of [50, W - 50 - 11]) {
      for (let y = 0; y < H; y += 4) {
        const wear = 0.5 + 0.5 * Math.sin(y * 0.021 + x0) * Math.sin(y * 0.057 + 1.3);
        const a = Math.max(0, 0.42 * wear + (rnd() - 0.5) * 0.18);
        ctx.fillStyle = `rgba(236,232,222,${a.toFixed(3)})`;
        ctx.fillRect(x0 + (rnd() - 0.5) * 1.5, y, 11, 4);
      }
    }
  }

  const tex = finalizeTexture(canvas, 1, 1);
  tex.userData.relief = isCobble ? 1.4 : 0.55; // normal map générée par render/surfaceDetail
  textureCache.set(key, tex);
  return tex;
}

/**
 * Red Malagasy Laterite soil ("Tany Mena") with earthy terracotta striations & grass tufts.
 */
export function createLateriteTexture(baseHex: string): THREE.CanvasTexture {
  const key = `laterite2:${baseHex}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  // Sol de latérite naturel (tuile de 8 m) : grain fin, taches douces, gravillons, fissures,
  // quelques touffes sèches. Tirages aléatoires reproductibles, raccord sans couture.
  const S = 512;
  const [canvas, ctx] = createCanvas(S, S);
  const rnd = seededRandom(0x1a7e5);
  const [br, bg, bb] = hexRgb(baseHex);
  const soil: [number, number, number] = [
    Math.round(br * 0.72 + 196 * 0.28),
    Math.round(bg * 0.72 + 128 * 0.28),
    Math.round(bb * 0.72 + 92 * 0.28)
  ];
  ctx.fillStyle = `rgb(${soil[0]},${soil[1]},${soil[2]})`;
  ctx.fillRect(0, 0, S, S);

  const tones = [
    [112, 46, 30],
    [206, 142, 100],
    [188, 104, 52],
    [150, 70, 44],
    [168, 120, 90]
  ];
  softBlots(ctx, S, rnd, 70, 40, 120, 0.07, 0.15, tones);
  softBlots(ctx, S, rnd, 320, 6, 24, 0.08, 0.16, tones);

  // Fissures de séchage
  ctx.lineCap = 'round';
  for (let i = 0; i < 46; i++) {
    let x = rnd() * S;
    let y = rnd() * S;
    let a = rnd() * Math.PI * 2;
    ctx.strokeStyle = `rgba(70,30,20,${0.16 + rnd() * 0.16})`;
    ctx.lineWidth = 0.6 + rnd() * 0.7;
    const n = 5 + Math.floor(rnd() * 9);
    for (let k = 0; k < n; k++) {
      const nx = x + Math.cos(a) * (3 + rnd() * 5);
      const ny = y + Math.sin(a) * (3 + rnd() * 5);
      const x0 = x;
      const y0 = y;
      wrapDraw(S, Math.max(x0, nx), Math.max(y0, ny), 12, (ox, oy) => {
        ctx.beginPath();
        ctx.moveTo(x0 + ox, y0 + oy);
        ctx.lineTo(nx + ox, ny + oy);
        ctx.stroke();
      });
      x = nx;
      y = ny;
      a += (rnd() - 0.5) * 1.1;
    }
  }

  // Gravillons et cailloux (avec leur petite ombre)
  for (let i = 0; i < 950; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 0.7 + rnd() * rnd() * 2.6;
    const t = rnd();
    const col = t < 0.45 ? '206,186,160' : t < 0.8 ? '92,52,38' : '232,226,214';
    wrapDraw(S, x, y, r + 2, (ox, oy) => {
      ctx.fillStyle = 'rgba(40,20,12,0.28)';
      ctx.beginPath();
      ctx.ellipse(x + ox + 0.7, y + oy + 0.8, r, r * 0.75, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(${col},0.75)`;
      ctx.beginPath();
      ctx.ellipse(x + ox, y + oy, r, r * 0.75, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // Rares touffes d'herbe sèche
  grassTufts(ctx, S, rnd, 55, [
    [150, 140, 70],
    [120, 118, 58],
    [170, 150, 90]
  ], 0.6);

  grain(ctx, S, rnd, 11);

  const tex = finalizeTexture(canvas, 1, 1);
  tex.name = 'laterite';
  tex.userData.relief = 0.55;
  textureCache.set(key, tex);
  return tex;
}

/**
 * Herbe rase des Hautes Terres (tuile de 8 m) : brins courts de verts et de jaunes,
 * trous de terre, quelques fleurs. Mélangée à la latérite par le shader du terrain.
 */
export function createGrassTexture(): THREE.CanvasTexture {
  const key = 'grass:hautes-terres';
  const cached = textureCache.get(key);
  if (cached) return cached;
  const S = 512;
  const [canvas, ctx] = createCanvas(S, S);
  const rnd = seededRandom(0x9a55);
  ctx.fillStyle = 'rgb(92,106,54)';
  ctx.fillRect(0, 0, S, S);
  softBlots(ctx, S, rnd, 60, 30, 110, 0.1, 0.2, [
    [62, 82, 38],
    [148, 142, 78],
    [118, 102, 62],
    [76, 98, 46]
  ]);
  // Trous de terre entre les touffes
  for (let i = 0; i < 360; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 0.8 + rnd() * 2.2;
    wrapDraw(S, x, y, r, (ox, oy) => {
      ctx.fillStyle = `rgba(96,68,44,${0.25 + rnd() * 0.2})`;
      ctx.beginPath();
      ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  grassTufts(ctx, S, rnd, 1500, [
    [74, 98, 40],
    [98, 122, 52],
    [124, 140, 64],
    [150, 148, 80],
    [60, 80, 34],
    [110, 112, 56]
  ], 0.55);
  // Petites fleurs (trèfle, pissenlit, lantanas)
  for (let i = 0; i < 140; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const t = rnd();
    const col = t < 0.5 ? '238,232,214' : t < 0.8 ? '226,196,70' : '176,120,190';
    wrapDraw(S, x, y, 2, (ox, oy) => {
      ctx.fillStyle = `rgba(${col},0.85)`;
      ctx.fillRect(x + ox, y + oy, 1.4, 1.4);
    });
  }
  grain(ctx, S, rnd, 9);
  const tex = finalizeTexture(canvas, 1, 1);
  tex.name = 'grass';
  textureCache.set(key, tex);
  return tex;
}

function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** Générateur pseudo-aléatoire reproductible (mulberry32) */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Appelle draw pour chaque copie décalée de ±S qui touche la tuile (raccord sans couture) */
function wrapDraw(S: number, x: number, y: number, r: number, draw: (ox: number, oy: number) => void) {
  for (const ox of [-S, 0, S]) {
    if (x + ox + r < 0 || x + ox - r > S) continue;
    for (const oy of [-S, 0, S]) {
      if (y + oy + r < 0 || y + oy - r > S) continue;
      draw(ox, oy);
    }
  }
}

function softBlots(
  ctx: CanvasRenderingContext2D,
  S: number,
  rnd: () => number,
  count: number,
  rMin: number,
  rMax: number,
  aMin: number,
  aMax: number,
  tones: number[][]
) {
  for (let i = 0; i < count; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = rMin + rnd() * (rMax - rMin);
    const c = tones[Math.floor(rnd() * tones.length)];
    const a = aMin + rnd() * (aMax - aMin);
    wrapDraw(S, x, y, r, (ox, oy) => {
      const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      g.addColorStop(0, `rgba(${c[0]},${c[1]},${c[2]},${a})`);
      g.addColorStop(1, `rgba(${c[0]},${c[1]},${c[2]},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    });
  }
}

/** Touffes de brins courts (vue de dessus : traits orientés au hasard autour d'un pied) */
function grassTufts(ctx: CanvasRenderingContext2D, S: number, rnd: () => number, count: number, tones: number[][], alpha: number) {
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const blades = 4 + Math.floor(rnd() * 6);
    const c = tones[Math.floor(rnd() * tones.length)];
    const shade = 0.85 + rnd() * 0.3;
    wrapDraw(S, x, y, 10, (ox, oy) => {
      ctx.strokeStyle = `rgba(${Math.round(c[0] * shade)},${Math.round(c[1] * shade)},${Math.round(c[2] * shade)},${alpha})`;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      for (let b = 0; b < blades; b++) {
        const a = rnd() * Math.PI * 2;
        const l = 2.5 + rnd() * 6;
        ctx.moveTo(x + ox, y + oy);
        ctx.lineTo(x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l);
      }
      ctx.stroke();
    });
  }
}

/** Grain fin pixel par pixel (luminance ± amp) */
function grain(ctx: CanvasRenderingContext2D, S: number, rnd: () => number, amp: number) {
  const img = ctx.getImageData(0, 0, S, S);
  const px = img.data;
  for (let i = 0; i < px.length; i += 4) {
    const n = (rnd() - 0.5) * 2 * amp;
    px[i] = Math.max(0, Math.min(255, px[i] + n));
    px[i + 1] = Math.max(0, Math.min(255, px[i + 1] + n));
    px[i + 2] = Math.max(0, Math.min(255, px[i + 2] + n * 0.9));
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * Terracotta brick facade texture for Trano Gasy & Analakely Arcades.
 * `contrast` < 1 : teintes plus unies (pierre de taille des monuments).
 */
export function createBrickTexture(baseHex: string, contrast = 1): THREE.CanvasTexture {
  const key = `brick:${baseHex}:${contrast}`;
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
      const alpha = ((r * 13 + c * 29) % 10) * 0.025 * contrast;
      ctx.fillStyle = (r + c) % 2 === 0 ? `rgba(0,0,0,${alpha})` : `rgba(255,210,170,${alpha})`;
      ctx.fillRect(c * bw + off + 1, r * bh + 1, bw - 2, bh - 2);
    }
    ctx.fillStyle = 'rgba(235, 215, 195, 0.22)';
    ctx.fillRect(0, r * bh, 256, 1.2);
  }

  const tex = finalizeTexture(canvas, 2, 2);
  tex.userData.relief = 1.2;
  textureCache.set(key, tex);
  return tex;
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
  tex.userData.relief = 1.3;
  textureCache.set(key, tex);
  return tex;
}

/**
 * Eau calme dont les rides dérivent ; `repeatX` × `repeatY` = répétitions de la tuile dans les UV.
 * Reflet réduit : au ras de l'eau, on voit en vrai les collines, pas le ciel clair.
 */
export function createWaterMaterial(color: number, repeatX: number, repeatY: number): THREE.MeshPhysicalMaterial {
  // Rides de brise : seize longueurs d'onde, en éventail autour du vent, pour que la tuile ne se voie pas
  const normalMap = rippleNormalTexture(
    Array.from({ length: 16 }, (_, i) => {
      const k = 6 + i;
      const a = 0.9 + 1.1 * Math.sin(i * 2.4);
      return [Math.round(k * Math.cos(a)), Math.round(k * Math.sin(a)), i * i, 1.3 / k];
    })
  );
  normalMap.repeat.set(repeatX, repeatY);
  const mat = new THREE.MeshPhysicalMaterial({ color, normalMap, normalScale: new THREE.Vector2(0.5, 0.5), roughness: 0.2, specularIntensity: 0.65 });
  mat.userData.noWeathering = true;
  mat.onBeforeRender = () => {
    const t = performance.now() / 1000;
    normalMap.offset.set((t * 0.012) % 1, (t * 0.007) % 1);
  };
  return mat;
}

/**
 * Emerald terraced rice paddy texture ("Tanimbary").
 */
export function createRicePaddyTexture(): THREE.CanvasTexture {
  const key = 'rice-paddy';
  const cached = textureCache.get(key);
  if (cached) return cached;

  // Rangs de riz repiqués sur une eau boueuse ; la teinte vient de la couleur de la parcelle
  const [canvas, ctx] = createCanvas(256, 256);
  ctx.fillStyle = '#75806a';
  ctx.fillRect(0, 0, 256, 256);
  const rnd = seededRandom(0x51ce);
  for (let x = 8; x < 256; x += 16) {
    for (let y = 0; y < 256; y += 5) {
      const l = 150 + rnd() * 90;
      ctx.strokeStyle = `rgb(${l * 0.78},${l},${l * 0.5})`;
      ctx.lineWidth = 1.6 + rnd();
      ctx.beginPath();
      ctx.moveTo(x + (rnd() - 0.5) * 3, y);
      ctx.lineTo(x + (rnd() - 0.5) * 13, y - 4 - rnd() * 7);
      ctx.stroke();
    }
  }

  const tex = finalizeTexture(canvas, 3, 6);
  tex.userData.relief = 0.4;
  textureCache.set(key, tex);
  return tex;
}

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
      bottomColor: { value: botColor }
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
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y;
        vec3 col = mix(bottomColor, midColor, smoothstep(-0.04, 0.22, h));
        col = mix(col, topColor, smoothstep(0.18, 0.72, h));
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });

  return new THREE.Mesh(geo, mat);
}

/** Bouffée de fumée : disque doux irrégulier (alpha), teinté par le SpriteMaterial */
export function createPuffTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const blob = (x: number, y: number, r: number, a: number) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.55, `rgba(255,255,255,${a * 0.45})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  };
  blob(64, 64, 60, 0.75);
  for (let i = 0; i < 9; i++) {
    const ang = (i / 9) * Math.PI * 2 + (i % 3) * 0.4;
    const d = 14 + (i % 4) * 5;
    blob(64 + Math.cos(ang) * d, 64 + Math.sin(ang) * d, 26 + (i % 3) * 6, 0.32);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
