export interface Obb2D {
  cx: number;
  cz: number;
  fwdX: number;
  fwdZ: number;
  rightX: number;
  rightZ: number;
  halfLen: number;
  halfWidth: number;
}

export interface ObbOverlap {
  /** Minimum penetration depth along the separating axis (m). */
  pen: number;
  /** Unit normal pointing from box B toward box A. */
  nx: number;
  nz: number;
}

/**
 * Builds a 2D oriented bounding box in the XZ plane from a vehicle's root
 * position, Y-rotation (yaw), and asymmetric front/back extents.
 */
export function makeObb2D(
  worldX: number,
  worldZ: number,
  yaw: number,
  halfWidth: number,
  halfFront: number,
  halfBack: number
): Obb2D {
  const fwdX = Math.sin(yaw);
  const fwdZ = Math.cos(yaw);
  const rightX = fwdZ;
  const rightZ = -fwdX;
  const centerShift = (halfFront - halfBack) * 0.5;
  return {
    cx: worldX + fwdX * centerShift,
    cz: worldZ + fwdZ * centerShift,
    fwdX,
    fwdZ,
    rightX,
    rightZ,
    halfLen: (halfFront + halfBack) * 0.5,
    halfWidth
  };
}

/**
 * Separating Axis Theorem (SAT) overlap test for two 2D OBBs in the XZ plane.
 * Returns null when separated, or the minimum translation vector pushing `a` away from `b`.
 */
export function testObbOverlap(a: Obb2D, b: Obb2D): ObbOverlap | null {
  const dx = a.cx - b.cx;
  const dz = a.cz - b.cz;

  // Quick circle broadphase before checking the 4 axes.
  const maxReachA = a.halfLen + a.halfWidth;
  const maxReachB = b.halfLen + b.halfWidth;
  const reach = maxReachA + maxReachB;
  if (dx * dx + dz * dz > reach * reach) return null;

  let minPen = Infinity;
  let bestNx = 0;
  let bestNz = 1;

  const axes: [number, number][] = [
    [a.fwdX, a.fwdZ],
    [a.rightX, a.rightZ],
    [b.fwdX, b.fwdZ],
    [b.rightX, b.rightZ]
  ];

  for (let i = 0; i < 4; i++) {
    const ux = axes[i][0];
    const uz = axes[i][1];
    const distSigned = dx * ux + dz * uz;
    const dist = Math.abs(distSigned);
    const rA =
      a.halfLen * Math.abs(a.fwdX * ux + a.fwdZ * uz) +
      a.halfWidth * Math.abs(a.rightX * ux + a.rightZ * uz);
    const rB =
      b.halfLen * Math.abs(b.fwdX * ux + b.fwdZ * uz) +
      b.halfWidth * Math.abs(b.rightX * ux + b.rightZ * uz);
    const pen = rA + rB - dist;
    if (pen <= 0) return null;
    if (pen < minPen) {
      minPen = pen;
      const sign = distSigned >= 0 ? 1 : -1;
      bestNx = ux * sign;
      bestNz = uz * sign;
    }
  }

  return { pen: minPen, nx: bestNx, nz: bestNz };
}

/**
 * Checks whether a point (e.g. pedestrian) with horizontal radius `pad`
 * lies inside the vehicle OBB.
 */
export function pointHitsObb2D(
  px: number,
  pz: number,
  obb: Obb2D,
  pad = 0.22
): boolean {
  const dx = px - obb.cx;
  const dz = pz - obb.cz;
  const along = Math.abs(dx * obb.fwdX + dz * obb.fwdZ);
  if (along >= obb.halfLen + pad) return false;
  const across = Math.abs(dx * obb.rightX + dz * obb.rightZ);
  return across < obb.halfWidth + pad;
}
