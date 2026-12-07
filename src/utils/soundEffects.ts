class TaxibeSoundEngine {
  private ctx: AudioContext | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  public muted: boolean = false;

  private getContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => { });
    }
    return this.ctx;
  }

  // Iconic "Pak-Pak!" double slap on the metal Taxibe door by the Receveur
  public playKapokaRoa() {
    const ctx = this.getContext();
    if (!ctx) return;

    const triggerTap = (delay: number, pitch: number) => {
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(pitch, now);
      osc.frequency.exponentialRampToValueAtTime(65, now + 0.08);

      gain.gain.setValueAtTime(0.45, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.095);
    };

    triggerTap(0, 290);
    triggerTap(0.12, 330);
  }

  // Dual-tone Malagasy Taxibe horn, weaker from afar
  public playKlaxon(distance = 0) {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const volume = 0.18 / (1 + distance / 25);
    const freqs = [370, 466.16];
    freqs.forEach((f) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now);

      // Lowpass filter for warm horn resonance
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1450, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(volume, now + 0.02);
      gain.gain.setValueAtTime(volume, now + 0.22);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.35);
    });
  }

  // Ariary fare collected sound
  public playAriaryCollect() {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [587.33, 880, 1174.66]; // D5, A5, D6
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.06);

      gain.gain.setValueAtTime(0.18, now + idx * 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.06 + 0.22);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.06);
      osc.stop(now + idx * 0.06 + 0.24);
    });
  }

  private noiseBuffer: AudioBuffer | null = null;

  private getNoise(ctx: AudioContext): AudioBuffer {
    if (!this.noiseBuffer || this.noiseBuffer.sampleRate !== ctx.sampleRate) {
      const len = Math.floor(ctx.sampleRate * 0.6);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;
    }
    return this.noiseBuffer;
  }

  /**
   * Choc de nid-de-poule : « boum » sourd de la suspension + claquement de tôle et de
   * pneu qui grandit avec la violence du choc (intensity ≈ vitesse de remontée en m/s).
   */
  public playLavakaHit(intensity = 1.5) {
    const ctx = this.getContext();
    if (!ctx) return;

    const k = Math.min(1, Math.max(0.15, intensity / 4.5));
    const now = ctx.currentTime;

    // Boum grave
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(95 + 50 * k, now);
    osc.frequency.exponentialRampToValueAtTime(30, now + 0.24);
    gain.gain.setValueAtTime(0.25 + 0.4 * k, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);

    // Claquement (pneu sur l'arête, tôle et galerie qui tremblent)
    const src = ctx.createBufferSource();
    src.buffer = this.getNoise(ctx);
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.setValueAtTime(380 + 900 * k, now);
    band.Q.value = 1.1;
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.08 + 0.32 * k * k, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09 + 0.12 * k);
    src.connect(band);
    band.connect(nGain);
    nGain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.25);

    // Gros choc : la tôle et la galerie résonnent encore un peu
    if (k > 0.55) {
      const rattle = ctx.createOscillator();
      const rGain = ctx.createGain();
      rattle.type = 'square';
      rattle.frequency.setValueAtTime(190, now + 0.03);
      rattle.frequency.exponentialRampToValueAtTime(120, now + 0.22);
      rGain.gain.setValueAtTime(0.0001, now);
      rGain.gain.linearRampToValueAtTime(0.05 * k, now + 0.035);
      rGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      rattle.connect(rGain);
      rGain.connect(ctx.destination);
      rattle.start(now);
      rattle.stop(now + 0.28);
    }
  }

  /** Roue dans une flaque de nid-de-poule : gerbe d'eau */
  public playSplash(intensity = 0.6) {
    const ctx = this.getContext();
    if (!ctx) return;
    const k = Math.min(1, Math.max(0.1, intensity));
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.getNoise(ctx);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2600, now);
    lp.frequency.exponentialRampToValueAtTime(500, now + 0.35);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.32 * k, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    src.connect(lp);
    lp.connect(g);
    g.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.45);
  }

  /** Tôle froissée et verre brisé ; speed : vitesse du choc (m/s) */
  public playCrash(speed: number) {
    this.playLavakaHit(speed);
    const ctx = this.getContext();
    if (!ctx) return;
    const k = Math.min(1, speed / 14);
    const now = ctx.currentTime;
    for (const [type, freq, delay, length, vol] of [
      ['lowpass', 900, 0, 0.45, 0.5],
      ['highpass', 4200, 0.05, 0.55, 0.22]
    ] as const) {
      const src = ctx.createBufferSource();
      src.buffer = this.getNoise(ctx);
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol * k, now + delay);
      gain.gain.exponentialRampToValueAtTime(0.001, now + delay + length);
      src.connect(filter).connect(gain).connect(ctx.destination);
      src.start(now + delay);
      src.stop(now + delay + length);
    }
  }

  /** Un « pin-pon » de sirène, plus faible de loin */
  public playSiren(distance: number) {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(435, now);
    osc.frequency.setValueAtTime(580, now + 0.45);
    gain.gain.setValueAtTime(0.14 / (1 + distance / 25), now);
    gain.gain.setValueAtTime(0.14 / (1 + distance / 25), now + 0.85);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.9);
  }

  // Receveur whistle when arriving at a stop
  public playReceveurWhistle() {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2100, now);
    osc.frequency.linearRampToValueAtTime(2650, now + 0.09);
    osc.frequency.linearRampToValueAtTime(2350, now + 0.18);

    gain.gain.setValueAtTime(0.01, now);
    gain.gain.linearRampToValueAtTime(0.12, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  // Smooth diesel engine hum driven by physics RPM
  public updateEngineHum(rpm: number, isThrottle: boolean, isPaused: boolean) {
    if (this.muted || isPaused) {
      if (this.engineGain && this.ctx) {
        this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      }
      return;
    }
    if (!this.ctx || this.ctx.state !== 'running') return;

    if (!this.engineOsc) {
      this.engineOsc = this.ctx.createOscillator();
      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineGain = this.ctx.createGain();

      this.engineOsc.type = 'sawtooth';
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 180;
      this.engineGain.gain.value = 0;

      this.engineOsc.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.ctx.destination);
      this.engineOsc.start();
    }

    const now = this.ctx.currentTime;
    const freq = 26 + (rpm / 4200) * 62;
    const vol = 0.025 + (isThrottle ? 0.022 : 0.0) + (rpm / 4200) * 0.015;
    this.engineOsc.frequency.setTargetAtTime(freq, now, 0.06);
    this.engineFilter?.frequency.setTargetAtTime(140 + (rpm / 4200) * 240, now, 0.06);
    this.engineGain?.gain.setTargetAtTime(vol, now, 0.08);
  }

  public stopEngineHum() {
    if (this.engineGain && this.ctx) {
      this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    }
  }
}

export const soundEngine = new TaxibeSoundEngine();
