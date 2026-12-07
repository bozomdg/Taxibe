// Manette : stick gauche, gâchettes et touches, d'après la disposition PlayStation (une Xbox a les mêmes places).
// Le navigateur ne la montre qu'après un premier appui sur une de ses touches.

export type PadButton = 'up' | 'down' | 'horn' | 'camera' | 'beer' | 'cigarette' | 'toka';

export interface PadState {
  /** 1 à gauche, -1 à droite, comme le volant */
  steer: number;
  throttle: number;
  brake: number;
  /** Touches tenues */
  held: Set<PadButton>;
}

/** Jeu au repos des sticks usés et des gâchettes */
const STICK_SLACK = 0.12;
const TRIGGER_SLACK = 0.04;

// shortcut: ✕ ○ □ △ d'une manette inconnue du navigateur sont devinés par la marque (façon PS2, sinon PS3), laisser choisir ses touches si un modèle se trompe
const PS2_STYLE = /(?:Vendor: |^)(0079|0810|0925|0e8f|11c0|11ff|12bd|19fa|20bc|2563|25f0)/i;

export function readPad(pad: Pick<Gamepad, 'id' | 'mapping' | 'axes' | 'buttons'>): PadState {
  const known = pad.mapping === 'standard';
  const value = (i: number) => pad.buttons[i]?.value ?? 0;
  const trigger = (v: number) => (v > TRIGGER_SLACK ? v : 0);
  const [cross, circle, square, triangle] = known ? [0, 1, 2, 3] : PS2_STYLE.test(pad.id) ? [2, 1, 3, 0] : [1, 2, 0, 3];
  // Croix directionnelle : quatre touches, ou un axe qui fait le tour par huitièmes depuis le haut
  const eighth = known ? -1 : Math.round(((pad.axes[9] ?? 9) + 1) * 3.5);
  const places: Record<PadButton, boolean> = {
    up: value(cross) > 0.5,
    down: value(circle) > 0.5,
    horn: value(square) > 0.5,
    camera: value(triangle) > 0.5,
    cigarette: known ? value(12) > 0.5 : eighth === 0,
    toka: known ? value(15) > 0.5 : eighth === 2,
    beer: known ? value(14) > 0.5 : eighth === 6
  };
  const x = pad.axes[0] ?? 0;
  const push = Math.min(1, Math.max(0, Math.abs(x) - STICK_SLACK) / (1 - STICK_SLACK));
  return {
    // Plus fin autour du centre, pour tenir sa voie sans zigzaguer
    steer: -Math.sign(x) * push ** 1.6,
    // Ailleurs, L1 et L2 échangent leurs places d'un modèle à l'autre : les deux freinent, R1 et R2 accélèrent
    throttle: trigger(known ? value(7) : Math.max(value(5), value(7))),
    brake: trigger(known ? value(6) : Math.max(value(4), value(6))),
    held: new Set((Object.keys(places) as PadButton[]).filter((b) => places[b]))
  };
}

/** À appeler une fois par image, même en pause. `pressed` : vrai à l'image de l'appui seulement. */
export function padReader(): () => PadState & { pressed(b: PadButton): boolean } {
  let before = new Set<PadButton>();
  return () => {
    // Plusieurs manettes branchées : la dernière touchée
    const pad = [...(navigator.getGamepads?.() ?? [])].reduce((a, b) => (b && (!a || b.timestamp > a.timestamp) ? b : a), null);
    const state = pad ? readPad(pad) : { steer: 0, throttle: 0, brake: 0, held: new Set<PadButton>() };
    const last = before;
    before = state.held;
    return { ...state, pressed: (b) => state.held.has(b) && !last.has(b) };
  };
}
