import * as THREE from 'three';
import { makeRng } from './geometryUtils';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function toTexture(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Force du relief pour la normal map générée par render/surfaceDetail */
function withRelief(t: THREE.CanvasTexture, relief: number): THREE.CanvasTexture {
  t.userData.relief = relief;
  return t;
}

function speckle(ctx: CanvasRenderingContext2D, w: number, h: number, count: number, seed: number, alpha = 0.12) {
  const rng = makeRng(seed);
  for (let i = 0; i < count; i++) {
    const v = rng() > 0.5 ? 255 : 0;
    ctx.fillStyle = `rgba(${v},${v},${v},${alpha * rng()})`;
    const s = 1 + Math.floor(rng() * 2);
    ctx.fillRect(Math.floor(rng() * w), Math.floor(rng() * h), s, s);
  }
}

/**
 * Une travée de façade (3,2 m × 3 m) : mur blanc teinté par la couleur du bâtiment,
 * fenêtre à volets et bandeau d'étage.
 */
export function createFacadeTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(128, 128);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 128, 128);
  speckle(ctx, 128, 128, 900, 3, 0.1);
  // Salissures de pluie sous la fenêtre
  const grad = ctx.createLinearGradient(0, 96, 0, 128);
  grad.addColorStop(0, 'rgba(60,45,35,0.18)');
  grad.addColorStop(1, 'rgba(60,45,35,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(40, 96, 48, 32);
  // Bandeau d'étage
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.fillRect(0, 122, 128, 6);
  // Volets bois
  ctx.fillStyle = '#6b4a32';
  ctx.fillRect(26, 30, 12, 60);
  ctx.fillRect(90, 30, 12, 60);
  // Encadrement + vitre
  ctx.fillStyle = '#efe9df';
  ctx.fillRect(36, 26, 56, 68);
  ctx.fillStyle = '#2f3b46';
  ctx.fillRect(41, 31, 46, 58);
  ctx.fillStyle = 'rgba(160,190,215,0.35)';
  ctx.fillRect(43, 33, 18, 26);
  ctx.fillStyle = '#efe9df';
  ctx.fillRect(62, 31, 4, 58);
  ctx.fillRect(41, 58, 46, 3);
  // Appui de fenêtre
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(34, 94, 60, 4);
  return withRelief(toTexture(c), 0.35);
}

export function createAsphaltGrainTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(256, 256);
  ctx.fillStyle = '#56565a';
  ctx.fillRect(0, 0, 256, 256);
  const rng = makeRng(11);
  // Rustines de goudron et zones délavées (discrètes : elles se répètent tous les 7 m)
  for (let i = 0; i < 14; i++) {
    ctx.fillStyle = rng() > 0.5 ? 'rgba(30,30,32,0.13)' : 'rgba(140,135,125,0.09)';
    ctx.beginPath();
    ctx.ellipse(rng() * 256, rng() * 256, 10 + rng() * 34, 6 + rng() * 22, rng() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  speckle(ctx, 256, 256, 6000, 12, 0.22);
  // Fissures
  ctx.strokeStyle = 'rgba(20,20,20,0.45)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 7; i++) {
    let x = rng() * 256;
    let y = rng() * 256;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      x += (rng() - 0.5) * 30;
      y += (rng() - 0.5) * 30;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  return withRelief(toTexture(c), 0.8);
}

export function createCobbleTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(256, 256);
  ctx.fillStyle = '#4b4741';
  ctx.fillRect(0, 0, 256, 256);
  const rng = makeRng(21);
  const rows = 12;
  const cell = 256 / rows;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * cell * 0.5;
    for (let k = -1; k <= rows; k++) {
      const g = 105 + Math.floor(rng() * 45);
      ctx.fillStyle = `rgb(${g},${g - 6},${g - 14})`;
      const x = k * cell + off + 1.5;
      const y = r * cell + 1.5;
      ctx.beginPath();
      ctx.roundRect(x, y, cell - 3, cell - 3, 4);
      ctx.fill();
    }
  }
  speckle(ctx, 256, 256, 3000, 22, 0.18);
  return withRelief(toTexture(c), 1.4);
}

export function createLateriteGroundTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(256, 256);
  ctx.fillStyle = '#9a5636';
  ctx.fillRect(0, 0, 256, 256);
  const rng = makeRng(31);
  for (let i = 0; i < 160; i++) {
    const pal = ['rgba(170,82,45,0.35)', 'rgba(110,52,30,0.3)', 'rgba(196,120,70,0.25)', 'rgba(90,100,50,0.18)'];
    ctx.fillStyle = pal[i % pal.length];
    ctx.beginPath();
    ctx.ellipse(rng() * 256, rng() * 256, 6 + rng() * 26, 4 + rng() * 14, rng() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  // Ornières
  ctx.strokeStyle = 'rgba(80,38,20,0.35)';
  ctx.lineWidth = 7;
  [70, 186].forEach((x) => {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + 8, 80, x - 8, 170, x, 256);
    ctx.stroke();
  });
  speckle(ctx, 256, 256, 4000, 32, 0.2);
  return withRelief(toTexture(c), 0.7);
}

export function createPavingTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(128, 128);
  ctx.fillStyle = '#a49c90';
  ctx.fillRect(0, 0, 128, 128);
  const rng = makeRng(41);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const g = 150 + Math.floor(rng() * 30);
      ctx.fillStyle = `rgb(${g},${g - 6},${g - 16})`;
      ctx.fillRect(x * 32 + 1, y * 32 + 1, 30, 30);
    }
  }
  speckle(ctx, 128, 128, 1200, 42, 0.15);
  return withRelief(toTexture(c), 1.0);
}

/** Escaliers en granit : u en travers (0..1), v le long (≈ 7 marches par tuile) */
export function createStepsTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(64, 128);
  ctx.fillStyle = '#8a847b';
  ctx.fillRect(0, 0, 64, 128);
  const n = 7;
  for (let i = 0; i < n; i++) {
    const y = (i * 128) / n;
    ctx.fillStyle = '#a19a8f';
    ctx.fillRect(0, y, 64, 128 / n - 5);
    ctx.fillStyle = 'rgba(30,25,20,0.55)';
    ctx.fillRect(0, y + 128 / n - 5, 64, 5);
  }
  speckle(ctx, 64, 128, 600, 52, 0.15);
  return withRelief(toTexture(c), 1.4);
}

/** Voie ferrée : ballast, traverses et deux rails (u en travers, v le long) */
export function createRailTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(64, 128);
  ctx.fillStyle = '#6d655b';
  ctx.fillRect(0, 0, 64, 128);
  speckle(ctx, 64, 128, 1500, 61, 0.3);
  ctx.fillStyle = '#4a3626';
  for (let i = 0; i < 5; i++) ctx.fillRect(8, i * 25.6 + 6, 48, 9);
  ctx.fillStyle = '#b7b2aa';
  ctx.fillRect(18, 0, 3, 128);
  ctx.fillRect(43, 0, 3, 128);
  return withRelief(toTexture(c), 1.0);
}

/** Tirets blancs de l'axe central (période = 1 tuile) */
export function createDashTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(8, 64);
  ctx.clearRect(0, 0, 8, 64);
  ctx.fillStyle = 'rgba(240,236,225,0.92)';
  ctx.fillRect(0, 0, 8, 30);
  return toTexture(c);
}

/**
 * Grain du sol (gris neutre ≈ 0,5) répété en coordonnées monde par-dessus la texture peinte :
 * cailloux, herbes sèches et terre battue vus de près.
 */
export function createGroundDetailTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(256, 256);
  ctx.fillStyle = 'rgb(128,128,128)';
  ctx.fillRect(0, 0, 256, 256);
  const rng = makeRng(71);
  for (let i = 0; i < 220; i++) {
    const v = 95 + Math.floor(rng() * 70);
    ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
    ctx.beginPath();
    ctx.ellipse(rng() * 256, rng() * 256, 4 + rng() * 22, 3 + rng() * 14, rng() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  // Touffes d'herbe sèche
  for (let i = 0; i < 500; i++) {
    const x = rng() * 256;
    const y = rng() * 256;
    ctx.strokeStyle = `rgba(${150 + Math.floor(rng() * 40)},${150 + Math.floor(rng() * 40)},110,0.5)`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rng() - 0.5) * 6, y - 3 - rng() * 5);
    ctx.stroke();
  }
  speckle(ctx, 256, 256, 9000, 72, 0.3);
  return toTexture(c, false);
}

/** Panneau texte (nom de tunnel, etc.) */
export function createSignTexture(text: string): THREE.CanvasTexture {
  const [c, ctx] = canvas(512, 96);
  ctx.fillStyle = '#1f4b8f';
  ctx.fillRect(0, 0, 512, 96);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 5;
  ctx.strokeRect(6, 6, 500, 84);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 38px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let size = 38;
  while (ctx.measureText(text).width > 470 && size > 16) {
    size -= 2;
    ctx.font = `bold ${size}px sans-serif`;
  }
  ctx.fillText(text, 256, 50);
  const t = toTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
