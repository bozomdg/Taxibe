import * as THREE from 'three';
import type { SectorTerrain } from './sectors';
import { pointInFlatRing } from './geometryUtils';

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  return (
    0.5 *
    (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t2 * t)
  );
}

/**
 * Relief réel du secteur : la grille SRTM (40 m) est rééchantillonnée en bicubique sur une grille
 * fine. `heightAt` interpole sur exactement les mêmes triangles que le maillage affiché, pour que
 * roues, routes et bâtiments soient posés pile sur le sol visible.
 */
export class Terrain {
  readonly x0: number;
  readonly z0: number;
  readonly step: number;
  readonly cols: number;
  readonly rows: number;
  readonly width: number;
  readonly depth: number;
  readonly heights: Float32Array;

  constructor(src: SectorTerrain, fineStep: number, smoothPasses = 2) {
    let srcH = Float32Array.from(src.h, (v) => v / 10);
    // Le SRTM est un modèle de surface : en ville il contient le volume des immeubles et des
    // arbres. Un léger flou (≈ 50 m) efface ces bosses et garde les collines.
    for (let pass = 0; pass < smoothPasses; pass++) {
      const out = new Float32Array(srcH.length);
      for (let j = 0; j < src.rows; j++) {
        for (let i = 0; i < src.cols; i++) {
          let sum = 0;
          let cnt = 0;
          for (let dj = -1; dj <= 1; dj++) {
            for (let di = -1; di <= 1; di++) {
              const ii = i + di;
              const jj = j + dj;
              if (ii < 0 || jj < 0 || ii >= src.cols || jj >= src.rows) continue;
              sum += srcH[jj * src.cols + ii];
              cnt++;
            }
          }
          out[j * src.cols + i] = sum / cnt;
        }
      }
      srcH = out;
    }
    const sample = (x: number, z: number): number => {
      const gx = (x - src.x0) / src.step;
      const gz = (z - src.z0) / src.step;
      const i = Math.floor(gx);
      const j = Math.floor(gz);
      const fx = gx - i;
      const fz = gz - j;
      const at = (ii: number, jj: number) => {
        const ci = Math.min(src.cols - 1, Math.max(0, ii));
        const cj = Math.min(src.rows - 1, Math.max(0, jj));
        return srcH[cj * src.cols + ci];
      };
      const rowVals = [0, 0, 0, 0];
      for (let k = -1; k <= 2; k++) {
        rowVals[k + 1] = catmullRom(at(i - 1, j + k), at(i, j + k), at(i + 1, j + k), at(i + 2, j + k), fx);
      }
      return catmullRom(rowVals[0], rowVals[1], rowVals[2], rowVals[3], fz);
    };

    this.x0 = src.x0;
    this.z0 = src.z0;
    this.step = fineStep;
    const fullW = (src.cols - 1) * src.step;
    const fullD = (src.rows - 1) * src.step;
    this.cols = Math.floor(fullW / fineStep) + 1;
    this.rows = Math.floor(fullD / fineStep) + 1;
    this.width = (this.cols - 1) * fineStep;
    this.depth = (this.rows - 1) * fineStep;
    this.heights = new Float32Array(this.cols * this.rows);
    for (let j = 0; j < this.rows; j++) {
      for (let i = 0; i < this.cols; i++) {
        this.heights[j * this.cols + i] = Math.max(0, sample(this.x0 + i * fineStep, this.z0 + j * fineStep));
      }
    }
  }

  /** Altitude (m) au point (x, z), interpolée sur les triangles du maillage */
  heightAt(x: number, z: number): number {
    const gx = Math.min(this.cols - 1.0001, Math.max(0, (x - this.x0) / this.step));
    const gz = Math.min(this.rows - 1.0001, Math.max(0, (z - this.z0) / this.step));
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const fx = gx - i;
    const fz = gz - j;
    const c = this.cols;
    const h00 = this.heights[j * c + i];
    const h10 = this.heights[j * c + i + 1];
    const h01 = this.heights[(j + 1) * c + i];
    const h11 = this.heights[(j + 1) * c + i + 1];
    if (fx >= fz) return h00 + (h10 - h00) * fx + (h11 - h10) * fz;
    return h00 + (h11 - h01) * fx + (h01 - h00) * fz;
  }

  /**
   * Creuse le sol sous un plan d'eau et renvoie le niveau de l'eau.
   * Le niveau est pris sur les berges (quart le plus bas du contour).
   */
  carveWater(outer: number[], holes: number[][] = []): number {
    const shore: number[] = [];
    for (let k = 0; k < outer.length; k += 2) {
      const k2 = (k + 2) % outer.length;
      const ax = outer[k];
      const az = outer[k + 1];
      const bx = outer[k2];
      const bz = outer[k2 + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 5));
      for (let s = 0; s < n; s++) {
        const t = s / n;
        shore.push(this.heightAt(ax + (bx - ax) * t, az + (bz - az) * t));
      }
    }
    shore.sort((a, b) => a - b);
    const level = shore[Math.floor(shore.length * 0.25)] - 0.35;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let k = 0; k < outer.length; k += 2) {
      minX = Math.min(minX, outer[k]);
      maxX = Math.max(maxX, outer[k]);
      minZ = Math.min(minZ, outer[k + 1]);
      maxZ = Math.max(maxZ, outer[k + 1]);
    }
    const i0 = Math.max(0, Math.floor((minX - this.x0) / this.step));
    const i1 = Math.min(this.cols - 1, Math.ceil((maxX - this.x0) / this.step));
    const j0 = Math.max(0, Math.floor((minZ - this.z0) / this.step));
    const j1 = Math.min(this.rows - 1, Math.ceil((maxZ - this.z0) / this.step));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = this.x0 + i * this.step;
        const z = this.z0 + j * this.step;
        if (!pointInFlatRing(x, z, outer)) continue;
        if (holes.some((h) => pointInFlatRing(x, z, h))) continue;
        const idx = j * this.cols + i;
        this.heights[idx] = Math.min(this.heights[idx], level - 2.2);
      }
    }
    return level;
  }

  /** Maillage du sol ; les UV couvrent toute l'emprise (texture de sol peinte) */
  buildGeometry(): THREE.BufferGeometry {
    const { cols, rows } = this;
    const pos = new Float32Array(cols * rows * 3);
    const uv = new Float32Array(cols * rows * 2);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const idx = j * cols + i;
        pos[idx * 3] = this.x0 + i * this.step;
        pos[idx * 3 + 1] = this.heights[idx];
        pos[idx * 3 + 2] = this.z0 + j * this.step;
        uv[idx * 2] = i / (cols - 1);
        uv[idx * 2 + 1] = 1 - j / (rows - 1);
      }
    }
    const index = new Uint32Array((cols - 1) * (rows - 1) * 6);
    let p = 0;
    for (let j = 0; j < rows - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const a = j * cols + i;
        const b = a + 1;
        const d = a + cols;
        const c = d + 1;
        // Même découpage que heightAt : diagonale (i, j) → (i+1, j+1)
        index[p++] = a;
        index[p++] = c;
        index[p++] = b;
        index[p++] = a;
        index[p++] = d;
        index[p++] = c;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.computeVertexNormals();
    return geo;
  }
}
