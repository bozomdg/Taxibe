import * as THREE from 'three';
import { mergeRigid } from './mergeRigid';

/** Station-service (tobin-tsolika) au bord du trottoir ; +x : vers les maisons, la chaussée est à −x. */
export function buildFuelStation(): THREE.Group {
  const station = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf1efe8, roughness: 0.6 });
  const red = new THREE.MeshStandardMaterial({ color: 0xc8281e, roughness: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x23272e, roughness: 0.5 });
  const box = (w: number, h: number, l: number, mat: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    station.add(mesh);
  };
  // Auvent au-dessus du taxibe à quai (galerie comprise), porté côté trottoir
  box(6.4, 0.45, 11, white, 0.2, 5, 0);
  box(6.5, 0.2, 11.1, red, 0.2, 4.85, 0);
  for (const z of [-3.6, 3.6]) {
    box(0.28, 5, 0.28, white, 0.6, 2.5, z);
    box(0.6, 1.5, 0.9, red, -0.3, 0.91, z * 0.5);
    box(0.62, 0.4, 0.6, dark, -0.3, 1.3, z * 0.5);
    box(0.64, 0.22, 0.92, white, -0.3, 1.75, z * 0.5);
  }
  // Boutique
  box(2.2, 2.9, 6, white, 3, 1.45, 0);
  box(0.06, 1.3, 4, dark, 1.88, 1.5, 0);
  mergeRigid(station);

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#c8281e';
  c.fillRect(0, 0, 256, 128);
  c.fillStyle = '#ffffff';
  c.textAlign = 'center';
  c.font = 'bold 54px sans-serif';
  c.fillText('GASOIL', 128, 60);
  c.font = 'bold 28px sans-serif';
  c.fillText('Tobin-tsolika', 128, 104);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  // Panneau lisible dans les deux sens
  for (const side of [-1, 1]) {
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.6), new THREE.MeshBasicMaterial({ map }));
    sign.position.set(0.2, 6, side * 5.4);
    sign.rotation.y = side > 0 ? 0 : Math.PI;
    station.add(sign);
  }
  return station;
}
