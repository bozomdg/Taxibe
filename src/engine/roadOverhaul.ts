import * as THREE from 'three';
import type { TaxibeLine } from '../data/madagascarData';
import type { RoadQuery } from './vehiclePhysics';
import { getRouteFrame, hasOpenGutter, type Quartier, quartierAt, TANA_LANDMARKS, type TanaSectors } from './tanaGeo';
import { createPedMind, firstFrom, type PedEnv, posePedestrian, type SmokeSource, thinkPedestrian, type TrashZone } from './urbanPollution';
import { animatePersonIdle, animatePersonWalk, createArticulatedPerson, PERSON_ANIM_RADIUS, type PersonRole } from './malagasyCharacters';
import {
    type Archetype,
    BRICK_TINTS,
    buildPowerLines,
    createTrashPile,
    gutterArchetype,
    instantiateArchetypes,
    LITTER_COUNT,
    litterArchetype,
    type Placement,
    STUCCO_TINTS,
    TRANO_COUNT,
    tranoGasyArchetype
} from './malagasyArchitecture';
import { canvasMaterial, matAwning, matGranite, matPlain, matWood } from './pbrMaterials';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const rnd = (n: number) => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
};

/**
 * Couronne irrégulière et facettée : chaque sommet bouge selon sa position, donc les sommets
 * dupliqués d'une même arête restent soudés. Le facettage casse l'aspect « boule en plastique ».
 */
export function roughenCrown(geo: THREE.BufferGeometry, amount = 0.2): THREE.BufferGeometry {
    const p = geo.getAttribute('position');
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        v.multiplyScalar(1 + amount * Math.sin(v.x * 3.1 + v.y * 1.7) * Math.cos(v.z * 2.3 - v.y * 2.9));
        p.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    return geo;
}

/**
 * Houppier en touffes [x, y, z, rayon] cabossées puis fusionnées. La couleur de sommet porte une
 * ombre par facette (dessous sombre entre yLo et yHi, facettes irrégulières) : matériau en vertexColors.
 */
export function puffCrown(puffs: [number, number, number, number][], scale: THREE.Vector3Tuple, yLo: number, yHi: number): THREE.BufferGeometry {
    const parts = puffs.map(([px, py, pz, r]) => roughenCrown(new THREE.IcosahedronGeometry(r, 1)).scale(...scale).translate(px, py, pz));
    const crown = mergeGeometries(parts) ?? parts[0];
    const pos = crown.getAttribute('position');
    const cols = new Float32Array(pos.count * 3);
    for (let f = 0; f < pos.count; f += 3) {
        const y = (pos.getY(f) + pos.getY(f + 1) + pos.getY(f + 2)) / 3;
        cols.fill(0.6 + 0.45 * THREE.MathUtils.clamp((y - yLo) / (yHi - yLo), 0, 1) + 0.08 * Math.sin(f * 12.9898), f * 3, f * 3 + 9);
    }
    crown.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return crown;
}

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
    t.anisotropy = 4;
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
    /** tas d'ordures et flaques, triés par z */
    zones: TrashZone[];
    /** filets de fumée (gros tas, fatapera des gargotes), triés par z */
    smokeSources: SmokeSource[];
    /** `accident` : lieu d'un choc récent, les passants à moins de 15 m s'arrêtent et regardent */
    update: (dt: number, playerZ: number, accident?: { x: number; z: number } | null, env?: PedEnv) => void;
}

/** Contour de flaque irrégulier (rayon ~1) : nappe d'eau et liseré de boue. */
function puddleGeometries(seed: number) {
    const N = 24;
    const water = [0, 0, 0];
    const rim: number[] = [];
    const wIdx: number[] = [];
    const rIdx: number[] = [];
    for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2;
        const r = 1 + 0.28 * Math.sin(a * 2 + seed) + 0.17 * Math.sin(a * 5 + seed * 2.7) + 0.09 * Math.sin(a * 9 + seed * 4);
        const out = r * (1.22 + 0.14 * Math.sin(a * 7 + seed * 3));
        const c = Math.cos(a);
        const s = Math.sin(a);
        water.push(c * r, 0, s * r);
        rim.push(c * r, 0, s * r, c * out, 0, s * out);
        const j = (i + 1) % N;
        wIdx.push(0, 1 + j, 1 + i);
        rIdx.push(i * 2, j * 2, i * 2 + 1, j * 2, j * 2 + 1, i * 2 + 1);
    }
    return [[water, wIdx], [rim, rIdx]].map(([pos, idx]) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        return geo;
    });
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
    // Accotements selon le quartier (ligne 119) : terre rouge aux 67 Ha, herbe sèche à Ankatso
    // 512 px pour 3,5 m, grains fins à demi-contraste : en 256 px, vus à pied, les grains faisaient des carrés de 1 à 5 cm
    const ground = (key: string, base: string, specks: string[]) =>
        canvasMaterial(key, 512, 512, (c, rand) => {
            c.fillStyle = base;
            c.fillRect(0, 0, 512, 512);
            c.globalAlpha = 0.5;
            for (let i = 0; i < 16800; i++) {
                c.fillStyle = specks[i % specks.length];
                c.fillRect(rand() * 512, rand() * 512, 1 + rand() * 3, 1 + rand() * 2);
            }
        }, { roughness: 0.98, side: THREE.DoubleSide });
    const dirtMat = ground('verge:dirt', '#96684a', ['#7d5138', '#b0825f', '#5e4130', '#a89a88']);
    const grassMat = ground('verge:grass', '#b29a5a', ['#c9b36c', '#8a7b3e', '#6f7a38', '#a4623c']);
    const cuts = [-120, ...(sectors?.quartiers ?? []).map(([z]) => z).filter((z) => z > -120 && z < L + 320), L + 320];
    for (let i = 0; i < cuts.length - 1; i++) {
        const q = quartierAt(sectors, cuts[i]);
        const verge = q === '67ha' ? dirtMat : q === 'ankatso' ? grassMat : paveMat;
        const tile = verge === paveMat ? 1.2 : 3.5;
        ribbon(cuts[i], cuts[i + 1], 9.9, 7.2, 0.26, verge, tile);
        ribbon(cuts[i], cuts[i + 1], -7.2, -9.9, 0.26, verge, tile);
        if (q !== '67ha') continue;
        // 67 Ha : la terre recouvre la bordure de granit
        ribbon(cuts[i], cuts[i + 1], 7.2, 6.12, 0.285, dirtMat);
        ribbon(cuts[i], cuts[i + 1], -6.12, -7.2, 0.285, dirtMat);
        ribbon(cuts[i], cuts[i + 1], 6.12, 6.12, 0.285, dirtMat, 1, 0.045);
        ribbon(cuts[i], cuts[i + 1], -6.12, -6.12, 0.045, dirtMat, 1, 0.285);
    }
    ribbon(-120, L + 320, 6.2, 5.72, 0.047, gutterMat);
    ribbon(-120, L + 320, -5.72, -6.2, 0.047, gutterMat);
    const is67Ha = (z: number) => quartierAt(sectors, z) === '67ha';
    // 67 Ha : eau stagnante qui s'étale du caniveau sur la chaussée
    const stagnant = matPlain(0x3c4a52, 0.06, 0.7, { polygonOffset: true, polygonOffsetFactor: -3 });
    for (let z = 45; z < L && is67Ha(z); z += 58 + rnd(z) * 40) {
        const len = 10 + rnd(z * 3) * 22;
        const width = 0.7 + rnd(z * 7) * 0.9;
        if (rnd(z * 5) < 0.7) ribbon(z, z + len, -6.2 + width, -6.2, 0.056, stagnant);
        else ribbon(z, z + len, 6.2, 6.2 - width, 0.056, stagnant);
    }

    // Ambohijatovo : bordures peintes rouge et blanc, un mètre chacune
    const kerbZ: number[] = [];
    for (let z = 0; z < L; z += 1) if (quartierAt(sectors, z) === 'ambohijatovo' && !inTunnel(z)) kerbZ.push(z);
    const kerbs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.2, 0.98), matPlain(0xffffff, 0.75), kerbZ.length * 2);
    const kerbColor = new THREE.Color();
    kerbZ.forEach((z, i) => {
        for (const [k, off] of [[0, 6.28], [1, -6.28]]) {
            put(kerbs, i * 2 + k, at(z, off, 0.17), yawAt(z));
            kerbs.setColorAt(i * 2 + k, kerbColor.setHex(Math.floor(z) % 2 ? 0xb3382c : 0xe9e4d8));
        }
    });
    if (kerbZ.length) g.add(kerbs);

    // Lac Anosy : bornes blanches reliées par des cordages, côté lac
    if (sectors && line.id === 'ligne-119') {
        const postZ: number[] = [];
        for (let z = sectors.lakeStart; z < sectors.lakeEnd; z += 3) if (!nearStop(z, 12)) postZ.push(z);
        const off = sectors.lakeSide * 10.1;
        const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.11, 0.13, 0.8, 8), matPlain(0xe6e3da, 0.8), postZ.length);
        const ropes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.04, 0.04, 3), matPlain(0x2f7f86, 0.85), postZ.length);
        postZ.forEach((z, i) => {
            put(posts, i, at(z, off, 0.4), 0);
            put(ropes, i, at(z + 1.5, off, 0.62), yawAt(z + 1.5));
        });
        posts.castShadow = true;
        g.add(posts, ropes);
        // berge en herbe puis eau jusqu'au lac en cœur (le terrain y est déjà creusé)
        const band = (a: number, b: number, dy: number, mat: THREE.Material) => {
            const [o1, o2] = [a * sectors.lakeSide, b * sectors.lakeSide].sort((x, y) => y - x);
            ribbon(sectors.lakeStart + 8, sectors.lakeEnd - 8, o1, o2, dy, mat);
        };
        band(9.9, 14, -0.42, grassMat);
        band(14, 62, -0.52, matPlain(0x3f5f48, 0.15, 0.55));
    }
    ribbon(-120, L + 320, 9.9, 9.9, 0.26, edgeMat, 1, -0.45);
    ribbon(-120, L + 320, -9.9, -9.9, -0.45, edgeMat, 1, 0.26);

    // 2. (la double ligne jaune des virages est retirée : code nord-américain, à Tana le marquage est blanc ou absent)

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
        const hidden = is67Ha(z) || nearHole(z, off, Math.max(sx, sz) * 0.5);
        put(patches, i, at(z, off, 0.12), yawAt(z), hidden ? 0.0001 : sx, hidden ? 0.0001 : sz, 1, true);
    }
    for (let i = 0; i < covers.count; i++) {
        const z = 40 + i * 55 + rnd(i * 9) * 20;
        const off = (i % 2 ? 1 : -1) * 2.7;
        const hidden = is67Ha(z) || nearHole(z, off, 0.5);
        put(covers, i, at(z, off, 0.13), 0, hidden ? 0.0001 : 1, hidden ? 0.0001 : 1, 1, true);
    }
    g.add(patches, covers);

    // 4. Poteaux électriques béton + traverse bois, isolateurs, transfo, câbles affaissés (CatmullRom)
    // Pollution : déchets épars, tas d'ordures, caniveaux ouverts, flaques.
    // Très sale aux 67 Ha et à Ambanidia, propre au lac Anosy, au campus et devant la gare / le stade.
    const DIRT: Record<Quartier, number> = { '67ha': 1, ambanidia: 0.9, colline: 0.5, ambohijatovo: 0.5, ampefiloha: 0.45, anosy: 0.1, ankatso: 0.1 };
    const cleanSpots: [number, number][] = [];
    if (sectors && line.id === 'ligne-119') {
        const gare = getRouteFrame(line.id)?.projectGps(TANA_LANDMARKS.gareSoarano.lat, TANA_LANDMARKS.gareSoarano.lon);
        if (gare) cleanSpots.push([gare.z, 80]);
    }
    if (sectors && sectors.stadiumZ > 0) cleanSpots.push([sectors.stadiumZ, 100]);
    const dirtAt = (z: number) => {
        if (cleanSpots.some(([c, r]) => Math.abs(z - c) < r)) return 0.06;
        const q = quartierAt(sectors, z);
        return q ? DIRT[q] : 0.45;
    };
    const zones: TrashZone[] = [];
    const smokeSources: SmokeSource[] = [];
    const litter = new Map<Archetype, Placement[]>();
    const drop = (arch: Archetype, z: number, off: number, dy: number, yawJitter: number, into = litter) => {
        const p = at(z, off, dy);
        const list = into.get(arch) ?? [];
        into.set(arch, list);
        list.push({ x: p.x, y: p.y, z: p.z, yaw: yawAt(z) + (rnd(z * 1.7 + off) - 0.5) * yawJitter });
        return p;
    };
    let nextHeap = 60;
    for (let z = 20; z < L - 10; z += 2.5) {
        if (nearStop(z, 14) || inTunnel(z)) continue;
        const k = dirtAt(z);
        for (const side of [-1, 1]) {
            const r = rnd(z * 0.73 + side * 31.7);
            // décalage le long de la route et largeur variable : plus deux rangées au cordeau
            if (r < 0.62 * k) drop(litterArchetype(Math.floor(r * 997) % LITTER_COUNT), z + (rnd(z * 2.1 + side) - 0.5) * 2.2, side * (7.0 + rnd(z + side) * 2.2), 0.26, 0.8);
            else if (r > 1 - 0.16 * k) drop(litterArchetype(LITTER_COUNT), z, side * 5.96, 0.047, 0);
        }
        if (z >= nextHeap && k > 0.3) {
            const off = (rnd(z * 3.3) < 0.5 ? -1 : 1) * 9.15; // au bord extérieur du trottoir
            const v = Math.floor(rnd(z * 1.9) * (k > 0.8 ? 4 : 3));
            const p = drop(createTrashPile(v), z, off, 0.26, 0.3);
            zones.push({ x: p.x, z: p.z, off, radius: v >= 2 ? 1 : 0.75, type: 'trash' });
            if (v >= 2 && rnd(z * 5.7) < 0.4) smokeSources.push({ x: p.x, y: p.y + 0.55, z: p.z });
            nextHeap = z + 30 / k + rnd(z) * 35;
        }
    }
    const litterChunks = instantiateArchetypes(
        g,
        [...litter].map(([arch, placements]) => ({ arch, placements })),
        { viewDistance: 260, shadows: false }
    );

    // Caniveaux à ciel ouvert des quartiers bas, entre le trottoir et les façades
    const openGutter = (z: number) => hasOpenGutter(sectors, z) && !inTunnel(z);
    const mudMat = matPlain(0x2e2719, 0.95);
    const murk = matPlain(0x3f4326, 0.25, 0.1, { transparent: true, opacity: 0.86 });
    const gutters = new Map<Archetype, Placement[]>();
    const floaters: { x: number; y: number; z: number; yaw: number; bag: boolean }[] = [];
    let from = -1;
    for (let z = 0; sectors && z <= L; z += 6) {
        const on = z < L - 6 && openGutter(z);
        if (on && from < 0) from = z;
        if (on || from < 0) continue;
        for (const [hi, lo] of [[10.55, 9.9], [-9.9, -10.55]]) {
            ribbon(from, z, hi, lo, -0.11, mudMat);
            ribbon(from, z, hi, lo, -0.03, murk);
            for (let q = from + 3; q < z; q += 6) drop(gutterArchetype(Math.floor(rnd(q + hi) * 3)), q, (hi + lo) / 2, 0, 0, gutters);
            for (let q = from + 2 + rnd(hi) * 3; q < z - 1; q += 3 + rnd(q) * 5) {
                const p = at(q, (hi + lo) / 2 + (rnd(q * 3) - 0.5) * 0.35, -0.02);
                floaters.push({ x: p.x, y: p.y, z: p.z, yaw: rnd(q * 7) * 6.28, bag: rnd(q * 11) < 0.4 });
            }
        }
        from = -1;
    }
    floaters.sort((a, b) => a.z - b.z);
    const gutterChunks = instantiateArchetypes(
        g,
        [...gutters].map(([arch, placements]) => ({ arch, placements })),
        { viewDistance: 200, shadows: false }
    );
    const FLOATERS = 24;
    const floatMesh = [
        new THREE.InstancedMesh(new THREE.CylinderGeometry(0.036, 0.042, 0.26, 6).rotateX(Math.PI / 2), matPlain(0x8fa59e, 0.55), FLOATERS),
        new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.13, 0).scale(1, 0.35, 1.3), matPlain(0x9a968a, 0.7), FLOATERS)
    ];
    for (const m of floatMesh) {
        m.frustumCulled = false;
        m.count = 0;
        g.add(m);
    }

    // Flaques stagnantes (67 Ha, Ambanidia) : sur la chaussée déformée et sur le trottoir
    const puddles: { p: THREE.Vector3; yaw: number; r: number; v: number }[] = [];
    for (let z = 30; z < L - 10; z += 9 + rnd(z) * 16) {
        const q = quartierAt(sectors, z);
        if ((q !== '67ha' && q !== 'ambanidia') || nearStop(z, 14) || inTunnel(z)) continue;
        const onRoad = rnd(z * 2.9) < 0.55;
        const r = onRoad ? 0.5 + rnd(z * 6.1) * 0.55 : 0.28 + rnd(z * 6.1) * 0.25;
        const off = (rnd(z * 4.3) < 0.5 ? -1 : 1) * (onRoad ? 2.2 + rnd(z * 8.3) * 2.6 : 7.8 + rnd(z * 8.3));
        if (onRoad ? nearHole(z, off, r) : zones.some((o) => Math.abs(o.z - z) < 2.5)) continue;
        const p = at(z, off, onRoad ? 0.056 : 0.264);
        puddles.push({ p, yaw: rnd(z * 9.7) * 6.28, r, v: puddles.length % 3 });
        zones.push({ x: p.x, z: p.z, off, radius: r, type: 'puddle' });
    }
    // aux 67 Ha les lavaka pleins d'eau éclaboussent aussi
    for (const ph of potholes ?? []) {
        if (!is67Ha(ph.zPos)) continue;
        const p = at(ph.zPos, ph.xPos);
        zones.push({ x: p.x, z: p.z, off: ph.xPos, radius: ph.radius, type: 'puddle' });
    }
    const puddleMats = [
        matPlain(0x6a573a, 0.12, 0.55, { transparent: true, opacity: 0.92, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }),
        matPlain(0x3a2818, 0.75, 0, { transparent: true, opacity: 0.82, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 })
    ];
    for (let v = 0; v < 3; v++) {
        const list = puddles.filter((o) => o.v === v);
        if (!list.length) continue;
        puddleGeometries(v * 2.1 + 0.7).forEach((geo, k) => {
            const im = new THREE.InstancedMesh(geo, puddleMats[k], list.length);
            list.forEach((o, i) => put(im, i, o.p, o.yaw, o.r, 1, o.r * 0.8));
            im.receiveShadow = true;
            g.add(im);
        });
    }

    const pts: THREE.Vector3[] = [];
    const poleYaws: number[] = [];
    for (let z = 25; z < L + 40; z += 52) {
        if (inTunnel(z)) continue;
        pts.push(at(z, openGutter(z) ? 10.75 : 10.3, 0.1));
        poleYaws.push(yawAt(z));
    }
    buildPowerLines(g, pts, poleYaws);
    const pts67: THREE.Vector3[] = [];
    const yaws67: number[] = [];
    for (let z = 51; z < L && is67Ha(z); z += 52) {
        pts67.push(at(z, openGutter(z) ? -10.75 : -10.3, 0.1));
        yaws67.push(yawAt(z));
    }
    buildPowerLines(g, pts67, yaws67);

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
        if (nearStop(z, 22) || inTunnel(z) || quartierAt(sectors, z) === 'ankatso') continue;
        const side = rnd(z * 2.3) < 0.5 ? -1 : 1;
        if (sectors && line.id === 'ligne-119' && side === sectors.lakeSide && z > sectors.lakeStart && z < sectors.lakeEnd) continue;
        kiosks.push({ z, side, k: Math.floor(rnd(z * 4.1) * SIGNS.length) });
    }
    // kiosque en planches peintes (teinte par instance sur le grain du bois) + auvent rayé incliné
    const body = new THREE.InstancedMesh(new THREE.BoxGeometry(2.6, 2.4, 2.1), matWood(), kiosks.length);
    const awningGeo = new THREE.BoxGeometry(3, 0.06, 1.3);
    awningGeo.rotateX(0.22);
    const awning = new THREE.InstancedMesh(awningGeo, matAwning(), kiosks.length);
    body.castShadow = true;
    awning.castShadow = true;
    // couleurs passées par le soleil (pas de saturation néon)
    // (bleu un peu plus franc : le bleu passé #8FB0C9 se lisait comme un cube gris au couchant)
    const pal = [0xd9a07a, 0xe8c27c, 0x6f9cc4, 0x9fc29a, 0xd98c7a, 0xeadca0];
    // le caniveau ouvert recule les kiosques ; une dalle l'enjambe
    const kioskOff = (z: number) => (openGutter(z) ? 11.6 : 11.2);
    const slabs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.9, 0.07, 1.3), matPlain(0x77716a, 0.95), kiosks.length);
    slabs.count = 0;
    kiosks.forEach((ks, i) => {
        const yaw = yawAt(ks.z) + (ks.side > 0 ? -Math.PI / 2 : Math.PI / 2);
        if (openGutter(ks.z)) put(slabs, slabs.count++, at(ks.z, ks.side * 10.22, 0.27), yawAt(ks.z));
        const p = at(ks.z, ks.side * kioskOff(ks.z), 1.2);
        put(body, i, p, yaw);
        body.setColorAt(i, new THREE.Color(pal[(ks.k + i) % pal.length]));
        const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
        put(awning, i, p.clone().addScaledVector(fwd, 1.5).add(new THREE.Vector3(0, 1.4, 0)), yaw);
        awning.setColorAt(i, new THREE.Color(pal[(ks.k + i + 2) % pal.length]));
    });
    g.add(body, awning, slabs);
    // fatapera (réchaud à charbon) devant une gargote sur deux, avec son filet de fumée
    const stoves = kiosks.filter((ks, i) => ks.k < 3 && i % 2 === 0);
    const stoveMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.17, 0.12, 0.3, 8), matPlain(0x33261f, 0.9), stoves.length);
    stoves.forEach((ks, i) => {
        const p = at(ks.z + 0.9, ks.side * 9.72, 0.41);
        put(stoveMesh, i, p, 0);
        smokeSources.push({ x: p.x, y: p.y + 0.2, z: p.z });
    });
    g.add(stoveMesh);
    zones.sort((a, b) => a.z - b.z);
    smokeSources.sort((a, b) => a.z - b.z);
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
            put(im, j, at(ks.z, ks.side * kioskOff(ks.z), 2.7).addScaledVector(fwd, 1.1), yaw);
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
    // 3 touffes cabossées plutôt qu'un ovoïde lisse (≈ 240 triangles par arbre au lieu de 80)
    const euca = puffCrown([[0, 1.5, 0, 2.0], [1.1, -0.9, 0.5, 1.8], [-0.9, -1.4, -0.6, 1.7]], [1, 1.35, 1], -3.5, 4);
    const crowns = new THREE.InstancedMesh(euca, matPlain(0x56775a, 0.9, 0, { vertexColors: true }), trees.length);
    trunks.castShadow = true;
    crowns.castShadow = true;
    trees.forEach((t, i) => {
        const p = terrainPoint(t.z, t.off);
        const sc = 0.8 + t.r * 4;
        put(trunks, i, new THREE.Vector3(p.x, p.y + 5.5 * sc, p.z), 0, sc, sc, sc);
        put(crowns, i, new THREE.Vector3(p.x, p.y + 11.5 * sc, p.z), t.r * 60, sc, sc, sc);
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
            ph: rnd(i) * 6,
            mind: createPedMind(i)
        };
    });

    let clock = 0;
    return {
        zones,
        smokeSources,
        update(dt, playerZ, accident, env) {
            hillChunks.update(playerZ);
            litterChunks.update(playerZ);
            gutterChunks.update(playerZ);
            clock += dt;
            // déchets flottants : seuls ceux proches du joueur sont instanciés
            floatMesh[0].count = floatMesh[1].count = 0;
            for (let i = firstFrom(floaters, playerZ - 40); i < floaters.length && floaters[i].z < playerZ + 60; i++) {
                const f = floaters[i];
                const m = floatMesh[f.bag ? 1 : 0];
                if (m.count >= FLOATERS) continue;
                d.position.set(f.x + Math.sin(clock * 0.21 + i) * 0.07, f.y + Math.sin(clock * 0.9 + i * 2) * 0.006, f.z + Math.sin(clock * 0.13 + i * 3) * 0.25);
                d.rotation.set(0, f.yaw + Math.sin(clock * 0.17 + i) * 0.5, 0);
                d.scale.set(1, 1, 1);
                d.updateMatrix();
                m.setMatrixAt(m.count++, d.matrix);
            }
            floatMesh[0].instanceMatrix.needsUpdate = floatMesh[1].instanceMatrix.needsUpdate = true;

            for (const p of peds) {
                const witness = !!accident && Math.hypot(road.getRoadX(p.z) + p.off - accident.x, p.z - accident.z) < 15;
                const dz = Math.abs(p.z - playerZ);
                const dirZ = p.v > 0 ? 1 : -1;
                const pos = p.rig.group.position;
                const near = dz <= PERSON_ANIM_RADIUS;
                const before = p.mind.dodge;
                const pace = env && near && !witness ? thinkPedestrian(p.mind, env, pos.x, pos.y, pos.z, p.off, dirZ, dt) : 1;
                const step = Math.abs(p.v) * pace * dt;
                if (!witness) {
                    p.z += dirZ * step;
                    if (p.z < 30) p.v = Math.abs(p.v);
                    else if (p.z > L - 30) p.v = -Math.abs(p.v);
                }
                const vis = dz < 150;
                p.rig.group.visible = vis;
                if (!vis) continue;
                const lane = p.off + p.mind.dodge;
                const m = road.getRoadSlopeX(p.z);
                const len = Math.hypot(m, 1);
                pos.set(road.getRoadX(p.z) + lane / len, road.getRoadY(p.z) + 0.26, p.z - (m * lane) / len);
                if (witness && accident) {
                    p.rig.group.rotation.y = Math.atan2(accident.x - pos.x, accident.z - pos.z);
                    animatePersonIdle(p.rig, clock + p.ph);
                    continue;
                }
                // le corps suit la trajectoire de contournement
                const swerve = step > 0 ? THREE.MathUtils.clamp(Math.atan2(p.mind.dodge - before, step), -0.5, 0.5) : 0;
                p.rig.group.rotation.y = yawAt(p.z) + (dirZ > 0 ? 0 : Math.PI) + swerve * dirZ;
                if (!near) continue;
                // cadence de pas proportionnelle à la vitesse de marche
                p.ph += step * 3.35;
                animatePersonWalk(p.rig, p.ph);
                posePedestrian(p.mind, p.rig);
            }
        }
    };
}

/** Hauteur monde de la plaine de base des lignes de Tana (tanaCity) : là où le relief descend plus bas, c'est elle qu'on voit. */
export const CITY_GROUND_Y = -1.35;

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
        if (a <= 14 && hasOpenGutter(sectors, z)) return -0.12;
        if (line.hasRicePaddies && off < -12 && z > paddyStart && z < paddyEnd) return -1.8 - Math.min(3.8, (a - 14) * 0.055);
        const df = Math.min(1, (a - 10) / 55);
        const h = (n * 0.72 + (a > 45 ? (a - 45) * 0.24 : 0)) * df + (line.id === 'ligne-194' ? 5.2 * df : 0);
        // en ville, jamais sous la plaine de base : elle recouvrait le bas des maisons posées dans les creux
        return tana ? Math.max(h, CITY_GROUND_Y + 0.3 - road.getRoadY(z)) : h;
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
