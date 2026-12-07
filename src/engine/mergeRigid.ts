import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Fusionne les maillages rigides sous `root` en un seul par matériau : sur une petite carte
 * graphique, c'est le nombre d'objets dessinés qui fait ramer, pas le nombre de triangles.
 * `moving` : nœuds animés ou masqués à part, laissés intacts avec leurs enfants.
 * `paint` : matériau à couleurs par sommet qui remplace tous les autres (objets sans texture).
 */
export function mergeRigid(root: THREE.Object3D, moving: THREE.Object3D[] = [], paint?: THREE.Material): void {
  root.updateWorldMatrix(true, true);
  const toRoot = root.matrixWorld.clone().invert();
  const buckets = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; cast: boolean; receive: boolean }>();

  const collect = (parent: THREE.Object3D) => {
    for (const child of [...parent.children]) {
      if (moving.includes(child)) continue;
      collect(child);
      const mesh = child as THREE.Mesh;
      if (child.children.length || Array.isArray(mesh.material)) continue;
      if (mesh.isMesh) {
        const geo = mesh.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(toRoot, mesh.matrixWorld));
        const n = geo.attributes.position.count;
        if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
        if (paint && !geo.attributes.color) {
          const { r, g, b } = (mesh.material as THREE.MeshStandardMaterial).color;
          geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => [r, g, b][i % 3]), 3));
        }
        const mat = paint ?? mesh.material;
        const bucket = buckets.get(mat) ?? { geos: [], cast: false, receive: false };
        bucket.geos.push(geo);
        bucket.cast ||= mesh.castShadow;
        bucket.receive ||= mesh.receiveShadow;
        buckets.set(mat, bucket);
      }
      if (mesh.isMesh || (child as THREE.Group).isGroup) parent.remove(child);
    }
  };
  collect(root);

  buckets.forEach(({ geos, cast, receive }, mat) => {
    const indexed = geos.every((g) => g.index);
    const mesh = new THREE.Mesh(mergeGeometries(indexed ? geos : geos.map((g) => (g.index ? g.toNonIndexed() : g))), mat);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    root.add(mesh);
  });
}
