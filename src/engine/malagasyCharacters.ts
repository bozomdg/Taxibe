import * as THREE from 'three';
import { mergeRigid } from './mergeRigid';

export interface ArticulatedPersonRig {
  group: THREE.Group;
  head: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
}

const SKIN_TONES = [0x6d472b, 0x7c5032, 0x56351e, 0x8a5a3a];
const TOP_COLORS = [0xe05a2b, 0xf4a236, 0x2e8b57, 0x2563eb, 0xdb2777, 0xfaf6f0, 0x0f766e];
const PANTS_COLORS = [0x1e293b, 0x334155, 0x3f2e21, 0x1e3a8a, 0x27272a];
const personMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });

/**
 * Builds an articulated 3D Malagasy person with legs, arms, head pivot, torso, lamba shawl / straw hat, or bag.
 * `police` : tenue de la police malgache (képi, chemise bleu ciel, pantalon marine).
 */
export function createArticulatedPerson(seed: number, seated = false, police = false): ArticulatedPersonRig {
  const group = new THREE.Group();

  const skinMat = new THREE.MeshStandardMaterial({
    color: SKIN_TONES[seed % SKIN_TONES.length],
    roughness: 0.72
  });
  const topMat = new THREE.MeshStandardMaterial({
    color: police ? 0x9dbfe0 : TOP_COLORS[(seed * 3) % TOP_COLORS.length],
    roughness: 0.78
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: police ? 0x141a2c : PANTS_COLORS[(seed * 5) % PANTS_COLORS.length],
    roughness: 0.85
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: 0x18181b,
    roughness: 0.9
  });

  // Pelvis / Hips
  const hips = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.2), pantsMat);
  hips.position.y = seated ? 0.42 : 0.78;
  group.add(hips);

  // Torso (slightly tapered chest)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.15, 0.48, 8), topMat);
  torso.scale.set(1.05, 1.0, 0.72);
  torso.position.y = seated ? 0.72 : 1.08;
  torso.castShadow = true;
  group.add(torso);

  // Traditional Malagasy Lamba shawl or backpack on some passengers
  if (police) {
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.05, 8), hairMat);
    belt.scale.set(1.05, 1, 0.74);
    belt.position.y = 0.87;
    group.add(belt);
    [-0.17, 0.17].forEach((x) => {
      const epaulette = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.03, 0.08), pantsMat);
      epaulette.position.set(x, 1.32, 0);
      group.add(epaulette);
    });
  } else if (seed % 2 === 0) {
    const lambaMat = new THREE.MeshStandardMaterial({
      color: seed % 4 === 0 ? 0xfaf6f0 : 0xfde68a,
      roughness: 0.82
    });
    const lamba = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.175, 0.22, 8), lambaMat);
    lamba.scale.set(1.08, 1.0, 0.78);
    lamba.position.y = seated ? 0.8 : 1.16;
    group.add(lamba);
  } else if (!seated && seed % 3 === 1) {
    const pack = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.3, 0.12),
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.8 })
    );
    pack.position.set(0, 1.08, -0.14);
    group.add(pack);
  }

  // Neck + Head Pivot + Hair / Satroka (straw hat)
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.1, 6), skinMat);
  neck.position.y = seated ? 0.99 : 1.35;
  group.add(neck);

  const headPivot = new THREE.Group();
  headPivot.position.y = seated ? 1.02 : 1.38;
  group.add(headPivot);

  const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.135, 10, 10), skinMat);
  headMesh.position.y = 0.09;
  headMesh.castShadow = true;
  headPivot.add(headMesh);

  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
    hairMat
  );
  hair.position.y = 0.105;
  // Basculée vers la nuque : le visage reste dégagé
  hair.rotation.x = -0.5;
  headPivot.add(hair);
  [-0.048, 0.048].forEach((ex) => {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.018, 0.012), hairMat);
    eye.position.set(ex, 0.1, 0.127);
    headPivot.add(eye);
  });

  if (police) {
    // Képi : bandeau sombre, dessus bleu, jugulaire argentée, visière
    const kepi: [number, number, number, number, number, number][] = [
      [0.135, 0.142, 0.12, 0.215, 0, 0x10131c],
      [0.137, 0.137, 0.022, 0.28, 0, 0x2f5fa8],
      [0.146, 0.146, 0.018, 0.168, 0, 0xd8dce2],
      [0.11, 0.11, 0.012, 0.158, 0.08, 0x10131c]
    ];
    kepi.forEach(([top, bottom, h, y, z, color]) => {
      const part = new THREE.Mesh(new THREE.CylinderGeometry(top, bottom, h, 14), new THREE.MeshStandardMaterial({ color }));
      part.position.set(0, y, z);
      headPivot.add(part);
    });
  } else if (!seated && seed % 5 === 0) {
    // Traditional woven straw hat ("Satroka")
    const strawMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.9 });
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.25, 0.025, 12), strawMat);
    brim.position.y = 0.18;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.1, 10), strawMat);
    crown.position.y = 0.23;
    headPivot.add(brim, crown);
  } else if (!seated && seed % 5 === 2) {
    // Sobika (panier tressé) porté sur la tête, plein de légumes
    const basket = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.16, 0.17, 10),
      new THREE.MeshStandardMaterial({ color: 0xc8964f })
    );
    basket.position.y = 0.32;
    const greens = new THREE.Mesh(
      new THREE.SphereGeometry(0.21, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: [0x4d7c0f, 0xdc2626, 0xf59e0b][seed % 3] })
    );
    greens.scale.y = 0.6;
    greens.position.y = 0.4;
    headPivot.add(basket, greens);
  }

  // Jupe (kitamby) pour une personne sur trois
  if (!police && !seated && seed % 3 === 0) {
    const skirt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.28, 0.48, 10, 1),
      new THREE.MeshStandardMaterial({ color: TOP_COLORS[(seed * 3 + 2) % TOP_COLORS.length] })
    );
    skirt.position.y = 0.65;
    group.add(skirt);
  }

  // Arms
  const createArm = (side: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.22, seated ? 0.9 : 1.26, 0);

    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.042, 0.25, 6), topMat);
    upper.position.y = -0.11;
    pivot.add(upper);

    const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.035, 0.24, 6), skinMat);
    fore.position.y = -0.32;
    if (seated) {
      fore.rotation.x = -0.7;
      fore.position.set(0, -0.24, 0.08);
    }
    pivot.add(fore);

    group.add(pivot);
    return pivot;
  };
  const leftArm = createArm(1);
  const rightArm = createArm(-1);

  // Legs
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.85 });
  const createLeg = (side: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.085, seated ? 0.4 : 0.72, 0);

    if (seated) {
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.34, 6), pantsMat);
      thigh.rotation.x = Math.PI / 2;
      thigh.position.set(0, 0, 0.16);
      pivot.add(thigh);

      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.042, 0.34, 6), pantsMat);
      shin.position.set(0, -0.17, 0.32);
      pivot.add(shin);
    } else {
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.052, 0.36, 7), pantsMat);
      thigh.position.y = -0.18;
      thigh.castShadow = true;
      pivot.add(thigh);

      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.042, 0.34, 7), pantsMat);
      shin.position.y = -0.51;
      shin.castShadow = true;
      pivot.add(shin);

      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.17), shoeMat);
      shoe.position.set(0, -0.69, 0.035);
      pivot.add(shoe);
    }

    group.add(pivot);
    return pivot;
  };
  const leftLeg = createLeg(1);
  const rightLeg = createLeg(-1);

  const joints = [headPivot, leftArm, rightArm, leftLeg, rightLeg];
  joints.forEach((joint) => mergeRigid(joint, [], personMat));
  mergeRigid(group, joints, personMat);
  return { group, head: headPivot, leftLeg, rightLeg, leftArm, rightArm };
}

/**
 * Animates walking gait on an articulated person rig.
 */
export function animatePersonWalk(rig: ArticulatedPersonRig, phase: number, amplitude = 0.55) {
  const swing = Math.sin(phase) * amplitude;
  rig.leftLeg.rotation.x = swing;
  rig.rightLeg.rotation.x = -swing;
  rig.leftArm.rotation.x = -swing * 0.75;
  rig.rightArm.rotation.x = swing * 0.75;
}

/** Discussion : les mains parlent, la tête acquiesce. */
export function animatePersonChat(rig: ArticulatedPersonRig, t: number) {
  rig.rightArm.rotation.x = -0.8 + Math.sin(t * 2.3) * 0.4;
  rig.leftArm.rotation.x = -0.3 + Math.sin(t * 1.3 + 2) * 0.25;
  rig.head.rotation.set(Math.sin(t * 1.9) * 0.12, Math.sin(t * 0.8) * 0.25, 0);
}

/** Danse : bras levés, pas marqués en rythme. */
export function animatePersonDance(rig: ArticulatedPersonRig, t: number) {
  const beat = Math.sin(t * 7);
  rig.leftArm.rotation.z = 2.3 + beat * 0.45;
  rig.rightArm.rotation.z = -2.3 + beat * 0.45;
  rig.leftLeg.rotation.x = Math.min(0, -beat) * 0.6;
  rig.rightLeg.rotation.x = Math.min(0, beat) * 0.6;
  rig.head.rotation.z = beat * 0.15;
}

export function resetPersonPose(rig: ArticulatedPersonRig) {
  rig.head.rotation.set(0, 0, 0);
  rig.leftLeg.rotation.x = 0;
  rig.rightLeg.rotation.x = 0;
  rig.leftArm.rotation.x = 0;
  rig.rightArm.rotation.x = 0;
}

export interface ZebuRig {
  group: THREE.Group;
  /** Avant gauche, avant droite, arrière gauche, arrière droite */
  legs: THREE.Group[];
}

/** Peau continue tendue sur des anneaux [z croissant, y, demi-largeur, hauteur vers le haut, vers le bas]. */
function loft(rings: number[][]): THREE.BufferGeometry {
  const N = 12;
  const pos: number[] = [];
  const index: number[] = [];
  rings.forEach(([z, y, w, up, down], r) => {
    for (let k = 0; k < N; k++) {
      const s = Math.sin((k / N) * Math.PI * 2);
      pos.push(Math.cos((k / N) * Math.PI * 2) * w, y + s * (s > 0 ? up : down), z);
      if (!r) continue;
      const a = (r - 1) * N + k;
      const b = (r - 1) * N + ((k + 1) % N);
      index.push(a, b, a + N, b, b + N, a + N);
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** Zébu des Hautes Terres (omby) : bosse, fanon, cornes en lyre. */
export function createZebu(coat: number): ZebuRig {
  const group = new THREE.Group();
  const coatMat = new THREE.MeshStandardMaterial({ color: coat });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x241c18 });
  const add = (parent: THREE.Group, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) => {
    const part = new THREE.Mesh(geo, mat);
    part.position.set(x, y, z);
    part.castShadow = true;
    parent.add(part);
    return part;
  };
  const ball = (w: number, h: number, l: number) => new THREE.SphereGeometry(1, 8, 6).scale(w, h, l);

  add(group, loft([
    [-0.95, 1.14, 0.01, 0.01, 0.01],
    [-0.9, 1.1, 0.13, 0.15, 0.22],
    [-0.74, 1.07, 0.23, 0.25, 0.32],
    [-0.45, 1.05, 0.26, 0.23, 0.34],
    [-0.1, 1.02, 0.3, 0.24, 0.38],
    [0.12, 1.02, 0.28, 0.3, 0.36],
    // Bosse
    [0.22, 1.03, 0.26, 0.45, 0.35],
    [0.34, 1.04, 0.25, 0.53, 0.35],
    [0.46, 1.05, 0.23, 0.44, 0.36],
    [0.58, 1.08, 0.19, 0.27, 0.4],
    // Cou et fanon
    [0.74, 1.14, 0.13, 0.2, 0.42],
    [0.92, 1.24, 0.1, 0.16, 0.34],
    [1.06, 1.34, 0.1, 0.13, 0.2],
    // Tête
    [1.16, 1.38, 0.115, 0.11, 0.17],
    [1.26, 1.35, 0.105, 0.1, 0.16],
    [1.4, 1.27, 0.08, 0.08, 0.11],
    [1.52, 1.21, 0.07, 0.06, 0.08],
    [1.57, 1.19, 0.01, 0.01, 0.01]
  ]), coatMat);
  for (const side of [-1, 1]) {
    add(group, ball(0.12, 0.035, 0.055), coatMat, side * 0.2, 1.4, 1.12).rotation.z = side * -0.25;
    add(group, ball(0.018, 0.018, 0.022), darkMat, side * 0.1, 1.39, 1.25);
  }
  add(group, ball(0.07, 0.065, 0.06), darkMat, 0, 1.2, 1.53);
  add(group, new THREE.CylinderGeometry(0.03, 0.015, 0.66, 5), coatMat, 0, 0.82, -0.95);
  add(group, ball(0.04, 0.13, 0.04), darkMat, 0, 0.46, -0.95);

  // Les deux cornes : un seul arc ouvert vers le haut, affiné jusqu'aux pointes
  const ARC = Math.PI * 1.5;
  const hornGeo = new THREE.TorusGeometry(0.24, 0.036, 6, 20, ARC);
  const pos = hornGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const u = (i % 21) / 20;
    const thin = 1 - 0.9 * Math.abs(2 * u - 1) ** 1.5;
    const cx = 0.24 * Math.cos(u * ARC);
    const cy = 0.24 * Math.sin(u * ARC);
    pos.setXYZ(i, cx + (pos.getX(i) - cx) * thin, cy + (pos.getY(i) - cy) * thin, pos.getZ(i) * thin);
  }
  hornGeo.rotateZ(-Math.PI / 2 - ARC / 2);
  const horns = add(group, hornGeo.scale(1, 1.35, 1), new THREE.MeshStandardMaterial({ color: 0xa8977a }), 0, 1.79, 1.06);
  horns.rotation.x = -0.25;

  const legs = [[0.15, 0.42], [-0.15, 0.42], [0.16, -0.66], [-0.16, -0.66]].map(([x, z]) => {
    const leg = new THREE.Group();
    leg.position.set(x, 0.85, z);
    // Anneaux de haut en bas une fois couchés ; cuisses plus fortes que les épaules
    const t = z > 0 ? 1 : 1.5;
    const shank = loft([
      [-0.24, 0, 0.07, 0.1 * t, 0.1 * t],
      [0, 0, 0.1, 0.12 * t, 0.13 * t],
      [0.22, 0, 0.065, 0.075 * t, 0.09 * t],
      [0.4, -0.01, 0.048, 0.055, 0.065],
      [0.48, -0.01, 0.04, 0.045, 0.045],
      [0.68, 0, 0.035, 0.038, 0.038],
      [0.77, 0.01, 0.045, 0.055, 0.05]
    ]).rotateX(Math.PI / 2);
    add(leg, shank, coatMat);
    add(leg, new THREE.CylinderGeometry(0.048, 0.06, 0.09, 8), darkMat, 0, -0.805, 0.015);
    mergeRigid(leg, [], personMat);
    group.add(leg);
    return leg;
  });
  mergeRigid(group, legs, personMat);
  return { group, legs };
}

/** Pas du zébu : les pattes en diagonale avancent ensemble. */
export function animateZebuWalk(zebu: ZebuRig, phase: number) {
  zebu.legs.forEach((leg, i) => (leg.rotation.x = Math.sin(phase) * (i === 0 || i === 3 ? 0.4 : -0.4)));
}

/** Charrette à zébus (sarety) à l'arrêt, chargée de briques, avec son conducteur. */
export function createZebuCart(): THREE.Group {
  const cart = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x7a5636 });
  const brickMat = new THREE.MeshStandardMaterial({ color: 0xa4492b });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    cart.add(mesh);
    return mesh;
  };
  add(new THREE.BoxGeometry(1.25, 0.07, 2.2), woodMat, 0, 0.95, -2.5);
  for (let k = 0; k < 4; k++) add(new THREE.BoxGeometry(1.08 - k * 0.07, 0.11, 1.5 - k * 0.12), brickMat, (k % 2) * 0.03, 1.04 + k * 0.115, -2.7);
  for (const side of [-1, 1]) {
    for (const y of [1.15, 1.4]) add(new THREE.BoxGeometry(0.04, 0.07, 2.2), woodMat, side * 0.62, y, -2.5);
    for (const z of [-3.5, -2.5, -1.5]) add(new THREE.BoxGeometry(0.06, 0.55, 0.06), woodMat, side * 0.62, 1.18, z);
    const x = side * 0.78;
    add(new THREE.TorusGeometry(0.6, 0.045, 6, 24), woodMat, x, 0.64, -2.5).rotation.y = Math.PI / 2;
    for (let k = 0; k < 5; k++) add(new THREE.BoxGeometry(0.05, 1.18, 0.05), woodMat, x, 0.64, -2.5).rotation.x = (k * Math.PI) / 5;
    const zebu = createZebu(side > 0 ? 0x6f3a20 : 0xb3a591).group;
    zebu.position.x = side * 0.5;
    cart.add(zebu);
  }
  // Essieu, timon, joug posé devant les bosses
  add(new THREE.CylinderGeometry(0.05, 0.05, 1.7, 8), woodMat, 0, 0.64, -2.5).rotation.z = Math.PI / 2;
  add(new THREE.BoxGeometry(0.08, 0.08, 2.35), woodMat, 0, 1.2, -0.4).rotation.x = -0.22;
  add(new THREE.CylinderGeometry(0.045, 0.045, 1.6, 8), woodMat, 0, 1.46, 0.62).rotation.z = Math.PI / 2;
  const driver = createArticulatedPerson(31, true).group;
  driver.position.set(0, 0.63, -1.6);
  cart.add(driver);
  mergeRigid(cart, [], personMat);
  return cart;
}
