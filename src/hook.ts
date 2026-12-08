/**
 * Accès réservé aux essais automatiques (Claude Code Game Studios) : `window.game`.
 * Le joueur n'en voit rien. `?manual=1` dans l'adresse : la boucle ne tourne pas,
 * seul `step()` fait avancer le jeu.
 */
export interface GameHook {
  readonly scene: string;
  readonly state: unknown;
  /** La touche (un KeyboardEvent.code) reste enfoncée pendant un pas. */
  press(code: string): void;
  /** La touche est maintenue, ou relâchée. */
  hold(code: string, on: boolean): void;
  /** Avance de n pas de 1/60 s, puis dessine sauf si draw est faux. */
  step(n?: number, draw?: boolean): void;
}

declare global {
  interface Window {
    game?: GameHook;
  }
}

export const manual = new URLSearchParams(window.location.search).get('manual') === '1';

/** Passe par les mêmes écouteurs que le clavier du joueur. */
export const sendKey = (code: string, down: boolean) => {
  window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
};

/** Pose le hook ; renvoie la fonction qui le retire. */
export function install(hook: GameHook): () => void {
  window.game = hook;
  return () => {
    if (window.game === hook) delete window.game;
  };
}
