class TaxibeSoundEngine {
  private ctx: AudioContext | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private clatterSource: AudioBufferSourceNode | null = null;
  private clatterFilter: BiquadFilterNode | null = null;
  private clatterGain: GainNode | null = null;
  private starterOsc: OscillatorNode | null = null;
  private starterGain: GainNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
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

  /** Klaxon deux tons ; `volume` et `pitch` servent aux klaxons des autres véhicules (plus loin, autre voiture). */
  public playKlaxon(volume = 0.18, pitch = 1) {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const freqs = [370 * pitch, 466.16 * pitch];
    freqs.forEach((f) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now);

      // Lowpass filter for warm horn resonance
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1450, now);

      gain.gain.setValueAtTime(0.01, now);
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

  // Pothole (Lavaka) suspension thud
  public playLavakaHit() {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.22);

    gain.gain.setValueAtTime(0.45, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  /**
   * Choc de lavaka proportionnel à la sévérité de l'impact (vitesse de compression de la suspension).
   *  - au pas / vitesse moyenne : « boum » grave et sourd de l'écrasement du pneu sur l'arête ;
   *  - haute vitesse : « tac » plus aigu et bref (le pneu n'effleure que l'arête) ;
   *  - talonnage : « clong » métallique de butée + cliquetis des objets sur la galerie ;
   *  - passagers secoués : grognes « ouh ! ».
   */
  public playLavakaImpact(severity: number, bottomed: boolean, speedKmh: number, passengers: number) {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const sev = Math.min(1, Math.max(0.15, severity / 1.8));
    const fast = Math.min(1, Math.max(0, (speedKmh - 45) / 40)); // 0 = grave, 1 = sec

    // 1. Boum du pneu sur l'arête
    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(95 + 130 * fast, now);
    thump.frequency.exponentialRampToValueAtTime(30 + 18 * fast, now + 0.26 - 0.12 * fast);
    thumpGain.gain.setValueAtTime(0.2 + 0.4 * sev, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3 - 0.14 * fast);
    thump.connect(thumpGain);
    thumpGain.connect(ctx.destination);
    thump.start(now);
    thump.stop(now + 0.32);

    // 2. Claquement du caoutchouc / bitume (bruit filtré, plus sec à haute vitesse)
    const slap = ctx.createBufferSource();
    slap.buffer = this.getNoiseBuffer(ctx);
    const slapFilter = ctx.createBiquadFilter();
    slapFilter.type = 'bandpass';
    slapFilter.frequency.value = 280 + 1600 * fast;
    slapFilter.Q.value = 1.1;
    const slapGain = ctx.createGain();
    slapGain.gain.setValueAtTime(0.28 * sev + 0.05, now);
    slapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1 + 0.06 * (1 - fast));
    slap.connect(slapFilter);
    slapFilter.connect(slapGain);
    slapGain.connect(ctx.destination);
    slap.start(now, Math.random() * 0.8);
    slap.stop(now + 0.2);

    // 3. Talonnage : « clong » métallique (partiels inharmoniques) + cliquetis de la galerie de toit
    if (bottomed) {
      const base = 380 + Math.random() * 90;
      [1, 2.76, 5.4].forEach((ratio, i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = i === 0 ? 'triangle' : 'sine';
        o.frequency.value = base * ratio;
        g.gain.setValueAtTime((0.2 - i * 0.05) * (0.6 + 0.4 * sev), now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.22 - i * 0.05);
        o.connect(g);
        g.connect(ctx.destination);
        o.start(now);
        o.stop(now + 0.24);
      });
      for (let i = 0; i < 5; i++) {
        const t = now + 0.06 + i * 0.045 + Math.random() * 0.04;
        const tick = ctx.createBufferSource();
        tick.buffer = this.getNoiseBuffer(ctx);
        const f = ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = 2400 + Math.random() * 1800;
        f.Q.value = 5;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.1 * (1 - i * 0.14), t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
        tick.connect(f);
        f.connect(g);
        g.connect(ctx.destination);
        tick.start(t, Math.random() * 0.8);
        tick.stop(t + 0.05);
      }
    }

    // 4. Passagers secoués : « ouh ! » (voyelle grave, formant qui descend)
    if (passengers > 0 && (bottomed || severity > 1.0)) {
      const voices = Math.min(3, 1 + Math.floor(passengers / 5));
      for (let v = 0; v < voices; v++) {
        const t = now + 0.07 + v * (0.05 + Math.random() * 0.07);
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        const pitch = 105 + Math.random() * 90;
        o.frequency.setValueAtTime(pitch * 1.1, t);
        o.frequency.exponentialRampToValueAtTime(pitch * 0.82, t + 0.28);
        const formant = ctx.createBiquadFilter();
        formant.type = 'bandpass';
        formant.frequency.setValueAtTime(720, t);
        formant.frequency.exponentialRampToValueAtTime(420, t + 0.28);
        formant.Q.value = 4;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.1 + 0.05 * sev, t + 0.04);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
        o.connect(formant);
        formant.connect(g);
        g.connect(ctx.destination);
        o.start(t);
        o.stop(t + 0.32);
      }
    }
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

  // Démarreur électrique (on maintient la clé) — boucle activable/arrêtable
  public setCranking(active: boolean) {
    const ctx = this.getContext();
    if (!ctx || this.muted) return;
    if (active) {
      if (!this.starterOsc) {
        this.starterOsc = ctx.createOscillator();
        const whine = ctx.createBiquadFilter();
        whine.type = 'lowpass';
        whine.frequency.value = 1200;
        this.starterGain = ctx.createGain();
        this.starterOsc.type = 'sawtooth';
        this.starterOsc.frequency.value = 62;
        this.starterGain.gain.value = 0;
        this.starterOsc.connect(whine);
        whine.connect(this.starterGain);
        this.starterGain.connect(ctx.destination);
        this.starterOsc.start();
      }
      const now = ctx.currentTime;
      const wobble = 0.16 + 0.06 * Math.sin(now * 31);
      this.starterGain?.gain.setTargetAtTime(wobble, now, 0.05);
      this.starterOsc?.frequency.setTargetAtTime(58 + Math.sin(now * 21) * 6, now, 0.06);
    } else if (this.starterGain && this.ctx) {
      this.starterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    }
  }

  // Le moteur cale : grosse secousse sourde + fin de rotation
  public playStall() {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(96, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.4);
    gain.gain.setValueAtTime(0.3, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    osc.connect(lp);
    lp.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.46);

    // Choc mécanique
    const thud = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(70, now + 0.02);
    thud.frequency.exponentialRampToValueAtTime(34, now + 0.3);
    thudGain.gain.setValueAtTime(0.34, now + 0.02);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    thud.connect(thudGain);
    thudGain.connect(ctx.destination);
    thud.start(now + 0.02);
    thud.stop(now + 0.34);
  }

  // Pignons de boîte qui craquent (passage de rapport sans débrayer)
  public playGearGrind() {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2100, now);
    bp.frequency.exponentialRampToValueAtTime(1100, now + 0.34);
    bp.Q.value = 3.5;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.03);
    // Crécelle mécanique : hacher le bruit
    for (let i = 0; i < 7; i++) {
      const t = now + 0.03 + i * 0.045;
      gain.gain.setValueAtTime(0.24 - i * 0.028, t);
      gain.gain.setValueAtTime(0.03, t + 0.022);
    }
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    src.connect(bp);
    bp.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.4);
  }

  // Moteur détruit : cognement + souffle
  public playEngineBlow() {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    for (let i = 0; i < 4; i++) {
      const t = now + i * 0.09;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(140 - i * 18, t);
      osc.frequency.exponentialRampToValueAtTime(40, t + 0.12);
      gain.gain.setValueAtTime(0.32, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.15);
    }
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 700;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
    src.connect(hp);
    hp.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 1.2);
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (!this.noiseBuffer) {
      const length = Math.floor(ctx.sampleRate * 1.2);
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let last = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        // pseudo-brun : plus gras pour un diesel
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.5;
      }
      this.noiseBuffer = buffer;
    }
    return this.noiseBuffer;
  }

  // Smooth diesel engine hum driven by physics RPM
  public updateEngineHum(
    rpm: number,
    throttle: number,
    isPaused: boolean,
    options: { running?: boolean; cranking?: boolean; limiter?: boolean; load?: number } = {}
  ) {
    const running = options.running ?? true;
    if (this.muted || isPaused || (!running && !options.cranking)) {
      if (this.engineGain && this.ctx) {
        this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      }
      if (this.clatterGain && this.ctx) {
        this.clatterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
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

      // Deuxième harmonique : le claquement du diesel
      this.engineOsc2 = this.ctx.createOscillator();
      const osc2Gain = this.ctx.createGain();
      osc2Gain.gain.value = 0.35;
      this.engineOsc2.type = 'square';
      this.engineOsc2.connect(osc2Gain);
      osc2Gain.connect(this.engineFilter);
      this.engineOsc2.start();

      // Bruit de combustion (clatter mécanique)
      this.clatterSource = this.ctx.createBufferSource();
      this.clatterSource.buffer = this.getNoiseBuffer(this.ctx);
      this.clatterSource.loop = true;
      this.clatterFilter = this.ctx.createBiquadFilter();
      this.clatterFilter.type = 'bandpass';
      this.clatterFilter.Q.value = 0.9;
      this.clatterGain = this.ctx.createGain();
      this.clatterGain.gain.value = 0;
      this.clatterSource.connect(this.clatterFilter);
      this.clatterFilter.connect(this.clatterGain);
      this.clatterGain.connect(this.ctx.destination);
      this.clatterSource.start();
    }

    const now = this.ctx.currentTime;
    const rpmNorm = Math.max(0, Math.min(1, rpm / 4200));
    const load = Math.max(0, Math.min(1, options.load ?? 0));
    const limiter = Boolean(options.limiter);
    const freq = 26 + rpmNorm * 62;
    this.engineOsc.frequency.setTargetAtTime(freq, now, 0.06);
    this.engineOsc2?.frequency.setTargetAtTime(freq * 2.02, now, 0.06);
    this.engineFilter?.frequency.setTargetAtTime(140 + rpmNorm * 260 + load * 120, now, 0.06);

    let vol = 0.025 + throttle * 0.024 + rpmNorm * 0.015 + load * 0.01;
    if (options.cranking) vol *= 0.55;
    if (limiter) {
      // Coupure d'allumage : le moteur broute
      vol *= 0.5 + 0.5 * Math.abs(Math.sin(now * 26));
    }
    this.engineGain?.gain.setTargetAtTime(Math.min(0.09, vol), now, 0.08);

    if (this.clatterGain && this.clatterFilter) {
      this.clatterGain.gain.setTargetAtTime(
        limiter ? 0.004 : 0.006 + rpmNorm * 0.02 + throttle * 0.008,
        now,
        0.08
      );
      this.clatterFilter.frequency.setTargetAtTime(500 + rpmNorm * 900, now, 0.08);
    }
  }

  public stopEngineHum() {
    if (this.engineGain && this.ctx) {
      this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    }
    if (this.clatterGain && this.ctx) {
      this.clatterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    }
    if (this.rainGain && this.ctx) {
      this.rainGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
    }
    this.setCranking(false);
  }

  /** Tonnerre réaliste déclenché après un éclair */
  public playThunder(strength = 0.7) {
    const ctx = this.getContext();
    if (!ctx || this.muted) return;

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    src.loop = true;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(140 + strength * 160, now);
    lp.frequency.exponentialRampToValueAtTime(48, now + 2.6);

    const gain = ctx.createGain();
    const peak = Math.min(0.42, 0.14 + strength * 0.26);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.09);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 2.8);

    src.connect(lp);
    lp.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 2.9);
  }

  /** Ambiance continue de pluie (étouffée à l'intérieur de la cabine) */
  public updateRainAmbience(rainIntensity: number, insideCabin: boolean, isPaused = false) {
    if (this.muted || isPaused || rainIntensity < 0.03) {
      if (this.rainGain && this.ctx) {
        this.rainGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
      }
      return;
    }
    if (!this.ctx || this.ctx.state !== 'running') return;

    if (!this.rainSource) {
      this.rainSource = this.ctx.createBufferSource();
      this.rainSource.buffer = this.getNoiseBuffer(this.ctx);
      this.rainSource.loop = true;
      this.rainFilter = this.ctx.createBiquadFilter();
      this.rainFilter.type = 'bandpass';
      this.rainFilter.Q.value = 0.7;
      this.rainGain = this.ctx.createGain();
      this.rainGain.gain.value = 0;
      this.rainSource.connect(this.rainFilter);
      this.rainFilter.connect(this.rainGain);
      this.rainGain.connect(this.ctx.destination);
      this.rainSource.start();
    }

    const now = this.ctx.currentTime;
    const cutoff = insideCabin ? 720 : 1550;
    const vol = (insideCabin ? 0.032 : 0.048) * Math.min(1, rainIntensity);
    this.rainFilter?.frequency.setTargetAtTime(cutoff, now, 0.15);
    this.rainGain?.gain.setTargetAtTime(vol, now, 0.15);
  }
}

export const soundEngine = new TaxibeSoundEngine();
