import * as THREE from 'three';
import type { TaxibeLine } from '../data/madagascarData';
import type { RoadQuery } from './vehiclePhysics';
import { type TanaSectors, isOpenLand, lakePlacement, makeLakeBasin, stadiumPlacement, tunnelHillHeight, tunnelHillWeight } from './tanaGeo';
import { animatePersonChat, animatePersonDance, animatePersonWalk, createArticulatedPerson } from './malagasyCharacters';
import { newPerson, type Person } from './people';
import type { Obstacle } from './city/cityStreamer';
import { createLateriteTexture } from './proceduralTextures';
import { addStalls, leafCrown, leafMaterial } from './streetProps';
import { WORLD_Z0, WORLD_Z_AFTER, inApronOpening, inRingSpan, inTerminusFootprint, roadTermini, stationFlatWeight } from './terminus';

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

/** Hauteur de la peinture et des tampons au-dessus de getRoadY (chaussée à +0,04 m) */
const ROAD_PAINT_DY = 0.046;

export interface RoadOverhaul {
    /** t : horloge en secondes, la même pour tous à plusieurs, pour croiser les mêmes passants au même endroit */
    update: (t: number, playerZ: number) => void;
    crowd: Person[];
    /** Mâts des guirlandes : le taxibe s'y cogne */
    solids: Obstacle[];
    /** Pieds des eucalyptus des collines (monde) : la ville en flux les contourne */
    trees: { x: number; z: number }[];
}

/** Là où des piétons (RN7 et rizières : un berger et ses zébus) traversent à l'approche du taxibe */
export const crossingZs = (L: number) => (L > 14000 ? [0.115, 0.33, 0.55, 0.79] : [0.22, 0.49, 0.76]).map((r) => L * r);
/** Contrôles de police, voiture garée sur le trottoir */
export const policeZs = (L: number) => (L > 14000 ? [0.22, 0.66, 0.92] : [0.31, 0.64]).map((r) => L * r);

/** Stations-service : une tous les 4 km environ, là où les deux trottoirs sont libres */
export function fuelZs(
    line: TaxibeLine,
    L: number,
    stopZs: number[],
    crossStreets: { z: number }[],
    S?: TanaSectors
): number[] {
    const busy = [...crossingZs(L), ...policeZs(L), ...stopZs];
    const within = (z: number, a: number, b: number) => z > a && z < b;
    const bad = (z: number) =>
        busy.some((c) => Math.abs(c - z) < 45) ||
        crossStreets.some((c) => Math.abs(c.z - z) < 20) ||
        // Poteaux électriques tous les 52 m
        within(THREE.MathUtils.euclideanModulo(z - 25 + 7, 52), 0, 14) ||
        (line.id === 'kofmad-rn7' && within(z, 150, 400)) ||
        isOpenLand(S, z) ||
        (!!S &&
            (line.id === 'ligne-119'
                ? within(z, S.tunnelStart - 110, S.tunnelEnd + 110) ||
                  within(z, S.lakeStart - 20, S.lakeEnd + 20) ||
                  within(z, S.avenueStart - 20, S.avenueEnd + 20)
                : Math.abs(z - S.stadiumZ) < 100));
    const n = Math.max(1, Math.round(L / 4000));
    return Array.from({ length: n }, (_, i) => {
        const want = ((i + 0.5) / n) * L;
        for (let d = 0; d < L / 2; d += 4) for (const z of [want + d, want - d]) if (z > 150 && z < L - 150 && !bad(z)) return z;
        return want;
    });
}

/** Environnement malgache : trottoirs, marquages, eucalyptus des collines, drapeaux, poteaux, kiosques, piétons. */
export function buildRoadOverhaul(
    scene: THREE.Scene,
    line: TaxibeLine,
    road: RoadQuery,
    L: number,
    stopZs: number[],
    sectors?: TanaSectors,
    /** Vrai si un objet de rayon r posé au sol en (x, z) tomberait sur un nid-de-poule */
    avoid?: (x: number, z: number, r: number) => boolean,
    /** Ruelles transversales, à ne pas boucher */
    crossStreets: { z: number; side: number }[] = []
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
    const termini = roadTermini(road);
    /** Point (z, décalage) sur la place d'une gare routière */
    const onPlaza = (z: number, off: number, margin = 0) => {
        const p = at(z, off);
        return inTerminusFootprint(termini, p.x, p.z, margin);
    };
    const inTunnel = (z: number) => !!sectors && line.id === 'ligne-119' && z > sectors.tunnelStart - 30 && z < sectors.tunnelEnd + 30;
    /** Tunnel + tranchées d'accès maçonnées (cf. tanaGeo.tunnelHillWeight) */
    const inTunnelCut = (z: number) => !!sectors && line.id === 'ligne-119' && z > sectors.tunnelStart - 92 && z < sectors.tunnelEnd + 92;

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

    // 1. Trottoirs dallés en ville, accotements de latérite sur la route nationale
    const paveTex = canvasTex(128, 128, (c) => {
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
    });
    const paveMat = new THREE.MeshStandardMaterial({
        map: line.id === 'kofmad-rn7' ? createLateriteTexture(line.groundHex) : paveTex,
        roughness: 0.95,
        side: THREE.DoubleSide
    });
    for (const side of [1, -1]) {
        // Tronçons continus de trottoir (pas de 2 m) hors anneau et ouverture de l'aire
        let runA = NaN;
        const zA = WORLD_Z0 + 20;
        const zB = L + WORLD_Z_AFTER - 20;
        for (let z = zA; z <= zB + 0.01; z += 2) {
            const ok = z < zB && !inRingSpan(termini, z) && !inApronOpening(termini, z, side, 0.5);
            if (ok && Number.isNaN(runA)) runA = z;
            if (!ok && !Number.isNaN(runA)) {
                if (z - runA >= 2) ribbon(runA, z, side > 0 ? 9.9 : -6.2, side > 0 ? 6.2 : -9.9, 0.16, paveMat);
                runA = NaN;
            }
        }
    }

    // 2. Double ligne jaune continue dans les zones sinueuses (peinture posée sur le bitume)
    const yellow = new THREE.MeshStandardMaterial({
        color: 0xe0a91c,
        roughness: 0.62,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2
    });
    let runStart = -1;
    for (let z = 20; z <= L + 6; z += 6) {
        const on = z <= L && Math.abs(road.getRoadCurvature(z)) > 0.0018 && !nearStop(z, 30);
        if (on && runStart < 0) runStart = z;
        if (!on && runStart >= 0) {
            if (z - runStart >= 30) {
                ribbon(runStart, z, 0.3, 0.16, ROAD_PAINT_DY, yellow);
                ribbon(runStart, z, -0.16, -0.3, ROAD_PAINT_DY, yellow);
            }
            runStart = -1;
        }
    }

    // 3. Plaques d'égout en fonte, au ras du bitume (les rustines et fissures sont
    //    dessinées par le shader de chaussée, en coordonnées monde)
    const coverTex = canvasTex(128, 128, (c) => {
        c.fillStyle = '#2d2e31';
        c.fillRect(0, 0, 128, 128);
        c.strokeStyle = '#55575c';
        c.lineWidth = 3;
        for (const r of [60, 52, 30]) {
            c.beginPath();
            c.arc(64, 64, r, 0, Math.PI * 2);
            c.stroke();
        }
        // Quadrillage antidérapant usé
        c.lineWidth = 2;
        c.strokeStyle = 'rgba(110,112,116,0.7)';
        for (let i = 16; i <= 112; i += 10) {
            c.beginPath();
            c.moveTo(i, 18);
            c.lineTo(i, 110);
            c.moveTo(18, i);
            c.lineTo(110, i);
            c.stroke();
        }
        c.fillStyle = 'rgba(40,30,22,0.35)';
        for (let i = 0; i < 120; i++) c.fillRect((i * 53) % 128, (i * 29) % 128, 4, 3);
    });
    coverTex.userData.relief = 1.1;
    const covers = new THREE.InstancedMesh(
        new THREE.CircleGeometry(0.42, 20),
        new THREE.MeshStandardMaterial({
            map: coverTex,
            roughness: 0.55,
            metalness: 0.35,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2
        }),
        Math.floor(L / 55)
    );
    let nCover = 0;
    for (let i = 0; i < covers.count; i++) {
        const z = 40 + i * 55 + rnd(i * 9) * 20;
        const p = at(z, (i % 2 ? 1 : -1) * 2.7, ROAD_PAINT_DY);
        if (avoid && avoid(p.x, p.z, 0.9)) continue;
        if (inTerminusFootprint(termini, p.x, p.z, 2)) continue;
        put(covers, nCover++, p, yawAt(z), 1, 1, 1, true);
    }
    covers.count = nCover;
    covers.receiveShadow = true;
    g.add(covers);

    // 4. Poteaux électriques + câbles
    const poleZ: number[] = [];
    for (let z = 25 - 52 * 16; z < L + WORLD_Z_AFTER - 60; z += 52) if (!inTunnel(z) && !onPlaza(z, 10.3, 3)) poleZ.push(z);
    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.1, 0.16, 9.6, 6), new THREE.MeshStandardMaterial({ color: 0x6b5a48, roughness: 0.9 }), poleZ.length);
    const cables: number[] = [];
    const pts: THREE.Vector3[] = [];
    poleZ.forEach((z, i) => {
        const p = at(z, 10.3);
        put(poles, i, new THREE.Vector3(p.x, p.y + 3.8, p.z), 0);
        pts.push(p);
    });
    for (let i = 0; i < pts.length - 1; i++) {
        if (poleZ[i + 1] - poleZ[i] > 60) continue;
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

    // 5. Guirlandes de fanions malgaches (blanc / rouge / vert) tendues haut au-dessus de la rue
    const flagZ: number[] = [];
    for (let z = 170; z < L - 60; z += 240) if (!nearStop(z, 45) && !inTunnel(z) && !isOpenLand(sectors, z)) flagZ.push(z);
    const FL = 17;
    const pennant = new THREE.BufferGeometry();
    pennant.setAttribute('position', new THREE.Float32BufferAttribute([-0.17, 0, 0, 0.17, 0, 0, 0, -0.42, 0], 3));
    pennant.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    const flags = new THREE.InstancedMesh(pennant, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.75 }), flagZ.length * FL);
    const fPoles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.1, 8.4, 6), new THREE.MeshStandardMaterial({ color: 0xe5e7eb, roughness: 0.5 }), flagZ.length * 2);
    const fc = [0xf4f2ea, 0xd7261e, 0x007a3d];
    const strings: number[] = [];
    const sag = (t: number) => Math.sin(Math.PI * t) * 0.7;
    flagZ.forEach((z, i) => {
        const a = at(z, 9.2, 8.0);
        const b = at(z, -9.2, 8.0);
        put(fPoles, i * 2, at(z, 9.2, 4.0), 0);
        put(fPoles, i * 2 + 1, at(z, -9.2, 4.0), 0);
        let prev = a.clone();
        for (let k = 1; k <= 12; k++) {
            const p = new THREE.Vector3().lerpVectors(a, b, k / 12);
            p.y -= sag(k / 12);
            strings.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
            prev = p;
        }
        for (let k = 0; k < FL; k++) {
            const t = (k + 0.5) / FL;
            const p = new THREE.Vector3().lerpVectors(a, b, t);
            p.y -= sag(t);
            put(flags, i * FL + k, p, yawAt(z));
            flags.setColorAt(i * FL + k, new THREE.Color(fc[k % 3]));
        }
    });
    const stringGeo = new THREE.BufferGeometry();
    stringGeo.setAttribute('position', new THREE.Float32BufferAttribute(strings, 3));
    g.add(flags, fPoles, new THREE.LineSegments(stringGeo, new THREE.LineBasicMaterial({ color: 0x3a3530 })));

    // 6. Kiosques « hotely » & étals avec enseignes en malgache
    const kiosks: { z: number; side: number; k: number }[] = [];
    for (let z = 40; z < L - 20; z += 18 + rnd(z) * 18) {
        const side = rnd(z * 2.3) < 0.5 ? -1 : 1;
        if (nearStop(z, 22) || inTunnelCut(z) || isOpenLand(sectors, z)) continue;
        if (line.id === 'kofmad-rn7' && z > 170 && z < 330) continue;
        if (crossStreets.some((c) => c.side === side && Math.abs(c.z - z) < 6)) continue;
        kiosks.push({ z, side, k: Math.floor(rnd(z * 4.1) * SIGNS.length) });
    }
    for (let z = WORLD_Z0 + 60; z < L + WORLD_Z_AFTER - 60; z += 34 + rnd(z) * 30) {
        if ((z > -30 && z < L + 20) || isOpenLand(sectors, z)) continue;
        const side = rnd(z * 2.3) < 0.5 ? -1 : 1;
        if (onPlaza(z, side * 11.2, 4)) continue;
        kiosks.push({ z, side: rnd(z * 2.3) < 0.5 ? -1 : 1, k: Math.floor(rnd(z * 4.1) * SIGNS.length) });
    }
    const kioskYaw = (ks: { z: number; side: number }) => yawAt(ks.z) - (ks.side * Math.PI) / 2;
    addStalls(g, kiosks.map((ks) => ({ pos: at(ks.z, ks.side * 11.2, 0.1), yaw: kioskYaw(ks) })));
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
            c.fillText(txt, 128, 42, 232);
            c.strokeStyle = '#fff7e0';
            c.lineWidth = 4;
            c.strokeRect(4, 4, 248, 72);
        });
        const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.4, 0.75), new THREE.MeshBasicMaterial({ map: tex }), list.length);
        list.forEach(({ ks }, j) => {
            const yaw = kioskYaw(ks);
            const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
            put(im, j, at(ks.z, ks.side * 11.2, 2.7).addScaledVector(fwd, 1.1), yaw);
        });
        g.add(im);
    });

    // 7. Eucalyptus des collines (les maisons sont construites en flux par city/cityStreamer)
    const terrainPoint = makeTerrainSampler(line, road, sectors);
    const tS = sectors ? sectors.tunnelStart : 660;
    const tE = sectors ? sectors.tunnelEnd : 960;
    const lS = sectors ? sectors.lakeStart : 1160;
    const lE = sectors ? sectors.lakeEnd : 1640;
    const lakeSide = sectors ? sectors.lakeSide : 1;
    const bS = sectors?.behoririkaStart ?? 3100;
    const bE = sectors?.behoririkaEnd ?? 3600;
    const lakeBasin = makeLakeBasin(sectors, road);
    const inLake = (z: number, off: number) => {
        if (!sectors) return line.id === 'ligne-119' && z > lS && z < lE && Math.sign(off) === lakeSide;
        if (!sectors.lakeOff || Math.sign(off) !== sectors.lakeSide) return false;
        const p = at(z, off);
        return lakeBasin(p.x, p.z) > 0.85;
    };
    // Sur la carte réelle, la colline du tunnel est un vrai relief : les eucalyptus y poussent
    const blocked = (z: number, off: number) =>
        isOpenLand(sectors, z) ||
        inLake(z, off) ||
        (!!sectors?.stadiumZ && off < 0 && off > -110 && Math.abs(z - sectors.stadiumZ) < 66) ||
        (line.id === 'ligne-119' && ((!sectors && z > tS - 60 && z < tE + 60) || (z > bS && z < bE && off > 0))) ||
        (line.id === 'kofmad-rn7' && ((z > 170 && z < 370) || (off < 0 && z > 420 && z < 1300)));

    const rows = [-56, -72, -92, -118, -148, 56, 72, 92, 118, 148];
    const trees: { z: number; off: number; r: number }[] = [];
    for (let z = -13 * 66; z < L + WORLD_Z_AFTER - 40; z += 13) {
        rows.forEach((off, ri) => {
            const r = rnd(z * 0.37 + ri * 13.7);
            if (blocked(z, off) || nearStop(z, 12) || onPlaza(z, off, 8)) return;
            if (r < 0.1 && Math.abs(off) > 40) trees.push({ z: z + r * 30, off: off + r * 20, r });
        });
    }
    const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.3, 11, 5), new THREE.MeshStandardMaterial({ color: 0xcfc3b0 }), trees.length);
    const crowns = new THREE.InstancedMesh(leafCrown([[0, 0, 0, 2.4]], 36, 2), leafMaterial(0x5d8f5a), trees.length);
    trees.forEach((t, i) => {
        const p = terrainPoint(t.z, t.off);
        const sc = 0.8 + t.r * 4;
        put(trunks, i, new THREE.Vector3(p.x, p.y + 5.5 * sc, p.z), 0, sc, sc, sc);
        put(crowns, i, new THREE.Vector3(p.x, p.y + 11.5 * sc, p.z), 0, sc, sc * 1.7, sc);
    });
    g.add(trunks, crowns);
    const treeFeet = trees.map((t) => {
        const p = terrainPoint(t.z, t.off);
        return { x: p.x, z: p.z };
    });

    // 8. Vie des trottoirs : la même troupe accompagne le bus, dans une fenêtre de ±CROWD m
    const CROWD = 130;
    const rural = line.id === 'kofmad-rn7';
    const peds: (Person & { act: 'walk' | 'chat' | 'dance'; z: number; off: number; v: number; shift: number; turn: number; ph: number })[] = [];
    const group = (n: number, act: 'walk' | 'chat' | 'dance') => {
        const i = peds.length;
        const side = rnd(i * 2.9) < 0.5 ? -1 : 1;
        // Suite du nombre d'or : groupes bien répartis, jamais superposés
        const z = ((i * 0.618034) % 1) * 2 * CROWD;
        const off = side * (act === 'walk' ? 7.5 + rnd(i * 7) * 1.6 : 9.3);
        const v = act === 'walk' ? (rnd(i * 2.1) < 0.5 ? -1 : 1) * (0.9 + rnd(i) * 0.7) : 0;
        for (let k = 0; k < n; k++) {
            const person = newPerson(createArticulatedPerson(300 + i + k));
            g.add(person.obj);
            // On papote face à face, on danse tourné vers la rue
            const turn = act === 'walk' ? (v > 0 ? 0 : Math.PI) : act === 'chat' ? k * Math.PI : (-side * Math.PI) / 2;
            peds.push({ ...person, act, z, off, v, shift: (k - (n - 1) / 2) * 0.95, turn, ph: rnd(i + k) * 6 });
        }
    };
    for (let i = 0; i < (rural ? 12 : 24); i++) group(1, 'walk');
    for (let i = 0; i < (rural ? 2 : 6); i++) group(2, 'chat');
    if (!rural) group(4, 'dance');
    const occupied = [...crossingZs(L), ...policeZs(L), ...stopZs];

    return {
        trees: treeFeet,
        crowd: peds,
        solids: flagZ.flatMap((z) => [at(z, 9.2), at(z, -9.2)]).map((p) => ({ x: p.x, z: p.z, r: 0.1 })),
        update(t, playerZ) {
            for (const p of peds) {
                // La rue est peuplée d'un même motif répété tous les 2 × CROWD m : on montre sa part autour du bus
                const z = playerZ - CROWD + THREE.MathUtils.euclideanModulo(p.z + p.v * t - playerZ + CROWD, 2 * CROWD) + p.shift;
                // Dans les rizières on ne fait que passer
                const busy = isOpenLand(sectors, z) ? 0 : Math.min(...occupied.map((c) => Math.abs(c - z)));
                // On passe derrière l'arrêt, la pompe ou la voiture de police ; on ne s'y installe pas
                const off = p.act === 'walk' ? THREE.MathUtils.lerp(9.55, Math.abs(p.off), THREE.MathUtils.smoothstep(busy, 7, 12)) : Math.abs(p.off);
                p.home.copy(at(z, Math.sign(p.off) * off));
                p.yaw = yawAt(z) + p.turn;
                p.obj.visible = !onPlaza(z, p.off, 2) && (p.act === 'walk' || busy > 9);
                if (!p.obj.visible || p.body.state !== 'up' || !p.rig) continue;
                if (p.act === 'walk') animatePersonWalk(p.rig, (t + p.ph) * 5.5);
                else if (p.act === 'chat') animatePersonChat(p.rig, t + p.ph);
                else animatePersonDance(p.rig, t + p.ph);
            }
        }
    };
}

/**
 * Altitude exacte (monde) du maillage de terrain en coordonnées route (z, décalage latéral) :
 * même grille (rangées tous les 6 m depuis z = −120, colonnes fixes) et même découpe en
 * triangles que malagasyWorld — les fondations des maisons tombent pile sur le sol.
 */
export function makeGroundHeight(line: TaxibeLine, road: RoadQuery, sectors?: TanaSectors) {
    const { cols, hAt } = terrainRelief(line, sectors, road);
    const Z0 = WORLD_Z0;
    const STEP = 6;
    return (z: number, off: number) => {
        const f = (z - Z0) / STEP;
        const i = Math.floor(f);
        const u = f - i;
        const za = Z0 + i * STEP;
        const zb = za + STEP;
        const o = Math.max(cols[0], Math.min(cols[cols.length - 1], off));
        let c = 0;
        while (c < cols.length - 2 && o > cols[c + 1]) c++;
        const t = (o - cols[c]) / (cols[c + 1] - cols[c]);
        const ya = road.getRoadY(za);
        const yb = road.getRoadY(zb);
        const A = ya + hAt(za, cols[c]);
        const B = ya + hAt(za, cols[c + 1]);
        const Dd = yb + hAt(zb, cols[c]);
        const E = yb + hAt(zb, cols[c + 1]);
        // Triangles (a, d, b) et (b, d, e) : diagonale b–d
        if (t + u <= 1) return A + (B - A) * t + (Dd - A) * u;
        return E + (Dd - E) * (1 - t) + (B - E) * (1 - u);
    };
}

/** Niveau de l'eau de l'Ikopa, sur la RN7 */
export const ikopaLevel = (road: RoadQuery) => road.getRoadY(260) - 3.6;

/**
 * Relief du terrain en coordonnées route (z, décalage latéral) : formule unique partagée par le
 * maillage (malagasyWorld) et les échantillonneurs (maisons, arbres, étals). Sur la carte réelle :
 * colline lissée au-dessus du tunnel d'Ambohijatovo et vraie cuvette autour du lac Anosy.
 */
export function terrainRelief(line: TaxibeLine, sectors?: TanaSectors, road?: RoadQuery) {
    const tana = !!sectors;
    // Colonnes ±10 sur Tana : le relief ne démarre qu'au pied des murs du tunnel et des tranchées
    const cols = tana
        ? [-700, -420, -260, -180, -120, -70, -34, -14, -10, -6.6, 6.6, 10, 14, 34, 70, 120, 180, 260, 420, 700]
        : [-700, -420, -240, -150, -98, -56, -28, -14, -6.6, 6.6, 14, 28, 56, 98, 150, 240, 420, 700];
    const termini = roadTermini(road);
    const tS = sectors ? sectors.tunnelStart : 660;
    const tE = sectors ? sectors.tunnelEnd : 960;
    const lS = sectors ? sectors.lakeStart : 1160;
    const lE = sectors ? sectors.lakeEnd : 1640;
    const lakeSide = sectors ? sectors.lakeSide : 1;
    const paddyStart = sectors ? sectors.paddyStart : 420;
    const paddyEnd = sectors ? sectors.paddyEnd : 1300;
    const lake = line.hasLakeAnosy ? lakePlacement(sectors, road) : null;
    const basin = lake ? makeLakeBasin(sectors, road) : null;
    const stadium = stadiumPlacement(sectors, road);
    const hAt = (z: number, off: number) => {
        const v = hNatural(z, off);
        if (!termini || !road) return v;
        // Place d'une gare routière : sol ramené au niveau de la chaussée
        const m = road.getRoadSlopeX(z);
        const len = Math.hypot(m, 1);
        const w = stationFlatWeight(termini, road.getRoadX(z) + off / len, z - (m * off) / len);
        return w > 0 ? v + (-0.12 - v) * w : v;
    };
    const hNatural = (z: number, off: number) => {
        const a = Math.abs(off);
        if (a <= 10) return -0.12;
        const n = Math.sin(z * 0.015 + off * 0.045) * 6.5 + Math.cos(z * 0.031 - off * 0.06) * 3.8 + Math.sin(z * 0.007 + off * 0.02) * 8.0;
        if (!sectors) {
            // Ancien repère (sans carte réelle) : règles d'origine
            if (line.id === 'ligne-119' && z > tS && z < tE) return a > 12 ? 12 + (a - 12) * 0.35 + n * 0.3 : 0.2;
            if (line.hasLakeAnosy && (lakeSide > 0 ? off > 12 : off < -12) && z > lS && z < lE) return a > 85 ? Math.max(0, n + 10) : -0.9;
        }
        const df = Math.min(1, (a - 10) / 55);
        // Crête des collines bornée au loin (55 m), relief plus ample au-delà de 300 m
        const ridge = a > 45 ? Math.min(55, (a - 45) * 0.24) : 0;
        const far = a > 300 ? Math.min(1, (a - 300) / 200) * (n * 1.6 + Math.sin(z * 0.0042 + off * 0.004) * 14) : 0;
        let v = (n * 0.72 + ridge + far) * df + (line.id === 'ligne-194' ? 5.2 * df : 0);
        // Bande de rue (trottoir → façades) jamais au-dessus du trottoir : le relief
        // commence derrière la première rangée de maisons
        if (a <= 14.5) v = Math.min(v, 0.1);
        // Fond de vallée à la hauteur h entre za et zb ; ses versants s'adoucissent en s'éloignant de la route
        const valley = (za: number, zb: number, h: number) => {
            v += (h - v) * (1 - THREE.MathUtils.smoothstep(Math.max(za - z, z - zb), 0, 8 + a * 0.5));
        };
        if (sectors?.airportZ) {
            // Plateforme d'Ivato au bout de la ligne, ville basse derrière la gare de Soarano
            valley(sectors.airportZ, Infinity, -0.12);
            valley(-Infinity, -60, -0.12);
        }
        if (line.hasRicePaddies && (tana ? a > 12 : off < -12)) valley(paddyStart, paddyEnd, -1.8 - Math.min(3.8, (a - 14) * 0.055));
        if (line.id === 'kofmad-rn7' && road) {
            valley(186, 312, -4.2);
            // Digue aval : ensuite, la route descend plus bas que la rivière
            v = Math.max(v, ikopaLevel(road) + 0.5 - road.getRoadY(z) - Math.max(0, Math.abs(z - 327) - 3) * 0.45);
        }
        if (!sectors) return v;
        const wt = tunnelHillWeight(line.id, sectors, z, a);
        if (wt > 0) v += (tunnelHillHeight(a, n) - v) * wt;
        if (lake && basin && road && Math.sign(off) === sectors.lakeSide) {
            const m = road.getRoadSlopeX(z);
            const len = Math.hypot(m, 1);
            const w = basin(road.getRoadX(z) + off / len, z - (m * off) / len);
            if (w > 0) v += (lake.floorY - road.getRoadY(z) - v) * w;
        }
        if (stadium && road && off < 0) {
            const m = road.getRoadSlopeX(z);
            const len = Math.hypot(m, 1);
            const e = Math.hypot((road.getRoadX(z) + off / len - stadium.x) / 64, (z - (m * off) / len - stadium.z) / 60);
            // Plaine de Mahamasina ; rien avant 12 m : le trottoir et les étals gardent la pente de la rue
            const w = (1 - THREE.MathUtils.smoothstep(e, 1, 1.5)) * THREE.MathUtils.smoothstep(a, 12, 24);
            v += (stadium.floorY - road.getRoadY(z) - v) * w;
        }
        return v;
    };
    return { cols, hAt };
}

/** Point exact sur le maillage du terrain (même formule de relief que malagasyWorld). */
export function makeTerrainSampler(line: TaxibeLine, road: RoadQuery, sectors?: TanaSectors) {
    const { cols, hAt } = terrainRelief(line, sectors, road);
    const terrainPoint = (zRaw: number, off: number) => {
        const zg = WORLD_Z0 + Math.round((zRaw - WORLD_Z0) / 6) * 6;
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
