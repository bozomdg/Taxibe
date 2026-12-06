import * as THREE from 'three';
import type { TaxibeLine } from '../data/madagascarData';
import type { RoadQuery } from './vehiclePhysics';
import type { TanaSectors } from './tanaGeo';
import { animatePersonWalk, createArticulatedPerson, PERSON_ANIM_RADIUS, type PersonRole } from './malagasyCharacters';
import {
    type Archetype,
    BRICK_TINTS,
    buildPowerLines,
    instantiateArchetypes,
    type Placement,
    STUCCO_TINTS,
    TRANO_COUNT,
    tranoGasyArchetype
} from './malagasyArchitecture';
import { matAwning, matGranite, matPlain, matWood } from './pbrMaterials';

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

    /** Bande le long de la route entre deux décalages ; `dy2` ≠ dy → face verticale (bordure). UV en mètres / tile. */
    const ribbon = (za: number, zb: number, o1: number, o2: number, dy: number, mat: THREE.Material, tile = 3.5, dy2 = dy) => {
        const pos: number[] = [];
        const uv: number[] = [];
        const idx: number[] = [];
        const n = Math.max(1, Math.ceil((zb - za) / 4));
        const w = Math.hypot(o2 - o1, dy2 - dy) / tile;
        for (let i = 0; i <= n; i++) {
            const z = za + ((zb - za) * i) / n;
            const a = at(z, o1, dy);
            const b = at(z, o2, dy2);
            pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
            uv.push(0, z / tile, w, z / tile);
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

    // 1. Trottoirs surélevés en pavés de granit (joints de latérite) + caniveaux + rive
    const paveMat = matGranite();
    const gutterMat = matPlain(0x2c2723, 0.55, 0, { polygonOffset: true, polygonOffsetFactor: -1 }); // béton humide
    const edgeMat = matPlain(0x6e5e4e, 0.95, 0, { side: THREE.DoubleSide });
    ribbon(-120, L + 320, 9.9, 7.2, 0.26, paveMat, 1.2);
    ribbon(-120, L + 320, -7.2, -9.9, 0.26, paveMat, 1.2);
    ribbon(-120, L + 320, 6.2, 5.72, 0.047, gutterMat);
    ribbon(-120, L + 320, -5.72, -6.2, 0.047, gutterMat);
    ribbon(-120, L + 320, 9.9, 9.9, 0.26, edgeMat, 1, -0.45);
    ribbon(-120, L + 320, -9.9, -9.9, -0.45, edgeMat, 1, 0.26);

    // 2. Double ligne jaune continue dans les zones sinueuses
    const yellow = matPlain(0xc9a03a, 0.9, 0, { transparent: true, opacity: 0.7, polygonOffset: true, polygonOffsetFactor: -2 });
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
        // rustines de bitume plus récent, plus sombre et plus lisse
        matPlain(0x1d1c1e, 0.7, 0, { transparent: true, opacity: 0.55, polygonOffset: true, polygonOffsetFactor: -1 }),
        nPatch
    );
    const covers = new THREE.InstancedMesh(
        new THREE.CircleGeometry(0.45, 14),
        matPlain(0x3d3a37, 0.5, 0.7, { polygonOffset: true, polygonOffsetFactor: -2 }),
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
    patches.receiveShadow = true;
    covers.receiveShadow = true;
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

    // 4. Poteaux électriques béton + traverse bois, isolateurs, transfo, câbles affaissés (CatmullRom)
    const pts: THREE.Vector3[] = [];
    const poleYaws: number[] = [];
    for (let z = 25; z < L + 40; z += 52) {
        if (inTunnel(z)) continue;
        pts.push(at(z, 10.3, 0.1));
        poleYaws.push(yawAt(z));
    }
    buildPowerLines(g, pts, poleYaws);

    // 5. Guirlandes de drapeaux malgaches (blanc / rouge / vert)
    const flagZ: number[] = [];
    for (let z = 170; z < L - 60; z += 240) if (!nearStop(z, 45) && !inTunnel(z)) flagZ.push(z);
    const FL = 13;
    const flags = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.5, 0.62), new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.9 }), flagZ.length * FL);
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
    // kiosque en planches peintes (teinte par instance sur le grain du bois) + auvent rayé incliné
    const body = new THREE.InstancedMesh(new THREE.BoxGeometry(2.6, 2.4, 2.1), matWood(), kiosks.length);
    const awningGeo = new THREE.BoxGeometry(3, 0.06, 1.3);
    awningGeo.rotateX(0.22);
    const awning = new THREE.InstancedMesh(awningGeo, matAwning(), kiosks.length);
    body.castShadow = true;
    awning.castShadow = true;
    // couleurs passées par le soleil (pas de saturation néon)
    const pal = [0xd9a07a, 0xe8c27c, 0x8fb0c9, 0x9fc29a, 0xd98c7a, 0xeadca0];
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
        const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.4, 0.75), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }), list.length);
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
    // Trano gasy des collines : archétypes LOD lointain instanciés par tronçons (façade tournée vers la route)
    const hill = new Map<Archetype, Placement[]>();
    slots.forEach((s) => {
        const arch = tranoGasyArchetype(Math.floor(s.r * 97) % TRANO_COUNT, true);
        const p = terrainPoint(s.z, s.off);
        const list = hill.get(arch) ?? [];
        hill.set(arch, list);
        list.push({
            x: p.x,
            y: p.y - 0.4,
            z: p.z,
            yaw: yawAt(s.z) + (s.off > 0 ? -Math.PI / 2 : Math.PI / 2) + (rnd(s.off + s.z) - 0.5) * 0.5,
            scale: 0.88 + rnd(s.z + 9) * 0.25,
            tints: {
                stucco: STUCCO_TINTS[Math.floor(s.r * 91) % STUCCO_TINTS.length],
                brick: BRICK_TINTS[Math.floor(s.r * 53) % BRICK_TINTS.length]
            }
        });
    });
    const hillChunks = instantiateArchetypes(
        g,
        [...hill].map(([arch, placements]) => ({ arch, placements })),
        { chunk: 300, viewDistance: 560, shadows: false }
    );
    // eucalyptus : fût clair, houppier allongé
    const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.3, 11, 6), matPlain(0xcfc3b0, 0.85), trees.length);
    const crowns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(2.6, 1), matPlain(0x56775a, 0.9), trees.length);
    trunks.castShadow = true;
    crowns.castShadow = true;
    trees.forEach((t, i) => {
        const p = terrainPoint(t.z, t.off);
        const sc = 0.8 + t.r * 4;
        put(trunks, i, new THREE.Vector3(p.x, p.y + 5.5 * sc, p.z), 0, sc, sc, sc);
        put(crowns, i, new THREE.Vector3(p.x, p.y + 11.5 * sc, p.z), 0, sc, sc * 1.7, sc);
    });
    g.add(trunks, crowns);

    // 8. Piétons + vendeurs sur les trottoirs (articulations animées < PERSON_ANIM_RADIUS)
    const roles: PersonRole[] = ['commuter', 'commuter', 'student', 'market', 'office', 'elder'];
    const peds = Array.from({ length: 72 }, (_, i) => {
        const isVendor = i % 5 === 0;
        const rig = createArticulatedPerson({ seed: 300 + i + (isVendor ? 400 : 0), role: isVendor ? 'market' : roles[i % roles.length] });
        if (isVendor) {
            const basin = new THREE.Mesh(
                new THREE.CylinderGeometry(0.28, 0.22, 0.15, 10),
                matPlain([0x4a6fb0, 0xb04a3a, 0x4a8a5a, 0xc9953a][i % 4], 0.7)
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
            hillChunks.update(playerZ);
            for (const p of peds) {
                p.z += p.v * dt;
                if (p.z < 30 || p.z > L - 30) p.v = -p.v;
                const dz = Math.abs(p.z - playerZ);
                const vis = dz < 150;
                p.rig.group.visible = vis;
                if (!vis) continue;
                const pos = at(p.z, p.off, 0.26);
                p.rig.group.position.copy(pos);
                p.rig.group.rotation.y = yawAt(p.z) + (p.v > 0 ? 0 : Math.PI);
                if (dz > PERSON_ANIM_RADIUS) continue;
                // cadence de pas proportionnelle à la vitesse de marche
                p.ph += dt * 4.2 * Math.abs(p.v);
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
