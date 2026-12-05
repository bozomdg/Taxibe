import * as THREE from 'three';

/**
 * Procedural Canvas Textures for authentic Madagascar surfaces, signage, and sky.
 * Cached per parameter signature to keep memory low and WebGL fast.
 */

const textureCache = new Map<string, THREE.CanvasTexture>();
const canvasCache = new Map<string, HTMLCanvasElement>();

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

/**
 * Dérive une normal map (tangent space) d'un canvas couleur via Sobel sur la luminance.
 * Linear (NoColorSpace) — à utiliser comme material.normalMap.
 */
function createNormalMapFromCanvas(
  source: HTMLCanvasElement,
  strength = 1.15,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const w = source.width;
  const h = source.height;
  const srcData = source.getContext('2d')!.getImageData(0, 0, w, h).data;
  const [out, outCtx] = createCanvas(w, h);
  const outImg = outCtx.createImageData(w, h);
  const outData = outImg.data;

  const lum = (x: number, y: number): number => {
    const xi = ((x % w) + w) % w;
    const yi = ((y % h) + h) % h;
    const i = (yi * w + xi) * 4;
    return (srcData[i] * 0.299 + srcData[i + 1] * 0.587 + srcData[i + 2] * 0.114) / 255;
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
  repeatY: number
): THREE.CanvasTexture {
  const cached = textureCache.get(cacheKey);
  if (cached) return cached;
  const tex = createNormalMapFromCanvas(sourceCanvas, strength, repeatX, repeatY);
  textureCache.set(cacheKey, tex);
  return tex;
}

/**
 * Worn Malagasy asphalt with aggregate grain, tar repair patches ("rustines"),
 * granite cobbles ("pavés") for Haute-Ville, and dusty laterite shoulder edges.
 */
export function createAsphaltTexture(baseHex: string, isCobble: boolean): THREE.CanvasTexture {
  const key = `asphalt:${baseHex}:${isCobble}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createCanvas(512, 512);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);

  if (isCobble) {
    // Antananarivo Haute-Ville granite sett ("pavés") pattern
    const rows = 16;
    const cols = 14;
    const cellH = 512 / rows;
    const cellW = 512 / cols;

    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (cellW * 0.5);
      for (let c = -1; c <= cols; c++) {
        const x = c * cellW + offset;
        const y = r * cellH;
        const shade = 54 + ((r * 37 + c * 73) % 36);
        const warm = (r + c) % 3 === 0 ? 10 : 2;
        ctx.fillStyle = `rgb(${shade + warm}, ${shade + 3}, ${shade + 7})`;
        ctx.fillRect(x + 2, y + 2, cellW - 4, cellH - 4);
        ctx.strokeStyle = 'rgba(20, 14, 12, 0.58)';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1.5, y + 1.5, cellW - 3, cellH - 3);
      }
    }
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
  return tex;
}

/** Normal map dérivée de l'asphalte/pavés (même repeat que la map couleur). */
export function createAsphaltNormalTexture(baseHex: string, isCobble: boolean): THREE.CanvasTexture {
  const key = `asphalt:${baseHex}:${isCobble}`;
  createAsphaltTexture(baseHex, isCobble);
  const canvas = canvasCache.get(key);
  if (!canvas) throw new Error('asphalt canvas missing');
  return getOrCreateNormal(`n:${key}`, canvas, isCobble ? 1.45 : 1.1, 1, 1);
}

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
    'rgba(185, 62, 32, 0.35)',
    'rgba(122, 42, 24, 0.32)',
    'rgba(214, 118, 58, 0.25)',
    'rgba(86, 112, 46, 0.22)'
  ];

  for (let i = 0; i < 420; i++) {
    const x = (i * 131) % 512;
    const y = (i * 197) % 512;
    const rx = 12 + (i % 34);
    const ry = 8 + ((i * 7) % 24);
    ctx.fillStyle = palette[i % palette.length];
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, (i % 6) * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let i = 0; i < 4000; i++) {
    const x = (i * 71) % 512;
    const y = (i * 163) % 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.12)' : 'rgba(255,220,180,0.08)';
    ctx.fillRect(x, y, 2, 2);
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