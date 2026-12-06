/**
 * Secousse de caméra après un choc (nid-de-poule, trottoir) : un rebond vertical amorti
 * (la caisse qui cogne) + un léger tangage/roulis, et un bref tremblement haute fréquence.
 * Les valeurs sont des décalages à ajouter à la pose de caméra « propre ».
 */
export class CameraShake {
  y = 0;
  pitch = 0;
  roll = 0;
  private vy = 0;
  private vPitch = 0;
  private vRoll = 0;
  private rumble = 0;
  private t = 0;
  private sideFlip = 1;

  /** Choc de force `strength` (≈ vitesse de remontée de la roue, m/s) */
  kick(strength: number): void {
    const s = Math.min(5, Math.max(0, strength));
    this.vy += s * 0.32;
    this.vPitch -= s * 0.075;
    this.sideFlip = -this.sideFlip;
    this.vRoll += this.sideFlip * s * 0.05;
    this.rumble = Math.min(1.4, this.rumble + s * 0.18);
  }

  update(dt: number): void {
    const h = Math.min(dt, 0.05);
    this.t += h;
    // Ressorts amortis (~4 Hz, peu amortis : on sent le rebond)
    const k = 620;
    const c = 15;
    this.vy += (-k * this.y - c * this.vy) * h;
    this.y += this.vy * h;
    this.vPitch += (-k * this.pitch - c * this.vPitch) * h;
    this.pitch += this.vPitch * h;
    this.vRoll += (-k * this.roll - c * this.vRoll) * h;
    this.roll += this.vRoll * h;
    this.rumble *= Math.exp(-7 * h);
  }

  /** Tremblement haute fréquence (m), à ajouter en plus du rebond */
  rumbleOffset(axis: 0 | 1 | 2): number {
    const t = this.t;
    const n =
      axis === 0
        ? Math.sin(t * 71.3) * 0.6 + Math.sin(t * 43.7 + 1.1) * 0.4
        : axis === 1
          ? Math.sin(t * 63.1 + 0.4) * 0.6 + Math.sin(t * 29.3 + 2.3) * 0.4
          : Math.sin(t * 57.9 + 2.9) * 0.5 + Math.sin(t * 38.3) * 0.5;
    return n * this.rumble * 0.018;
  }

  get active(): boolean {
    return Math.abs(this.y) + Math.abs(this.pitch) + Math.abs(this.roll) + this.rumble > 1e-4;
  }
}
