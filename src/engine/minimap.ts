/**
 * Mini-carte ronde du HUD (phase 3), tournée vers l'avant du taxi-be comme un radar : la ligne, les
 * ruelles et leur placette, les arrêts, la maison, les pompes, les garages, les épiceries, l'itinéraire
 * et la destination (ramenée au bord quand elle est hors de portée). Dessin 2D seul, sans état.
 */

export type PoiKind = 'stop' | 'home' | 'pump' | 'garage' | 'shop';

export interface MinimapData {
  /** axe de la ligne, un point tous les `step` m de z à partir de z = 0 */
  line: { x: number; z: number }[];
  step: number;
  /** ruelles : de l'embouchure au centre de la placette, demi-largeur et rayon de la placette (m) */
  streets: { from: { x: number; z: number }; to: { x: number; z: number }; half: number; r: number }[];
  pois: { x: number; z: number; kind: PoiKind }[];
  /** couleur de la ligne (arrêts) */
  lineColor: string;
}

const RANGE = 170;
const POI_STYLE: Record<Exclude<PoiKind, 'stop' | 'home'>, { fill: string; letter: string }> = {
  pump: { fill: '#C8452F', letter: 'P' },
  garage: { fill: '#3F6E8C', letter: 'G' },
  shop: { fill: '#D9A22B', letter: 'É' }
};

export function drawMinimap(
  cv: HTMLCanvasElement,
  data: MinimapData,
  bus: { x: number; z: number; yaw: number },
  route: { x: number; z: number }[] | null,
  target: { x: number; z: number } | null
): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const css = cv.clientWidth || 148;
  const size = Math.round(css * dpr);
  if (cv.width !== size || cv.height !== size) {
    cv.width = size;
    cv.height = size;
  }
  const c = cv.getContext('2d');
  if (!c) return;
  const half = size / 2;
  const k = (half - 4 * dpr) / RANGE;
  const sin = Math.sin(bus.yaw);
  const cos = Math.cos(bus.yaw);
  // avant du taxi-be vers le haut ; sa gauche (cos, -sin) vers la gauche de l'écran
  const px = (x: number, z: number) => {
    const dx = x - bus.x;
    const dz = z - bus.z;
    return [half + (dz * sin - dx * cos) * k, half - (dx * sin + dz * cos) * k] as const;
  };

  c.clearRect(0, 0, size, size);
  c.save();
  c.beginPath();
  c.arc(half, half, half - dpr, 0, Math.PI * 2);
  c.clip();
  c.fillStyle = 'rgba(34, 24, 18, 0.84)';
  c.fillRect(0, 0, size, size);
  c.lineCap = 'round';
  c.lineJoin = 'round';

  // rues : un bord sombre puis la chaussée claire
  const roads = (width: number, style: string) => {
    c.strokeStyle = style;
    c.fillStyle = style;
    c.lineWidth = Math.max(2 * dpr, width);
    const i0 = Math.max(0, Math.floor((bus.z - RANGE * 1.6) / data.step));
    const i1 = Math.min(data.line.length - 1, Math.ceil((bus.z + RANGE * 1.6) / data.step));
    c.beginPath();
    for (let i = i0; i <= i1; i++) {
      const [x, y] = px(data.line[i].x, data.line[i].z);
      if (i === i0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.stroke();
    for (const st of data.streets) {
      c.lineWidth = Math.max(1.6 * dpr, width * (st.half / 6.2));
      c.beginPath();
      c.moveTo(...px(st.from.x, st.from.z));
      c.lineTo(...px(st.to.x, st.to.z));
      c.stroke();
      c.beginPath();
      c.arc(...px(st.to.x, st.to.z), st.r * k + (width - 12.4 * k) / 2, 0, Math.PI * 2);
      c.fill();
    }
  };
  roads(12.4 * k + 2.5 * dpr, '#120c08');
  roads(12.4 * k, '#E9DDC8');

  if (route && route.length > 1) {
    c.strokeStyle = '#F4A236';
    c.lineWidth = 2.6 * dpr;
    c.beginPath();
    route.forEach((p, i) => (i ? c.lineTo(...px(p.x, p.z)) : c.moveTo(...px(p.x, p.z))));
    c.stroke();
  }

  c.font = `700 ${Math.round(8.5 * dpr)}px system-ui, sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (const p of data.pois) {
    const [x, y] = px(p.x, p.z);
    if (Math.hypot(x - half, y - half) > half - 6 * dpr) continue;
    c.lineWidth = 1.5 * dpr;
    c.strokeStyle = '#120c08';
    if (p.kind === 'stop') {
      const r = 3.6 * dpr;
      c.fillStyle = data.lineColor;
      c.fillRect(x - r, y - r, r * 2, r * 2);
      c.strokeRect(x - r, y - r, r * 2, r * 2);
    } else if (p.kind === 'home') {
      const r = 5 * dpr;
      c.fillStyle = '#7FD69B';
      c.beginPath();
      c.moveTo(x, y - r);
      c.lineTo(x + r, y);
      c.lineTo(x + r * 0.7, y);
      c.lineTo(x + r * 0.7, y + r * 0.8);
      c.lineTo(x - r * 0.7, y + r * 0.8);
      c.lineTo(x - r * 0.7, y);
      c.lineTo(x - r, y);
      c.closePath();
      c.fill();
      c.stroke();
    } else {
      const s = POI_STYLE[p.kind];
      c.fillStyle = s.fill;
      c.beginPath();
      c.arc(x, y, 5.2 * dpr, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      c.fillStyle = '#FFF8EC';
      c.fillText(s.letter, x, y + 0.5 * dpr);
    }
  }

  if (target) {
    let [x, y] = px(target.x, target.z);
    const d = Math.hypot(x - half, y - half);
    const rim = half - 9 * dpr;
    if (d > rim) {
      x = half + ((x - half) / d) * rim;
      y = half + ((y - half) / d) * rim;
    }
    const r = 6 * dpr;
    c.fillStyle = '#F4A236';
    c.strokeStyle = '#120c08';
    c.lineWidth = 1.8 * dpr;
    c.beginPath();
    c.moveTo(x, y - r);
    c.lineTo(x + r, y);
    c.lineTo(x, y + r);
    c.lineTo(x - r, y);
    c.closePath();
    c.fill();
    c.stroke();
  }

  // le taxi-be au centre, pointe vers l'avant
  const t = 7 * dpr;
  c.fillStyle = '#FFF8EC';
  c.strokeStyle = '#120c08';
  c.lineWidth = 2 * dpr;
  c.beginPath();
  c.moveTo(half, half - t);
  c.lineTo(half + t * 0.68, half + t * 0.72);
  c.lineTo(half, half + t * 0.36);
  c.lineTo(half - t * 0.68, half + t * 0.72);
  c.closePath();
  c.fill();
  c.stroke();
  c.restore();

  c.lineWidth = 2 * dpr;
  c.strokeStyle = 'rgba(244, 237, 225, 0.55)';
  c.beginPath();
  c.arc(half, half, half - dpr * 1.5, 0, Math.PI * 2);
  c.stroke();
}
