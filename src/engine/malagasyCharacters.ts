import * as THREE from 'three';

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

/**
 * Builds an articulated 3D Malagasy person with legs, arms, head pivot, torso, lamba shawl / straw hat, or bag.
 */
export function createArticulatedPerson(seed: number, seated = false): ArticulatedPersonRig {
  const group = new THREE.Group();

  const skinMat = new THREE.MeshStandardMaterial({
    color: SKIN_TONES[seed % SKIN_TONES.length],
    roughness: 0.72
  });
  const topMat = new THREE.MeshStandardMaterial({
    color: TOP_COLORS[(seed * 3) % TOP_COLORS.length],
    roughness: 0.78
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: PANTS_COLORS[(seed * 5) % PANTS_COLORS.length],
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
  if (seed % 2 === 0) {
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
  headPivot.add(hair);

  if (!seated && seed % 5 === 0) {
    // Traditional woven straw hat ("Satroka")
    const strawMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.9 });
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.25, 0.025, 12), strawMat);
    brim.position.y = 0.18;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.1, 10), strawMat);
    crown.position.y = 0.23;
    headPivot.add(brim, crown);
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

export function resetPersonPose(rig: ArticulatedPersonRig) {
  rig.head.rotation.set(0, 0, 0);
  rig.leftLeg.rotation.set(0, 0, 0);
  rig.rightLeg.rotation.set(0, 0, 0);
  rig.leftArm.rotation.set(0, 0, 0);
  rig.rightArm.rotation.set(0, 0, 0);
}