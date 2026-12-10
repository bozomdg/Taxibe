/**
 * tools/streetCheck.ts — Banc du réseau de rues (phase 3, src/engine/streets.ts).
 *
 * Vérifie les repères de la ruelle, son profil (rampe, pente bornée, terrain jamais au-dessus),
 * le changement de rue au carrefour, un vrai virage dans la ruelle et la sortie avec la physique du
 * jeu, le choix du carrefour et l'itinéraire (virages, demi-tours).
 *
 *   npx esbuild tools/streetCheck.ts --bundle --platform=node --outfile=streetCheck.cjs && node streetCheck.cjs
 */
import { TAXIBE_LINES, TAXIBE_VEHICLES } from '../src/data/madagascarData';
import { createInitialPhysicsState, stepVehiclePhysics, type RoadQuery } from '../src/engine/vehiclePhysics';
import {
  STREET,
  alignTo,
  chooseJunction,
  makeSideStreet,
  pickStreet,
  planRoute,
  roadYawOf,
  streetHeight,
  streetToWorld,
  toLineFrame,
  toStreetFrame,
  worldToStreet,
  wrapAngle,
  type StreetNet
} from '../src/engine/streets';

let failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'OK    ' : 'ÉCHEC '} ${name}${detail ? ` — ${detail}` : ''}`);
};
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;

// ligne droite le long de +z, légèrement inclinée en x pour éprouver les repères
const SLOPE = 0.05;
const line: RoadQuery = {
  getRoadX: (z) => 10 + z * SLOPE,
  getRoadY: () => 0,
  getRoadSlopeX: () => SLOPE,
  getRoadCurvature: () => 0
};
const LEN = 1000;
const ZJ = 300;
const left = makeSideStreet(1, 'ruelle', line, ZJ, 1, () => 0);
const net: StreetNet = { road: line, length: LEN, streets: [left] };

// 1. Repères
{
  const p = streetToWorld(left, 12.5, -3.2);
  const q = worldToStreet(left, p.x, p.z);
  check('Repère de la ruelle : aller-retour monde', near(q.s, 12.5) && near(q.l, -3.2));
  const a = streetToWorld(left, 0, 0);
  const b = streetToWorld(left, 10, 0);
  const tx = 1 / Math.hypot(SLOPE, 1);
  const dot = ((b.x - a.x) / 10) * (SLOPE * tx) + ((b.z - a.z) / 10) * tx;
  check(
    'Ruelle perpendiculaire à la ligne, côté +x, origine sur l\'axe',
    near(a.x, line.getRoadX(ZJ)) && near(a.z, ZJ) && Math.abs(dot) < 1e-9 && b.x > a.x,
    `produit scalaire ${dot.toExponential(1)}`
  );
  const fwd = { x: Math.sin(left.yaw), z: Math.cos(left.yaw) };
  check('Cap de +s : (sin, cos) du cap', near(fwd.x, (b.x - a.x) / 10) && near(fwd.z, (b.z - a.z) / 10));
}

// 2. Profil en long
{
  const hilly = makeSideStreet(2, 'côte', line, ZJ, -1, (s) => (s > 20 ? (s - 20) * 0.3 : 0));
  const y0 = line.getRoadY(ZJ);
  check('Profil : au niveau de la ligne jusqu\'à la rampe', near(streetHeight(hilly, 2), y0) && near(streetHeight(hilly, STREET.rampFrom), y0));
  check(
    'Profil : le pavé de la rampe passe au-dessus du trottoir de la ligne (+0,26)',
    near(streetHeight(hilly, STREET.rampTo), y0 + STREET.rampH) && streetHeight(hilly, 8) + STREET.lift > y0 + 0.28
  );
  // relief le plus raide permis jusqu'à la colonne 14 : il ne doit pas percer le trottoir de la ligne au coin
  const steepest = makeSideStreet(3, 'raide', line, ZJ, 1, () => 50);
  const chordAt = (s: number) => y0 - 0.12 + (streetHeight(steepest, 14) - 0.15 - (y0 - 0.12)) * ((s - 6.6) / (14 - 6.6));
  check('Profil : au coin, le relief reste sous le trottoir de la ligne', chordAt(9.9) < y0 + 0.26, `${(chordAt(9.9) - y0).toFixed(3)} m`);
  let worst = 0;
  for (let s = STREET.flatTo; s < 70; s += 0.5) worst = Math.max(worst, Math.abs(streetHeight(hilly, s + 0.5) - streetHeight(hilly, s)) / 0.5);
  check('Profil : pente bornée sur un relief à 30 %', worst <= STREET.maxGrade + 1e-9, `pente max ${(worst * 100).toFixed(1)} %`);
  // le terrain aplani vaut profil − 0,15 aux colonnes 14, 34, 70 et reste naturel (y0 − 0,12) à 6,6 :
  // entre deux colonnes il est linéaire, il ne doit jamais dépasser la chaussée
  const cols = [6.6, 14, 34, 70];
  const tY = (c: number) => (c === 6.6 ? y0 - 0.12 : streetHeight(hilly, c) - 0.15);
  let poke = -Infinity;
  for (let i = 0; i + 1 < cols.length; i++) {
    for (let s = cols[i]; s <= cols[i + 1]; s += 0.1) {
      const t = (s - cols[i]) / (cols[i + 1] - cols[i]);
      poke = Math.max(poke, tY(cols[i]) + (tY(cols[i + 1]) - tY(cols[i])) * t - streetHeight(hilly, s));
    }
  }
  check('Profil : le terrain aplani reste sous la chaussée', poke < 0, `au plus ${poke.toFixed(3)} m`);
}

// 3. Changement de repère et choix de la rue
{
  const pose = { z: 296.4, laneOffset: 3.1, routeDir: 1 as 1 | -1, headingRel: 0.7 };
  const x = line.getRoadX(pose.z) + pose.laneOffset;
  const yaw = roadYawOf(net, 0, pose.z, 1) + pose.headingRel;
  const p = { ...pose };
  toStreetFrame(net, left, p);
  const w = streetToWorld(left, p.z, p.laneOffset);
  const yawL = roadYawOf(net, 1, 0, p.routeDir) + p.headingRel;
  check('Ligne → ruelle : même point et même cap', near(w.x, x) && near(w.z, pose.z) && near(wrapAngle(yawL - yaw), 0));
  toLineFrame(net, left, p, yawL);
  check(
    'Ruelle → ligne : on retrouve la projection',
    near(p.z, pose.z) && near(p.laneOffset, pose.laneOffset) && p.routeDir === 1 && near(p.headingRel, pose.headingRel)
  );

  const yawMain = roadYawOf(net, 0, ZJ, 1);
  const at = (s: number, l: number) => streetToWorld(left, s, l);
  const c1 = at(4, 1);
  check('Tout droit au carrefour : on reste sur la ligne', pickStreet(net, 0, c1.x, c1.z, yawMain + 0.3) === 0);
  check('Cap à 45° : pas encore de changement (hystérésis)', pickStreet(net, 0, c1.x, c1.z, yawMain + Math.PI / 4) === 0);
  check('Cap à 52° vers la ruelle : on passe dans la ruelle', pickStreet(net, 0, c1.x, c1.z, yawMain + 0.91) === 1);
  const far = at(20, 1);
  check('Même cap hors du carrefour : on reste sur la ligne', pickStreet(net, 0, far.x, far.z, yawMain + 0.91) === 0);
  check('Dans la ruelle, cap le long : on y reste', pickStreet(net, 1, c1.x, c1.z, left.yaw + Math.PI + 0.2) === 1);
  check('Sortie, cap tourné de 52° : retour sur la ligne', pickStreet(net, 1, c1.x, c1.z, left.yaw + Math.PI - 0.91) === 0);
  check('Sortie trop loin du bord : on reste dans la ruelle', pickStreet(net, 1, far.x, far.z, left.yaw + Math.PI - 0.91) === 1);
  const a = alignTo(net, 1, 0, yawMain + 0.91);
  check('Après le changement, l\'écart de cap est sous la butée de la physique', Math.abs(a.rel) < 0.95 - STREET.hysteresis, `${a.rel.toFixed(2)} rad`);
}

// 4. Vrai virage avec la physique du jeu, puis sortie à droite vers l'autre sens
{
  const vehicle = TAXIBE_VEHICLES[0];
  const busLine = TAXIBE_LINES[0];
  const phys = createInitialPhysicsState(250, -2.6);
  let cur = 0;
  let now = 0;
  let prev = { x: line.getRoadX(phys.z) + phys.laneOffset, z: phys.z, yaw: roadYawOf(net, 0, phys.z, 1) };
  let maxJump = 0;
  let maxTurn = 0;
  let switches = 0;
  let ramp = 0;
  /** un pas du jeu : repère de la rue courante, physique, retour à la projection, changement de rue */
  const step = (target: { x: number; z: number }, kmh: number) => {
    const st = cur > 0 ? net.streets[cur - 1] : null;
    if (st) toStreetFrame(net, st, phys);
    const x0 = st ? streetToWorld(st, phys.z, phys.laneOffset).x : line.getRoadX(phys.z) + phys.laneOffset;
    const z0 = st ? streetToWorld(st, phys.z, phys.laneOffset).z : phys.z;
    const err = wrapAngle(Math.atan2(target.x - x0, target.z - z0) - prev.yaw);
    const slow = phys.vForward * 3.6 > kmh;
    now += 1000 / 60;
    const res = stepVehiclePhysics(
      phys,
      {
        throttle: !slow,
        brake: slow,
        left: err > 0.04,
        right: err < -0.04,
        handbrake: false,
        throttleAmount: slow ? 0 : 0.6,
        brakeAmount: slow ? 0.3 : 0,
        clutch: 0,
        choke: 0,
        starter: false,
        shiftUp: false,
        shiftDown: false,
        assist: true
      },
      vehicle,
      busLine,
      st ? st.query : line,
      [],
      6,
      3.2,
      1.9,
      0.4,
      1 / 60,
      now
    );
    let yaw = res.roadYaw + phys.headingRel;
    if (st) {
      phys.z = Math.min(STREET.sMax, Math.max(STREET.sMin, phys.z));
      ramp = Math.max(ramp, st.query.getRoadY(phys.z));
      yaw += st.yaw;
      toLineFrame(net, st, phys, yaw);
    }
    const x = line.getRoadX(phys.z) + phys.laneOffset;
    maxJump = Math.max(maxJump, Math.hypot(x - prev.x, phys.z - prev.z) - Math.abs(phys.vForward) / 60);
    maxTurn = Math.max(maxTurn, Math.abs(wrapAngle(yaw - prev.yaw)));
    prev = { x, z: phys.z, yaw };
    const next = pickStreet(net, cur, x, phys.z, yaw);
    if (next !== cur) switches++;
    cur = next;
  };
  // approche sur la voie de droite puis virage à gauche vers l'axe de la ruelle
  for (let i = 0; i < 60 * 40 && phys.z < ZJ - 9; i++) step({ x: line.getRoadX(phys.z + 20) - 2.6, z: phys.z + 20 }, 20);
  // poursuite de la voie de droite de la ruelle, 12 m devant
  for (let i = 0; i < 60 * 25 && !(cur === 1 && worldToStreet(left, prev.x, prev.z).s > 40); i++) {
    step(streetToWorld(left, Math.max(0, worldToStreet(left, prev.x, prev.z).s) + 12, -1.6), 18);
  }
  const inSide = worldToStreet(left, prev.x, prev.z);
  check(
    'Virage à gauche dans la ruelle avec la physique du jeu',
    cur === 1 && inSide.s > 40 && Math.abs(inSide.l) < STREET.half && switches === 1,
    `rue ${cur}, s ${inSide.s.toFixed(1)}, l ${inSide.l.toFixed(2)}, ${switches} changement(s)`
  );
  check('Trajectoire continue au changement de repère', maxJump < 0.02 && maxTurn < 0.05, `saut ${(maxJump * 100).toFixed(2)} cm, cap ${maxTurn.toFixed(3)} rad/pas`);
  check('La caisse monte la rampe de la ruelle', ramp >= STREET.rampH - 1e-6, `${ramp.toFixed(2)} m`);

  // demi-tour posé (le jeu le fait seul au fond) puis sortie : à droite, vers -z, voie de droite (+2,6)
  phys.vForward = 0;
  phys.yawRate = 0;
  phys.vLateral = 0;
  {
    const st = left;
    toStreetFrame(net, st, phys);
    phys.routeDir = -1;
    phys.headingRel = 0;
    phys.laneOffset = 1.6;
    toLineFrame(net, st, phys, st.yaw + Math.PI);
    prev = { x: line.getRoadX(phys.z) + phys.laneOffset, z: phys.z, yaw: st.yaw + Math.PI };
  }
  switches = 0;
  maxJump = 0;
  maxTurn = 0;
  for (let i = 0; i < 60 * 30 && !(cur === 0 && prev.z < ZJ - 45); i++) {
    const target =
      cur === 1 && worldToStreet(left, prev.x, prev.z).s > 12
        ? streetToWorld(left, 0, 1.6)
        : { x: line.getRoadX(prev.z - 10) + 2.6, z: prev.z - 10 };
    step(target, 18);
  }
  // en allant vers -z, la moitié droite de la chaussée est côté +x
  check(
    'Sortie à droite sur la ligne, dans l\'autre sens, à droite de la chaussée',
    cur === 0 && phys.routeDir === -1 && phys.laneOffset > 0.5 && phys.laneOffset < 5 && switches === 1,
    `rue ${cur}, sens ${phys.routeDir}, voie ${phys.laneOffset.toFixed(2)}, ${switches} changement(s)`
  );
  check('Sortie continue', maxJump < 0.02 && maxTurn < 0.05, `saut ${(maxJump * 100).toFixed(2)} cm, cap ${maxTurn.toFixed(3)} rad/pas`);
}

// 5. Choix du carrefour
{
  const q = {
    road: line,
    routeLength: LEN,
    busy: [{ z: 402, r: 50 }],
    blocked: [{ from: 500, to: 600, side: 0 as const }],
    ground: () => 0,
    from: 380
  };
  const j = chooseJunction(q);
  check('Carrefour : premier z libre après la maison, sur une rangée du terrain', j !== null && j.zJ === 456 && j.zJ % 6 === 0, `z ${j?.zJ}`);
  const j2 = chooseJunction({ ...q, from: 470, busy: [] });
  check('Carrefour : jamais dans un tronçon fermé (tunnel) ni à moins de 30 m', j2 !== null && (j2.zJ < 470 || j2.zJ > 630), `z ${j2?.zJ}`);
  const lake = chooseJunction({ ...q, from: 520, blocked: [{ from: 500, to: 600, side: -1 }] });
  check('Carrefour : côté du lac fermé, on prend l\'autre côté', lake !== null && lake.zJ === 522 && lake.side === 1, `z ${lake?.zJ}, côté ${lake?.side}`);
  const steep = chooseJunction({ ...q, from: 150, busy: [], ground: (_z: number, off: number) => (off < 0 ? Math.abs(off) * 0.5 : 0) });
  check('Carrefour : côté où la ruelle colle au relief', steep !== null && steep.side === 1);
  check('Carrefour : aucun si tout est pris', chooseJunction({ ...q, busy: [{ z: 500, r: 1000 }] }) === null);
}

// 6. Itinéraire
{
  const go = planRoute(net, { street: 0, s: 100, dir: 1 }, { street: 0, s: 250 });
  check('Itinéraire : tout droit sur la ligne', go?.kind === 'arrive' && near(go.dist, 150), `${go?.kind} ${go?.dist}`);
  const into = planRoute(net, { street: 0, s: 100, dir: 1 }, { street: 1, s: 50 });
  check('Itinéraire : à gauche dans la ruelle (côté +x en allant vers +z)', into?.kind === 'left' && near(into.dist, 200) && near(into.total, 250), `${into?.kind} ${into?.dist}`);
  const intoBack = planRoute(net, { street: 0, s: 500, dir: -1 }, { street: 1, s: 50 });
  check('Itinéraire : à droite dans la ruelle dans l\'autre sens', intoBack?.kind === 'right' && near(intoBack.dist, 200));
  const out = planRoute(net, { street: 1, s: 40, dir: -1 }, { street: 0, s: 100 });
  check('Itinéraire : sortie de la ruelle à droite vers -z', out?.kind === 'right' && near(out.dist, 40) && near(out.total, 240), `${out?.kind} ${out?.dist} ${out?.total}`);
  const behind = planRoute(net, { street: 0, s: 280, dir: 1 }, { street: 0, s: 200 });
  check(
    'Itinéraire : cible derrière, demi-tour par la ruelle plutôt qu\'au terminus',
    behind?.kind === 'left' && near(behind.dist, 20) && near(behind.total, 20 + 54 * 2 + 100),
    `${behind?.kind} ${behind?.dist} ${behind?.total}`
  );
  const deep = planRoute(net, { street: 1, s: 30, dir: 1 }, { street: 0, s: 600 });
  check('Itinéraire : dans la ruelle vers le fond, demi-tour d\'abord', deep?.kind === 'uturn' && near(deep.dist, 24) && deep.street === 1);
  const pastJ = planRoute(net, { street: 0, s: 700, dir: 1 }, { street: 0, s: 400 });
  check('Itinéraire : plus de ruelle devant, demi-tour au terminus', pastJ?.kind === 'uturn' && pastJ.street === 0 && near(pastJ.dist, LEN - 12 - 700));
  // sortir puis rentrer aussitôt n'est pas un demi-tour : il faut aller au bout de la ligne et revenir
  const back = planRoute(net, { street: 1, s: 14, dir: -1 }, { street: 1, s: 60 });
  check(
    'Itinéraire : retour au fond de la ruelle en la quittant, par le terminus le plus proche',
    back?.kind === 'right' && near(back.dist, 14) && near(back.total, 14 + (ZJ - 12) * 2 + 60),
    `${back?.kind} ${back?.dist} ${back?.total}`
  );
  const here = planRoute(net, { street: 0, s: 400, dir: -1 }, { street: 0, s: 400 });
  check('Itinéraire : déjà arrivé', here?.kind === 'arrive' && here.dist === 0);
  check('Itinéraire : tracé monde du départ à l\'arrivée', (into?.path.length ?? 0) > 5 && near(into!.path[0].z, 100));
}

console.log(failed ? `\n${failed} échec(s)` : '\nTout passe.');
if (failed) process.exitCode = 1;
