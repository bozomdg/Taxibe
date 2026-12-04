// =====================================================================
// Lightweight "ghost taxibe" rig used to render remote multiplayer
// players. Deliberately simpler than buildMalagasyTaxibe:
//   - no articulated passengers, no receveur
//   - no held items / smoke puffs
//   - just a chassis, four wheels, head/tail lights, and a floating
//     name label
// Several of these will be instantiated per session so cost matters.
// =====================================================================
import * as THREE from 'three';

export interface GhostTaxibeRig {
  root: THREE.Group;
  chassis: THREE.Group;
  wheelMeshes: THREE.Group[];
  brakeLightMat: THREE.MeshStandardMaterial;
  nameSprite: THREE.Sprite;
  /** Render-side interpolated state. */
  renderZ: number;
  renderLane: number;
  renderYaw: number;
  /** Last authoritative snapshot we've seen. */
  targetZ: number;
  targetLane: number;
  targetYaw: number;
  targetVForward: number;
  targetBraking: boolean;
  targetRouteDir: 1 | -1;
  targetSteer: number;
  /** When the latest snapshot arrived, local ms clock. */
  lastSnapAt: number;
  /** Last applied horn pulse timestamp (for visual honk flash). */
  lastHornAt: number;
  dispose(): void;
}

function createNameSprite(name: string, color: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Pill background
  const radius = 32;
  ctx.fillStyle = 'rgba(28, 22, 19, 0.85)';
  ctx.strokeStyle = color;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(radius, 10);
  ctx.lineTo(canvas.width - radius, 10);
  ctx.quadraticCurveTo(canvas.width - 10, 10, canvas.width - 10, radius + 10);
  ctx.lineTo(canvas.width - 10, canvas.height - radius - 10);
  ctx.quadraticCurveTo(canvas.width - 10, canvas.height - 10, canvas.width - radius, canvas.height - 10);
  ctx.lineTo(radius, canvas.height - 10);
  ctx.quadraticCurveTo(10, canvas.height - 10, 10, canvas.height - radius - 10);
  ctx.lineTo(10, radius + 10);
  ctx.quadraticCurveTo(10, 10, radius, 10);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#FAF6F0';
  ctx.font = 'bold 44px "Inter", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name.slice(0, 16), canvas.width / 2, canvas.height / 2 + 4);

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(5.0, 1.25, 1);
  sprite.renderOrder = 999;
  return sprite;
}

export function buildGhostTaxibe(name: string, colorHex: string): GhostTaxibeRig {
  const root = new THREE.Group();
  const chassis = new THREE.Group();
  root.add(chassis);

  const color = new THREE.Color(colorHex);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: color.getHex(),
    roughness: 0.55,
    metalness: 0.12
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: color.clone().multiplyScalar(0.75).getHex(),
    roughness: 0.6
  });
  const windowMat = new THREE.MeshStandardMaterial({
    color: 0x1b2a40,
    emissive: 0x0b1522,
    emissiveIntensity: 0.6,
    roughness: 0.35,
    metalness: 0.4
  });
  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0x7f1d1d,
    emissive: 0x450a0a,
    emissiveIntensity: 0.35
  });

  // Main body
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.65, 5.0), bodyMat);
  body.position.y = 1.2;
  body.castShadow = true;
  chassis.add(body);

  // Windshield band
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.75, 1.1), windowMat);
  windshield.position.set(0, 1.8, 1.15);
  chassis.add(windshield);

  // Side windows
  const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6, 3.0), windowMat);
  sideL.position.set(1.08, 1.85, -0.2);
  chassis.add(sideL);
  const sideR = sideL.clone();
  sideR.position.x = -1.08;
  chassis.add(sideR);

  // Roof rack hint
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.14, 4.3), roofMat);
  roof.position.y = 2.28;
  chassis.add(roof);

  // Front "windshield visor" with team color accent
  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(2.08, 0.2, 0.1),
    new THREE.MeshStandardMaterial({
      color: color.clone().offsetHSL(0.03, 0.1, 0.1).getHex(),
      emissive: color.getHex(),
      emissiveIntensity: 0.5,
      roughness: 0.5
    })
  );
  stripe.position.set(0, 2.18, 1.72);
  chassis.add(stripe);

  // Brake lights
  const brakeL = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.22, 0.08), brakeLightMat);
  brakeL.position.set(-0.75, 1.2, -2.52);
  chassis.add(brakeL);
  const brakeR = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.22, 0.08), brakeLightMat);
  brakeR.position.set(0.75, 1.2, -2.52);
  chassis.add(brakeR);

  // Headlights
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xfffbeb,
    emissive: 0xfff2b2,
    emissiveIntensity: 0.9
  });
  [-0.68, 0.68].forEach((x) => {
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.22, 0.08), headMat);
    h.position.set(x, 1.1, 2.52);
    chassis.add(h);
  });

  // Wheels
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.9 });
  const wheelMeshes: THREE.Group[] = [];
  const wheelOffsets: [number, number][] = [
    [0.95, 1.55],   // FL
    [-0.95, 1.55],  // FR
    [0.95, -1.55],  // RL
    [-0.95, -1.55]  // RR
  ];
  for (const [x, z] of wheelOffsets) {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.42, z);
    const wheel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.42, 0.26, 18),
      wheelMat
    );
    wheel.rotation.z = Math.PI / 2;
    wheel.castShadow = true;
    pivot.add(wheel);
    chassis.add(pivot);
    wheelMeshes.push(pivot);
  }

  // Floating name label
  const nameSprite = createNameSprite(name, colorHex);
  nameSprite.position.y = 3.55;
  root.add(nameSprite);

  const rig: GhostTaxibeRig = {
    root,
    chassis,
    wheelMeshes,
    brakeLightMat,
    nameSprite,
    renderZ: 0,
    renderLane: 0,
    renderYaw: 0,
    targetZ: 0,
    targetLane: 0,
    targetYaw: 0,
    targetVForward: 0,
    targetBraking: false,
    targetRouteDir: 1,
    targetSteer: 0,
    lastSnapAt: 0,
    lastHornAt: 0,
    dispose() {
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      const spriteMat = nameSprite.material as THREE.SpriteMaterial;
      spriteMat.map?.dispose();
      spriteMat.dispose();
    }
  };
  return rig;
}

/**
 * Shortest angular difference between a and b, in (-PI, PI].
 */
export function shortestAngle(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
