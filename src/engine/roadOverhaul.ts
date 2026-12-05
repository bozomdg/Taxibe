import * as THREE from 'three';
import type { TaxibeLine } from '../data/madagascarData';
import type { RoadQuery } from './vehiclePhysics';
import type { TanaSectors } from './tanaGeo';
import { animatePersonWalk, createArticulatedPerson } from './malagasyCharacters';

const rnd = (n: number) => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
};

/**
 * Adoucit la route « dépliée » : garde le caractère des vrais virages GPS de tanaGeo
 * (pente × 0.3) + lacets sinueux, mais borne le cap à ~26° (tanh). Au-delà, le décor posé
 * en décalage X (arbres, maisons) finissait sur la chaussée (cap jusqu'à 56°).
 * Distances (z), arrêts, altitudes et secteurs restent identiques.
 */
export function shapeRoad(base: RoadQuery, line: TaxibeLine, L: number): RoadQuery {
    const seed = [...line.id].reduce((a, c) => a + c.charCodeAt(0), 0) % 17;
    const h = line.hilliness;
    const A = [18, 8, 2 + h * 4, 3 + h * 6];
    const W = [310, 137, 61, 84];
    const P = [seed * 0.7, 1 + seed * 0.3, 2.1 + seed * 0.5, seed * 1.1];
    const STEP = 2;
    const n = Math.ceil((L + 400) / STEP) + 2;
    const xs = new Array<number>(n);
    const ss = new Array<number>(n);
    let x = 0;
    for (let i = 0; i < n; i++) {
        const z = i * STEP;
        const weave = A.reduce((s, a, k) => s + (a / W[k]) * Math.cos(z / W[k] + P[k]), 0);
        const real = THREE.MathUtils.clamp(base.getRoadSlopeX(Math.min(z, L)) * 0.3, -0.25, 0.25);
        const s = 0.5 * Math.tanh((weave + real - x * 0.0015) / 0.5);
        xs[i] = x;
        ss[i] = s;
        x += s * STEP;
    }
    const at = (arr: number[], z: number) => {
        const p = THREE.MathUtils.clamp(z / STEP, 0, n - 2);
        const i = Math.floor(p);
        return arr[i] + (arr[i + 1] - arr[i]) * (p - i);
    };
    const slope = (z: number) => at(ss, z);
    return {
        getRoadX: (z) => at(xs, z),
        getRoadY: (z) => base.getRoadY(z),
        getRoadSlopeX: slope,
        getRoadCurvature: (z) => (Math.atan2(slope(z + 1.5), 1) - Math.atan2(slope(z - 1.5), 1)) / 3
    };
}

/**
 * Filet de sécurité : tout objet de la ville (groupe renvoyé par buildTanaCity)
 * qui empiète sur la chaussée + trottoirs est repoussé perpendiculairement à la route.
 */
export function clearRoadsideObjects(root: THREE.Object3D, road: RoadQuery, clear = 7.6) {
    const need = (x: number, z: number, half: number) => {
        let bz = z;
        let best = Infinity;
        for (let q = z - 70; q <= z + 70; q += 2) {
            const dd = Math.hypot(x - road.getRoadX(q), z - q);
            if (dd < best) {
                best = dd;
                bz = q;
            }
        }
        const m = road.getRoadSlopeX(bz);
        const len = Math.hypot(m, 1);
        const nx = 1 / len;
        const nz = -m / len;
        const s = (x - road.getRoadX(bz)) * nx + (z - bz) * nz;
        const want = clear + half;
        if (Math.abs(s) >= want) return null;
        const side = s >= 0 ? 1 : -1;
        return { dx: nx * side * (want - Math.abs(s)), dz: nz * side * (want - Math.abs(s)), s };
    };
    const box = new THREE.Box3();
    const size = new THREE.Vector3();
    const c = new THREE.Vector3();
    root.children.forEach((child) => {
        if ((child as THREE.InstancedMesh).isInstancedMesh) {
            const im = child as THREE.InstancedMesh;
            const m4 = new THREE.Matrix4();
            for (let i = 0; i < im.count; i++) {
                im.getMatrixAt(i, m4);
                const r = need(m4.elements[12], m4.elements[14], 4);
                if (!r) continue;
                m4.elements[12] += r.dx;
                m4.elements[14] += r.dz;
                im.setMatrixAt(i, m4);
            }
            im.instanceMatrix.needsUpdate = true;
            return;
        }
        box.setFromObject(child);
        if (box.isEmpty()) return;
        box.getSize(size);
        box.getCenter(c);
        if (size.x > 110 || size.z > 110) return;
        const r = need(c.x, c.z, Math.min(size.x, size.z) * 0.5);
        if (!r || (Math.abs(r.s) < 1.5 && size.x >= 12)) return;
        child.position.x += r.dx;
        child.position.z += r.dz;
    });
}

function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, rx = 1, ry = 1) {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    draw(cv.getContext('2d')!);
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 16;
    t.needsUpdate = true;
    return t;
}

/** Normal map dérivée d'un canvas local (Sobel sur la luminance). */
function canvasNormalTex(
    source: HTMLCanvasElement,
    rx = 1,
    ry = 1,
    strength = 1.2
): THREE.CanvasTexture {
    const w = source.width;
    const h = source.height;
    const src = source.getContext('2d')!.getImageData(0, 0, w, h).data;
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const octx = out.getContext('2d')!;
    const img = octx.createImageData(w, h);
    const d = img.data;
    const lum = (x: number, y: number) => {
        const xi = ((x % w) + w) % w;
        const yi = ((y % h) + h) % h;
        const i = (yi * w + xi) * 4;
        return (src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114) / 255;
    };
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const dx =
                (lum(x + 1, y - 1) + 2 * lum(x + 1, y) + lum(x + 1, y + 1)) -
                (lum(x - 1, y - 1) + 2 * lum(x - 1, y) + lum(x - 1, y + 1));
            const dy =
                (lum(x - 1, y + 1) + 2 * lum(x, y + 1) + lum(x + 1, y + 1)) -
                (lum(x - 1, y - 1) + 2 * lum(x, y - 1) + lum(x + 1, y - 1));
            let nx = -dx * strength;
            let ny = -dy * strength;
            const nz = 1;
            const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
            nx *= inv;
            ny *= inv;
            const i = (y * w + x) * 4;
            d[i] = Math.round((nx * 0.5 + 0.5) * 255);
            d[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
            d[i + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
            d[i + 3] = 255;
        }
    }
    octx.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(out);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.colorSpace = THREE.NoColorSpace;
    t.anisotropy = 16;
    t.needsUpdate = true;
    return t;
}

const SIGNS: [string, string][] = [
    ['HOTELY GASY', '#b91c1c'],
    ['MOFO GASY', '#d97706'],
    ['KOBA AKOHO', '#15803d'],
    ['VOANKAZO', '#be185d'],
    ['SALONY', '#1d4ed8'],
    ['PHARMACIE', '#047857']
];

export interface RoadOverhaul {
    update: (dt: number, playerZ: number) => void;
}

/** Environnement malgache : trottoirs, marquages, maisons de colline, eucalyptus, drapeaux, poteaux, kiosques, piétons. */
export function buildRoadOverhaul(
    scene: THREE.Scene,
    line: TaxibeLine,
    road: RoadQuery,
    L: number,
    stopZs: number[],
    sectors?: TanaSectors,
    potholes?: { xPos: number; zPos: number; radius: number }[]
): RoadOverhaul {
    const g = new THREE.Group();
    scene.add(g);
    const d = new THREE.Object3D();
    const yawAt = (z: number) => Math.atan2(road.getRoadSlopeX(z), 1);
    const at = (z: number, off: number, dy = 0) => {
        const m = road.getRoadSlopeX(z);
        const len = Math.hypot(m, 1);
        return new THREE.Vector3(road.getRoadX(z) + off / len, road.getRoadY(z) + dy, z - (m * off) / len);
    };
    const put = (im: THREE.InstancedMesh, i: number, p: THREE.Vector3, yaw: number, sx = 1, sy = 1, sz = 1, flat = false) => {
        d.position.copy(p);
        if (flat) d.rotation.set(-Math.PI / 2, 0, yaw);
        else d.rotation.set(0, yaw, 0);
        d.scale.set(sx, sy, sz);
        d.updateMatrix();
        im.setMatrixAt(i, d.matrix);
    };
    const nearStop = (z: number, r: number) => stopZs.some((s) => Math.abs(s - z) < r);
    const inTunnel = (z: number) => !!sectors && line.id === 'ligne-119' && z > sectors.tunnelStart - 30 && z < sectors.tunnelEnd + 30;

    const ribbon = (za: number, zb: number, o1: number, o2: number, dy: number, mat: THREE.Material) => {
        const pos: number[] = [];
        const uv: number[] = [];
        const idx: number[] = [];
        const n = Math.max(1, Math.ceil((zb - za) / 4));
        for (let i = 0; i <= n; i++) {
            const z = za + ((zb - za) * i) / n;
            const a = at(z, o1, dy);
            const b = at(z, o2, dy);
            pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
            uv.push(0, z / 3.5, 1, z / 3.5);
            if (i < n) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        const m = new THREE.Mesh(geo, mat);
        m.receiveShadow = true;
        g.add(m);
    };

    // 1. Trottoirs dallés des deux côtés
    const paveCanvas = document.createElement('canvas');
    paveCanvas.width = 128;
    paveCanvas.height = 128;
    {
        const c = paveCanvas.getContext('2d')!;
        c.fillStyle = '#b9b1a4';
        c.fillRect(0, 0, 128, 128);
        c.strokeStyle = 'rgba(60,52,44,0.45)';
        c.lineWidth = 2;
        for (let i = 0; i <= 128; i += 32) {
            c.strokeRect(i, 0, 1, 128);
            c.strokeRect(0, i, 128, 1);
        }
        for (let i = 0; i < 260; i++) {
            c.fillStyle = `rgba(${i % 2 ? '255,255,255' : '0,0,0'},0.05)`;
            c.fillRect((i * 37) % 128, (i * 91) % 128, 3, 3);
        }
    }
    const paveTex = new THREE.CanvasTexture(paveCanvas);
    paveTex.wrapS = paveTex.wrapT = THREE.RepeatWrapping;
    paveTex.colorSpace = THREE.SRGBColorSpace;
    paveTex.anisotropy = 16;
    paveTex.needsUpdate = true;
    const paveNormal = canvasNormalTex(paveCanvas, 1, 1, 1.35);
    const paveMat = new THREE.MeshStandardMaterial({
        map: paveTex,
        normalMap: paveNormal,
        normalScale: new THREE.Vector2(0.8, 0.8),
        roughness: 0.95,
        side: THREE.DoubleSide
    });
    ribbon(-120, L + 320, 9.9, 6.2, 0.16, paveMat);
    ribbon(-120, L + 320, -6.2, -9.9, 0.16, paveMat);

    // 2. Double ligne jaune continue dans les zones sinueuses
    const yellow = new THREE.MeshBasicMaterial({ color: 0xf2b705, side: THREE.DoubleSide });
    let runStart = -1;
    for (let z = 20; z <= L + 6; z += 6) {
        const on = z <= L && Math.abs(road.getRoadCurvature(z)) > 0.0018 && !nearStop(z, 30);
        if (on && runStart < 0) runStart = z;
        if (!on && runStart >= 0) {
            if (z - runStart >= 30) {
                ribbon(runStart, z, 0.3, 0.16, 0.08, yellow);
                ribbon(runStart, z, -0.16, -0.3, 0.08, yellow);
            }
            runStart = -1;
        }
    }

    // 3. Rustines de bitume, fissures et plaques d'égout
    const nPatch = Math.floor(L / 14);
    const patches = new THREE.InstancedMesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ color: 0x131318, transparent: true, opacity: 0.3 }),
        nPatch
    );
    const covers = new THREE.InstancedMesh(
        new THREE.CircleGeometry(0.45, 14),
        new THREE.MeshBasicMaterial({ color: 0x4a4d55 }),
        Math.floor(L / 55)
    );
    const nearHole = (z: number, off: number, pad: number) => {
        if (!potholes || potholes.length === 0) return false;
        const p = at(z, off);
        return potholes.some((ph) => {
            const hp = at(ph.zPos, ph.xPos);
            return Math.hypot(hp.x - p.x, hp.z - p.z) < ph.radius * 1.35 + pad;
        });
    };
    for (let i = 0; i < nPatch; i++) {
        const z = 30 + i * 14 + rnd(i) * 10;
        const off = (rnd(i * 3) - 0.5) * 9;
        const sx = 1 + rnd(i * 5) * 1.8;
        const sz = 1 + rnd(i * 7) * 1.2;
        // Pas de rustine qui flotte au-dessus d'un creux de lavaka.
        const hidden = nearHole(z, off, Math.max(sx, sz) * 0.5);
        put(patches, i, at(z, off, 0.12), yawAt(z), hidden ? 0.0001 : sx, hidden ? 0.0001 : sz, 1, true);
    }
    for (let i = 0; i < covers.count; i++) {
        const z = 40 + i * 55 + rnd(i * 9) * 20;
        const off = (i % 2 ? 1 : -1) * 2.7;
        const hidden = nearHole(z, off, 0.5);
        put(covers, i, at(z, off, 0.13), 0, hidden ? 0.0001 : 1, hidden ? 0.0001 : 1, 1, true);
    }
    g.add(patches, covers);

    // 4. Poteaux électriques + câbles
    const poleZ: number[] = [];
    for (let z = 25; z < L + 40; z += 52) if (!inTunnel(z)) poleZ.push(z);
    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.1, 0.15, 8.6, 6), new THREE.MeshStandardMaterial({ color: 0x6b5a48, roughness: 0.9 }), poleZ.length);
    const cables: number[] = [];
    const pts: THREE.Vector3[] = [];
    poleZ.forEach((z, i) => {
        const p = at(z, 10.3);
        put(poles, i, new THREE.Vector3(p.x, p.y + 4.3, p.z), 0);
        pts.push(p);
    });
    for (let i = 0; i < pts.length - 1; i++) {
        [8.2, 7.7, 7.2].forEach((hh, w) => {
            for (let s = 0; s < 6; s++) {
                const t0 = s / 6;
                const t1 = (s + 1) / 6;
                const f = (t: number) => new THREE.Vector3().lerpVectors(pts[i], pts[i + 1], t).add(new THREE.Vector3(w * 0.25, hh - Math.sin(Math.PI * t) * 0.9, 0));
                const a = f(t0);
                const b = f(t1);
                cables.push(a.x, a.y, a.z, b.x, b.y, b.z);
            }
        });
    }
    const cableGeo = new THREE.BufferGeometry();
    cableGeo.setAttribute('position', new THREE.Float32BufferAttribute(cables, 3));
    g.add(poles, new THREE.LineSegments(cableGeo, new THREE.LineBasicMaterial({ color: 0x1f2937 })));

    // 5. Guirlandes de drapeaux malgaches (blanc / rouge / vert)
    const flagZ: number[] = [];
    for (let z = 170; z < L - 60; z += 240) if (!nearStop(z, 45) && !inTunnel(z)) flagZ.push(z);
    const FL = 13;
    const flags = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.5, 0.62), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), flagZ.length * FL);
    const fPoles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.1, 6.8, 6), new THREE.MeshStandardMaterial({ color: 0xe5e7eb }), flagZ.length * 2);
    const fc = [0xf8f8f2, 0xfc3d32, 0x007e3a];
    flagZ.forEach((z, i) => {
        const a = at(z, 9.2, 6.4);
        const b = at(z, -9.2, 6.4);
        put(fPoles, i * 2, at(z, 9.2, 3.4), 0);
        put(fPoles, i * 2 + 1, at(z, -9.2, 3.4), 0);
        for (let k = 0; k < FL; k++) {
            const t = (k + 0.5) / FL;
            const p = new THREE.Vector3().lerpVectors(a, b, t);
            p.y -= Math.sin(Math.PI * t) * 0.9 + 0.35;
            put(flags, i * FL + k, p, yawAt(z) + Math.PI / 2);
            flags.setColorAt(i * FL + k, new THREE.Color(fc[k % 3]));
        }
    });
    g.add(flags, fPoles);

    // 6. Kiosques « hotely » & étals avec enseignes en malgache
    const kiosks: { z: number; side: number; k: number }[] = [];
    for (let z = 40; z < L - 20; z += 34 + rnd(z) * 30) {
        if (nearStop(z, 22) || inTunnel(z)) continue;
        kiosks.push({ z, side: rnd(z * 2.3) < 0.5 ? -1 : 1, k: Math.floor(rnd(z * 4.1) * SIGNS.length) });
    }
    const body = new THREE.InstancedMesh(new THREE.BoxGeometry(2.6, 2.4, 2.1), new THREE.MeshStandardMaterial({ roughness: 0.85 }), kiosks.length);
    const awning = new THREE.InstancedMesh(new THREE.BoxGeometry(3, 0.12, 1.3), new THREE.MeshStandardMaterial({ roughness: 0.7 }), kiosks.length);
    const pal = [0xe05a2b, 0xf4a236, 0x2563eb, 0x16a34a, 0xdc2626, 0xfacc15];
    kiosks.forEach((ks, i) => {
        const yaw = yawAt(ks.z) + (ks.side > 0 ? -Math.PI / 2 : Math.PI / 2);
        const p = at(ks.z, ks.side * 11.2, 1.2);
        put(body, i, p, yaw);
        body.setColorAt(i, new THREE.Color(pal[(ks.k + i) % pal.length]));
        const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
        put(awning, i, p.clone().addScaledVector(fwd, 1.5).add(new THREE.Vector3(0, 1.4, 0)), yaw);
        awning.setColorAt(i, new THREE.Color(pal[(ks.k + i + 2) % pal.length]));
    });
    g.add(body, awning);
    SIGNS.forEach(([txt, bg], k) => {
        const list = kiosks.map((ks, i) => ({ ks, i })).filter((o) => o.ks.k === k);
        if (!list.length) return;
        const tex = canvasTex(256, 80, (c) => {
            c.fillStyle = bg;
            c.fillRect(0, 0, 256, 80);
            c.fillStyle = '#fff7e0';
            c.font = 'bold 38px sans-serif';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText(txt, 128, 42);
            c.strokeStyle = '#fff7e0';
            c.lineWidth = 4;
            c.strokeRect(4, 4, 248, 72);
        });
        const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.4, 0.75), new THREE.MeshBasicMaterial({ map: tex }), list.length);
        list.forEach(({ ks }, j) => {
            const yaw = yawAt(ks.z) + (ks.side > 0 ? -Math.PI / 2 : Math.PI / 2);
            const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
            put(im, j, at(ks.z, ks.side * 11.2, 2.7).addScaledVector(fwd, 1.1), yaw);
        });
        g.add(im);
    });

    // 7. Collines de maisons en briques + eucalyptus
    const terrainPoint = makeTerrainSampler(line, road, sectors);
    const tS = sectors ? sectors.tunnelStart : 660;
    const tE = sectors ? sectors.tunnelEnd : 960;
    const lS = sectors ? sectors.lakeStart : 1160;
    const lE = sectors ? sectors.lakeEnd : 1640;
    const lakeSide = sectors ? sectors.lakeSide : 1;
    const bS = sectors?.behoririkaStart ?? 3100;
    const bE = sectors?.behoririkaEnd ?? 3600;
    const blocked = (z: number, off: number) =>
        (line.id === 'ligne-119' &&
            ((z > tS - 60 && z < tE + 60) ||
                (z > lS && z < lE && Math.sign(off) === lakeSide) ||
                (z > bS && z < bE && off > 0))) ||
        (line.id === 'kofmad-rn7' && ((z > 170 && z < 370) || (off < 0 && z > 420 && z < 1300)));

    const rows = [-56, -72, -92, -118, -148, 56, 72, 92, 118, 148];
    const slots: { z: number; off: number; r: number }[] = [];
    const trees: { z: number; off: number; r: number }[] = [];
    for (let z = 0; z < L + 60; z += 13) {
        rows.forEach((off, ri) => {
            const r = rnd(z * 0.37 + ri * 13.7);
            if (blocked(z, off) || nearStop(z, 12)) return;
            if (r > 0.28) slots.push({ z: z + (r - 0.5) * 7, off: off + (rnd(z + ri) - 0.5) * 12, r });
            else if (r < 0.1 && Math.abs(off) > 40) trees.push({ z: z + r * 30, off: off + r * 20, r });
        });
    }
    const wallTex = canvasTex(128, 128, (c) => {
        c.fillStyle = '#f0e3d0';
        c.fillRect(0, 0, 128, 128);
        for (let row = 0; row < 2; row++)
            for (let col = 0; col < 3; col++) {
                c.fillStyle = '#4a3226';
                c.fillRect(14 + col * 38, 16 + row * 60, 22, 30);
                c.fillStyle = '#2e8b57';
                c.fillRect(10 + col * 38, 16 + row * 60, 5, 30);
            }
    });
    const wallC = [0xc2563a, 0xd98a52, 0xe8cfa8, 0xf1e8d8, 0xb8442a, 0xcf9a6a];
    const roofC = [0x8c2f1c, 0x6b7280, 0xa85a1b, 0x7f1d1d, 0x34688f];
    const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.9 }), slots.length);
    const roofGeo = new THREE.ConeGeometry(0.72, 1, 4);
    roofGeo.rotateY(Math.PI / 4);
    const roofs = new THREE.InstancedMesh(roofGeo, new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.15 }), slots.length);
    slots.forEach((s, i) => {
        const w = 5 + s.r * 4;
        const dp = 5 + rnd(s.z + 9) * 3;
        const hh = 3.2 + Math.floor(s.r * 3.4) * 2.6;
        const p = terrainPoint(s.z, s.off);
        const yaw = yawAt(s.z) + (rnd(s.off) - 0.5) * 0.6;
        put(walls, i, new THREE.Vector3(p.x, p.y + hh / 2 - 0.4, p.z), yaw, w, hh, dp);
        put(roofs, i, new THREE.Vector3(p.x, p.y + hh + 0.8, p.z), yaw, w * 0.98, 2.4, dp * 0.98);
        walls.setColorAt(i, new THREE.Color(wallC[Math.floor(s.r * 91) % wallC.length]));
        roofs.setColorAt(i, new THREE.Color(roofC[Math.floor(s.r * 53) % roofC.length]));
    });
    walls.castShadow = true;
    const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.3, 11, 5), new THREE.MeshStandardMaterial({ color: 0xcfc3b0 }), trees.length);
    const crowns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(2.6, 0), new THREE.MeshStandardMaterial({ color: 0x4f7f58, roughness: 0.9 }), trees.length);
    trees.forEach((t, i) => {
        const p = terrainPoint(t.z, t.off);
        const sc = 0.8 + t.r * 4;
        put(trunks, i, new THREE.Vector3(p.x, p.y + 5.5 * sc, p.z), 0, sc, sc, sc);
        put(crowns, i, new THREE.Vector3(p.x, p.y + 11.5 * sc, p.z), 0, sc, sc * 1.7, sc);
    });
    g.add(walls, roofs, trunks, crowns);

    // 8. Piétons + vendeurs sur les trottoirs (affichés seulement près du bus)
    const peds = Array.from({ length: 72 }, (_, i) => {
        const isVendor = i % 5 === 0;
        const rig = createArticulatedPerson(300 + i + (isVendor ? 400 : 0), false);
        if (isVendor) {
            const basin = new THREE.Mesh(
                new THREE.CylinderGeometry(0.28, 0.22, 0.15, 10),
                new THREE.MeshStandardMaterial({
                    color: [0x2563eb, 0xdc2626, 0x16a34a, 0xf59e0b][i % 4],
                    roughness: 0.7
                })
            );
            basin.position.y = 0.3;
            rig.head.add(basin);
        }
        g.add(rig.group);
        return {
            rig,
            z: 40 + rnd(i * 5.3) * (L - 80),
            v: (rnd(i * 2.1) < 0.5 ? -1 : 1) * (0.9 + rnd(i) * 0.7),
            off: (i % 2 ? 1 : -1) * (7.6 + rnd(i * 7) * 1.8),
            ph: rnd(i) * 6
        };
    });

    return {
        update(dt, playerZ) {
            for (const p of peds) {
                p.z += p.v * dt;
                if (p.z < 30 || p.z > L - 30) p.v = -p.v;
                const vis = Math.abs(p.z - playerZ) < 150;
                p.rig.group.visible = vis;
                if (!vis) continue;
                p.ph += dt * 5.5;
                const pos = at(p.z, p.off, 0.3);
                p.rig.group.position.copy(pos);
                p.rig.group.rotation.y = yawAt(p.z) + (p.v > 0 ? 0 : Math.PI);
                animatePersonWalk(p.rig, p.ph);
            }
        }
    };
}

/** Point exact sur le maillage du terrain (même formule de relief que malagasyWorld). */
export function makeTerrainSampler(line: TaxibeLine, road: RoadQuery, sectors?: TanaSectors) {
    const tana = !!sectors;
    const cols = tana ? [-260, -180, -120, -70, -34, -14, -6.6, 6.6, 14, 34, 70, 120, 180, 260] : [-150, -98, -56, -28, -14, -6.6, 6.6, 14, 28, 56, 98, 150];
    const tS = sectors ? sectors.tunnelStart : 660;
    const tE = sectors ? sectors.tunnelEnd : 960;
    const lS = sectors ? sectors.lakeStart : 1160;
    const lE = sectors ? sectors.lakeEnd : 1640;
    const lakeSide = sectors ? sectors.lakeSide : 1;
    const paddyStart = line.id === 'kofmad-rn7' ? 420 : (sectors ? sectors.campusFrom - 80 : 420);
    const paddyEnd = line.id === 'kofmad-rn7' ? 1300 : 12000;
    const hAt = (z: number, off: number) => {
        const a = Math.abs(off);
        if (a <= 10) return -0.12;
        const n = Math.sin(z * 0.015 + off * 0.045) * 6.5 + Math.cos(z * 0.031 - off * 0.06) * 3.8 + Math.sin(z * 0.007 + off * 0.02) * 8.0;
        if (line.id === 'ligne-119' && z > tS && z < tE) return a > 12 ? 12 + (a - 12) * 0.35 + n * 0.3 : 0.2;
        if (line.hasLakeAnosy && (lakeSide > 0 ? off > 12 : off < -12) && z > lS && z < lE) return a > 85 ? Math.max(0, n + 10) : -0.9;
        if (line.id === 'kofmad-rn7' && z > 180 && z < 360) return -4.2;
        if (line.hasRicePaddies && off < -12 && z > paddyStart && z < paddyEnd) return -1.8 - Math.min(3.8, (a - 14) * 0.055);
        const df = Math.min(1, (a - 10) / 55);
        return (n * 0.72 + (a > 45 ? (a - 45) * 0.24 : 0)) * df + (line.id === 'ligne-194' ? 5.2 * df : 0);
    };
    const terrainPoint = (zRaw: number, off: number) => {
        const zg = -120 + Math.round((zRaw + 120) / 6) * 6;
        let c = 0;
        while (c < cols.length - 2 && off > cols[c + 1]) c++;
        const t = (off - cols[c]) / (cols[c + 1] - cols[c]);
        const h = hAt(zg, cols[c]) * (1 - t) + hAt(zg, cols[c + 1]) * t;
        const m = road.getRoadSlopeX(zg);
        const len = Math.hypot(m, 1);
        return new THREE.Vector3(road.getRoadX(zg) + off / len, road.getRoadY(zg) + h, zg - (m * off) / len);
    };
    return terrainPoint;
}
