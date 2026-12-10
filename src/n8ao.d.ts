/**
 * Types du paquet n8ao 2.0.2 (livré sans déclarations) : la seule partie utilisée par le jeu.
 * Occlusion ambiante en post-traitement, voir docs/architecture/adr-0001-anticrenelage-et-occlusion-ambiante.md.
 */
declare module 'n8ao' {
  import type { Camera, Color, Scene } from 'three';
  import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';

  /** Passe d'EffectComposer qui rend la scène (elle remplace le RenderPass) puis assombrit les recoins. */
  export class N8AOPass extends Pass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number);
    configuration: {
      aoRadius: number;
      distanceFalloff: number;
      intensity: number;
      color: Color;
      halfRes: boolean;
      depthAwareUpsampling: boolean;
      gammaCorrection: boolean;
      screenSpaceRadius: boolean;
      transparencyAware: boolean;
    };
    /** Vrai par défaut : parcours de la scène à chaque image, et 2 rendus de plus s'il y voit un matériau transparent. */
    autoDetectTransparency: boolean;
    setQualityMode(mode: 'Performance' | 'Low' | 'Medium' | 'High' | 'Ultra'): void;
  }
}
