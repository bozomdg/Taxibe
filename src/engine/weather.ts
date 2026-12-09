import * as THREE from 'three';

export type WeatherKind = 'clear' | 'cloudy' | 'drizzle' | 'rain' | 'storm' | 'fog';

export const WEATHER_LABELS: Record<WeatherKind, string> = {
  clear: 'Ensoleillé',
  cloudy: 'Nuageux',
  drizzle: 'Bruine',
  rain: 'Pluie',
  storm: 'Orage',
  fog: 'Brouillard'
};

interface WeatherPreset {
  rain: number;       // 0..1 intensité de pluie
  overcast: number;   // 0..1 couverture nuageuse
  fogMul: number;     // multiplicateur de densité du brouillard de base
  wind: number;       // m/s, pousse la pluie
  lightning: number;  // 0..1 fréquence des éclairs
  sunMul: number;     // multiplicateur de la lumière directe
  ambientMul: number; // multiplicateur de la lumière d'ambiance
}

export const WEATHER_PRESETS: Record<WeatherKind, WeatherPreset> = {
  clear: { rain: 0, overcast: 0.05, fogMul: 1, wind: 1, lightning: 0, sunMul: 1, ambientMul: 1 },
  cloudy: { rain: 0, overcast: 0.7, fogMul: 1.35, wind: 3, lightning: 0, sunMul: 0.55, ambientMul: 0.9 },
  drizzle: { rain: 0.3, overcast: 0.85, fogMul: 2.0, wind: 3, lightning: 0, sunMul: 0.42, ambientMul: 0.85 },
  rain: { rain: 0.7, overcast: 0.95, fogMul: 3.1, wind: 6, lightning: 0, sunMul: 0.25, ambientMul: 0.75 },
  storm: { rain: 1, overcast: 1, fogMul: 4.5, wind: 11, lightning: 1, sunMul: 0.12, ambientMul: 0.62 },
  fog: { rain: 0, overcast: 0.8, fogMul: 12, wind: 0.5, lightning: 0, sunMul: 0.35, ambientMul: 0.9 }
};

const AUTO_WEIGHTS: Record<WeatherKind, number> = {
  clear: 3,
  cloudy: 2.5,
  drizzle: 2,
  rain: 2,
  storm: 1,
  fog: 0.6
};

export interface ThunderEvent {
  /** Délai en secondes entre l'éclair et le tonnerre */
  delay: number;
  /** 0..1 : plus l'éclair est proche, plus c'est fort */
  strength: number;
}

export interface WeatherSystemOptions {
  scene: THREE.Scene;
  /** Lumière(s) directe(s) (soleil) */
  sun?: THREE.Light | THREE.Light[];
  /** Lumière(s) d'ambiance (AmbientLight, HemisphereLight) */
  ambient?: THREE.Light | THREE.Light[];
  initial?: WeatherKind;
  /** Change la météo automatiquement */
  auto?: boolean;
  /** Si false, tu appliques toi-même state.sunMul / state.ambientMul à tes lumières */
  controlLights?: boolean;
  onThunder?: (e: ThunderEvent) => void;
  /** Nombre de traînées de pluie */
  rainCount?: number;
  /** Rayon autour de la caméra où la pluie est masquée (évite la pluie dans la cabine) */
  nearFade?: number;
}

export interface WeatherState {
  kind: WeatherKind;
  rain: number;
  overcast: number;
  fogMul: number;
  wind: number;
  lightning: number;
  sunMul: number;
  ambientMul: number;
  /** 0..1 humidité de la chaussée */
  wetness: number;
  /** 0..1 eau stagnante (flaques) */
  standingWater: number;
  /** 0..1 flash d'éclair en cours */
  flash: number;
}

type BaseFog =
  | { kind: 'exp2'; density: number }
  | { kind: 'linear'; near: number; far: number };

interface WetEntry {
  color: THREE.Color;
  roughness: number;
}

const RAIN_VERT = /* glsl */ `
  uniform vec3 uOffset;
  uniform vec3 uVel;
  uniform float uLen;
  uniform float uIntensity;
  uniform float uAlpha;
  uniform float uNear;
  uniform vec3 uCam;
  uniform vec3 uBox;
  uniform vec4 uTunnelMeta;
  uniform vec4 uTunnelPts[6];
  attribute float aEnd;
  attribute float aSeed;
  varying float vAlpha;
  void main() {
    float speedVar = 0.82 + fract(aSeed * 17.0) * 0.34;
    vec3 p = position + uOffset * speedVar;
    vec3 rel = mod(p - uCam + 0.5 * uBox, uBox) - 0.5 * uBox;
    vec3 dir = normalize(uVel * speedVar);
    vec3 world = uCam + rel - dir * uLen * aEnd;
    vec3 midWorld = uCam + rel - dir * (uLen * 0.5);
    float shelter = 0.0;
    if (uTunnelMeta.w > 0.5 && midWorld.z >= uTunnelMeta.x - 0.8 && midWorld.z <= uTunnelMeta.y + 0.8) {
      float span = max(1.0, uTunnelMeta.y - uTunnelMeta.x);
      float tNorm = clamp((midWorld.z - uTunnelMeta.x) / span, 0.0, 1.0) * 5.0;
      float idxF = floor(tNorm);
      float frac = tNorm - idxF;
      vec4 pA = uTunnelPts[0];
      vec4 pB = uTunnelPts[1];
      for (int i = 0; i < 5; i++) {
        if (abs(idxF - float(i)) < 0.5) {
          pA = uTunnelPts[i];
          pB = uTunnelPts[i + 1];
        }
      }
      if (idxF >= 4.5) {
        pA = uTunnelPts[4];
        pB = uTunnelPts[5];
        frac = 1.0;
      }
      vec4 center = mix(pA, pB, frac);
      if (abs(midWorld.x - center.x) < center.w && midWorld.y < center.y + uTunnelMeta.z) {
        shelter = 1.0;
      }
    }
    float edge = 1.0 - smoothstep(0.62, 1.0, max(abs(rel.x) / (0.5 * uBox.x), abs(rel.z) / (0.5 * uBox.z)));
    float vis = step(aSeed, uIntensity);
    float near = smoothstep(uNear * 0.65, uNear, length(rel));
    vAlpha = uAlpha * edge * vis * near * (1.0 - shelter) * mix(1.0, 0.25, aEnd);
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const RAIN_FRAG = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    if (vAlpha < 0.003) discard;
    gl_FragColor = vec4(uColor, vAlpha);
  }
`;

const _hsl = { h: 0, s: 0, l: 0 };
const _haze = new THREE.Color();
const _col = new THREE.Color();
const _camPos = new THREE.Vector3();
const WHITE = new THREE.Color(1, 1, 1);

export class WeatherSystem {
  readonly state: WeatherState;
  auto: boolean;
  controlLights: boolean;
  onThunder?: (e: ThunderEvent) => void;

  private scene: THREE.Scene;
  private target: WeatherPreset;
  private tau = 5;
  private time = 0;

  private suns: THREE.Light[] = [];
  private ambients: THREE.Light[] = [];
  private baseIntensity = new Map<THREE.Light, number>();

  private baseFog: BaseFog;
  private baseFogColor = new THREE.Color();
  /** -1 : hauteurs dégagées, +1 : cuvette urbaine chargée */
  private haze = 0;
  private daylight = 1;
  private ownsFog = false;
  private baseBackground: THREE.Color | null = null;

  private wetMats = new Map<THREE.MeshStandardMaterial, WetEntry>();
  private lastWetApplied = -1;

  private rain: THREE.LineSegments;
  private rainMat: THREE.ShaderMaterial;
  private rainBox = new THREE.Vector3(28, 20, 28);
  private rainOffset = new THREE.Vector3();
  private windBias = new THREE.Vector2();

  private autoTimer = 0;
  private boltTimer = 6;
  private pulses: { t: number; amp: number }[] = [];
  private thunders: (ThunderEvent & { t: number })[] = [];

  constructor(opts: WeatherSystemOptions) {
    this.scene = opts.scene;
    this.auto = opts.auto ?? false;
    this.controlLights = opts.controlLights ?? true;
    this.onThunder = opts.onThunder;

    const asArray = (l?: THREE.Light | THREE.Light[]) => (l ? (Array.isArray(l) ? l : [l]) : []);
    this.suns = asArray(opts.sun);
    this.ambients = asArray(opts.ambient);
    for (const l of [...this.suns, ...this.ambients]) this.baseIntensity.set(l, l.intensity);

    const fog = this.scene.fog;
    if (fog instanceof THREE.FogExp2) {
      this.baseFog = { kind: 'exp2', density: fog.density };
      this.baseFogColor.copy(fog.color);
    } else if (fog instanceof THREE.Fog) {
      this.baseFog = { kind: 'linear', near: fog.near, far: fog.far };
      this.baseFogColor.copy(fog.color);
    } else {
      const bg = this.scene.background instanceof THREE.Color ? this.scene.background : null;
      this.baseFogColor.copy(bg ?? new THREE.Color(0xb9c8d6));
      this.baseFog = { kind: 'exp2', density: 0.0006 };
      this.scene.fog = new THREE.FogExp2(this.baseFogColor.getHex(), 0.0006);
      this.ownsFog = true;
    }
    if (this.scene.background instanceof THREE.Color) {
      this.baseBackground = this.scene.background.clone();
    }

    const initial = opts.initial ?? 'clear';
    const p = WEATHER_PRESETS[initial];
    this.target = p;
    this.state = {
      kind: initial,
      rain: p.rain,
      overcast: p.overcast,
      fogMul: p.fogMul,
      wind: p.wind,
      lightning: p.lightning,
      sunMul: p.sunMul,
      ambientMul: p.ambientMul,
      wetness: p.rain > 0.3 ? 0.65 : 0,
      standingWater: p.rain > 0.6 ? 0.35 : 0,
      flash: 0
    };
    this.resetAutoTimer();

    // Pluie 3D : traînées autour de la caméra, animées sans saut lors des transitions de vent
    const count = opts.rainCount ?? 7500;
    const box = this.rainBox;
    const pos = new Float32Array(count * 2 * 3);
    const end = new Float32Array(count * 2);
    const seed = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const x = (Math.random() - 0.5) * box.x;
      const y = (Math.random() - 0.5) * box.y;
      const z = (Math.random() - 0.5) * box.z;
      const sd = Math.random();
      for (let v = 0; v < 2; v++) {
        const idx = i * 2 + v;
        pos[idx * 3] = x;
        pos[idx * 3 + 1] = y;
        pos[idx * 3 + 2] = z;
        end[idx] = v;
        seed[idx] = sd;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    this.rainMat = new THREE.ShaderMaterial({
      uniforms: {
        uOffset: { value: new THREE.Vector3() },
        uVel: { value: new THREE.Vector3(0, -17, 0) },
        uLen: { value: 0.95 },
        uIntensity: { value: 0 },
        uAlpha: { value: 0.48 },
        uNear: { value: opts.nearFade ?? 2.4 },
        uCam: { value: new THREE.Vector3() },
        uBox: { value: box },
        uTunnelMeta: { value: new THREE.Vector4(0, 0, 14.5, 0) },
        uTunnelPts: {
          value: [
            new THREE.Vector4(),
            new THREE.Vector4(),
            new THREE.Vector4(),
            new THREE.Vector4(),
            new THREE.Vector4(),
            new THREE.Vector4()
          ]
        },
        uColor: { value: new THREE.Color(0.84, 0.89, 0.95) }
      },
      vertexShader: RAIN_VERT,
      fragmentShader: RAIN_FRAG,
      transparent: true,
      depthWrite: false
    });
    this.rain = new THREE.LineSegments(geo, this.rainMat);
    this.rain.frustumCulled = false;
    this.rain.renderOrder = 8;
    this.rain.visible = false;
    this.scene.add(this.rain);
  }

  get label(): string {
    return WEATHER_LABELS[this.state.kind];
  }

  /** À passer à stepVehiclePhysics (dans PhysicsInputs). */
  getPhysicsInputs(): { wetness: number; standingWater: number } {
    return { wetness: this.state.wetness, standingWater: this.state.standingWater };
  }

  /** Ajuste le rayon d'exclusion autour de la caméra (ex: 1.05 en vue cockpit). */
  setNearFade(near: number): void {
    this.rainMat.uniforms.uNear.value = near;
  }

  /** Inclinaison apparente de la pluie due au déplacement du véhicule (monde). */
  setWindBias(vx: number, vz: number): void {
    this.windBias.set(vx, vz);
  }

  /** Exclut la pluie 3D à l'intérieur d'un tunnel couvert le long de la route. */
  setTunnelBounds(
    zStart: number,
    zEnd: number,
    sampleRoad: (z: number) => { x: number; y: number; slopeX: number },
    halfWidthBase = 9.0,
    roofHeight = 14.5
  ): void {
    const meta = this.rainMat.uniforms.uTunnelMeta.value as THREE.Vector4;
    if (zEnd <= zStart) {
      meta.set(0, 0, roofHeight, 0);
      return;
    }
    const pts = this.rainMat.uniforms.uTunnelPts.value as THREE.Vector4[];
    for (let i = 0; i < 6; i++) {
      const z = zStart + ((zEnd - zStart) * i) / 5;
      const r = sampleRoad(z);
      const cosYaw = Math.max(0.4, Math.cos(Math.atan2(r.slopeX, 1)));
      pts[i].set(r.x, r.y, z, halfWidthBase / cosYaw);
    }
    meta.set(zStart, zEnd, roofHeight, 1);
  }

  /** Change la météo avec une transition progressive (secondes). */
  setWeather(kind: WeatherKind, transitionSeconds = 10): void {
    this.target = WEATHER_PRESETS[kind];
    this.state.kind = kind;
    this.tau = Math.max(0.3, transitionSeconds / 3);
  }

  /** Passe à la météo suivante. */
  cycle(transitionSeconds = 6): WeatherKind {
    const kinds = Object.keys(WEATHER_PRESETS) as WeatherKind[];
    const next = kinds[(kinds.indexOf(this.state.kind) + 1) % kinds.length];
    this.setWeather(next, transitionSeconds);
    return next;
  }

  /** Couleur de référence du ciel/brouillard utilisée pour calculer la teinte nuageuse. */
  getSkyColor(out: THREE.Color = new THREE.Color()): THREE.Color {
    return this.computeSkyColor(this.baseFogColor, out);
  }

  /** Si ton cycle jour/nuit change la couleur du brouillard, appelle ceci à chaque changement. */
  /** Brume locale (quartier / altitude), transition lente pour rester imperceptible. */
  setLocalHaze(target: number, dt: number): void {
    this.haze += (target - this.haze) * (1 - Math.exp(-dt * 0.25));
  }

  setBaseFogColor(c: THREE.Color): void {
    this.baseFogColor.copy(c);
    if (this.baseBackground) this.baseBackground.copy(c);
  }

  /** Densité de base du brouillard exponentiel (cycle jour/nuit : brume de l'aube). */
  setBaseFogDensity(density: number): void {
    if (this.baseFog.kind === 'exp2') this.baseFog.density = density;
  }

  /** 0 nuit … 1 jour : la nuit, le voile de brume urbaine et la pluie ne s'éclaircissent plus. */
  setDaylight(k: number): void {
    this.daylight = k;
  }

  /** Si ton cycle jour/nuit change l'intensité des lumières, appelle ceci avec la nouvelle base. */
  setBaseLightIntensity(light: THREE.Light, intensity: number): void {
    this.baseIntensity.set(light, intensity);
  }

  /** Enregistre les matériaux qui doivent se mouiller (chaussée, bâtiments, extérieur bus…). */
  registerMaterials(root: THREE.Object3D): void {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        const sm = m as THREE.MeshStandardMaterial;
        if (!sm.isMeshStandardMaterial) continue;
        if (sm.transparent || sm.userData.noWet) continue;
        if (this.wetMats.has(sm)) continue;
        this.wetMats.set(sm, { color: sm.color.clone(), roughness: sm.roughness });
      }
    });
    this.lastWetApplied = -1;
  }

  update(dt: number, camera: THREE.Camera): void {
    dt = Math.min(Math.max(dt, 0), 0.1);
    this.time += dt;
    const s = this.state;
    const t = this.target;

    if (this.auto) {
      this.autoTimer -= dt;
      if (this.autoTimer <= 0) {
        this.setWeather(this.pickNext(), 22);
        this.resetAutoTimer();
      }
    }

    const k = 1 - Math.exp(-dt / this.tau);
    s.rain += (t.rain - s.rain) * k;
    s.overcast += (t.overcast - s.overcast) * k;
    s.fogMul += (t.fogMul - s.fogMul) * k;
    s.wind += (t.wind - s.wind) * k;
    s.lightning += (t.lightning - s.lightning) * k;
    s.sunMul += (t.sunMul - s.sunMul) * k;
    s.ambientMul += (t.ambientMul - s.ambientMul) * k;

    // Humidité de la chaussée et flaques
    if (s.rain > 0.05) {
      s.wetness = Math.min(1, s.wetness + (s.rain * dt) / 14);
    } else {
      s.wetness = Math.max(0, s.wetness - dt / 120);
    }
    if (s.rain > 0.45) {
      s.standingWater = Math.min(1, s.standingWater + ((s.rain - 0.4) * dt) / 36);
    } else {
      s.standingWater = Math.max(0, s.standingWater - dt / 200);
    }

    this.updateLightning(dt);
    this.applyFog();
    this.applyLights();
    this.applyWetness();
    this.applyRain(dt, camera);
  }

  dispose(): void {
    this.scene.remove(this.rain);
    this.rain.geometry.dispose();
    this.rainMat.dispose();
    if (this.ownsFog) this.scene.fog = null;
    for (const [m, e] of this.wetMats) {
      m.color.copy(e.color);
      m.roughness = e.roughness;
    }
    this.wetMats.clear();
    for (const l of this.suns) l.intensity = this.baseIntensity.get(l) ?? l.intensity;
    for (const l of this.ambients) l.intensity = this.baseIntensity.get(l) ?? l.intensity;
  }

  private resetAutoTimer(): void {
    this.autoTimer = THREE.MathUtils.randFloat(90, 210);
  }

  private pickNext(): WeatherKind {
    const kinds = (Object.keys(AUTO_WEIGHTS) as WeatherKind[]).filter((k) => k !== this.state.kind);
    const total = kinds.reduce((a, k) => a + AUTO_WEIGHTS[k], 0);
    let r = Math.random() * total;
    for (const k of kinds) {
      r -= AUTO_WEIGHTS[k];
      if (r <= 0) return k;
    }
    return kinds[0];
  }

  private updateLightning(dt: number): void {
    const s = this.state;
    if (s.lightning * s.rain > 0.4) {
      this.boltTimer -= dt;
      if (this.boltTimer <= 0) {
        this.boltTimer = THREE.MathUtils.randFloat(4, 13) / Math.max(0.4, s.lightning);
        this.pulses.push({ t: 0, amp: 1 });
        this.pulses.push({ t: THREE.MathUtils.randFloat(0.1, 0.22), amp: 0.7 });
        const delay = THREE.MathUtils.randFloat(0.35, 3.8);
        this.thunders.push({ t: delay, delay, strength: 1 - delay / 4.5 });
      }
    }
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      this.pulses[i].t -= dt;
      if (this.pulses[i].t <= 0) {
        s.flash = Math.max(s.flash, this.pulses[i].amp);
        this.pulses.splice(i, 1);
      }
    }
    for (let i = this.thunders.length - 1; i >= 0; i--) {
      this.thunders[i].t -= dt;
      if (this.thunders[i].t <= 0) {
        const { delay, strength } = this.thunders[i];
        this.onThunder?.({ delay, strength });
        this.thunders.splice(i, 1);
      }
    }
    s.flash *= Math.exp(-dt * 10);
    if (s.flash < 0.01) s.flash = 0;
  }

  private computeSkyColor(base: THREE.Color, out: THREE.Color): THREE.Color {
    const s = this.state;
    base.getHSL(_hsl);
    out.setHSL(
      _hsl.h,
      _hsl.s * (1 - 0.78 * s.overcast),
      _hsl.l * (1 - 0.34 * s.overcast - 0.16 * s.rain)
    );
    if (s.flash > 0) out.lerp(WHITE, s.flash * 0.48);
    return out;
  }

  private applyFog(): void {
    const fog = this.scene.fog;
    if (!fog) return;
    const mul = this.state.fogMul;
    if (fog instanceof THREE.FogExp2 && this.baseFog.kind === 'exp2') {
      fog.density = Math.min(0.022, this.baseFog.density * mul * (1 + this.haze * (this.haze > 0 ? 0.18 : 0.22)));
    } else if (fog instanceof THREE.Fog && this.baseFog.kind === 'linear') {
      fog.near = Math.max(1, this.baseFog.near / mul);
      fog.far = Math.max(40, this.baseFog.far / mul);
    }
    this.computeSkyColor(this.baseFogColor, _col);
    fog.color.copy(_col);
    if (this.haze > 0) {
      fog.color.lerp(_haze.setHex(0xb3a186).multiplyScalar((this.state.sunMul * 0.5 + 0.5) * this.daylight), this.haze * 0.2);
    }
    if (this.baseBackground && this.scene.background instanceof THREE.Color) {
      this.computeSkyColor(this.baseBackground, _col);
      this.scene.background.copy(_col);
    }
  }

  private applyLights(): void {
    if (!this.controlLights) return;
    const s = this.state;
    for (const l of this.suns) {
      l.intensity = (this.baseIntensity.get(l) ?? 1) * s.sunMul;
    }
    for (const l of this.ambients) {
      l.intensity = (this.baseIntensity.get(l) ?? 1) * s.ambientMul + s.flash * 1.6;
    }
  }

  private applyWetness(): void {
    const w = this.state.wetness;
    if (Math.abs(w - this.lastWetApplied) < 0.01) return;
    this.lastWetApplied = w;
    for (const [m, e] of this.wetMats) {
      m.color.copy(e.color).multiplyScalar(1 - 0.32 * w);
      m.roughness = e.roughness * (1 - 0.52 * w);
    }
  }

  private applyRain(dt: number, camera: THREE.Camera): void {
    const s = this.state;
    this.rain.visible = s.rain > 0.01;
    if (!this.rain.visible) return;
    const vx = s.wind * 0.35 - this.windBias.x * 0.38;
    const vy = -(15.5 + s.rain * 4.5);
    const vz = s.wind * 0.12 - this.windBias.y * 0.38;

    this.rainOffset.x = (this.rainOffset.x + vx * dt) % this.rainBox.x;
    this.rainOffset.y = (this.rainOffset.y + vy * dt) % this.rainBox.y;
    this.rainOffset.z = (this.rainOffset.z + vz * dt) % this.rainBox.z;

    const u = this.rainMat.uniforms;
    camera.getWorldPosition(_camPos);
    u.uCam.value.copy(_camPos);
    (u.uOffset.value as THREE.Vector3).copy(this.rainOffset);
    (u.uVel.value as THREE.Vector3).set(vx, vy, vz);
    u.uLen.value = 0.75 + Math.min(0.65, Math.hypot(vx, vz) * 0.045);
    u.uIntensity.value = s.rain;
    this.computeSkyColor(this.baseFogColor, _col);
    // la nuit, les gouttes ne sont plus des traînées blanches (seuls les phares les éclairent)
    (u.uColor.value as THREE.Color).copy(_col).lerp(WHITE, 0.2 + 0.35 * this.daylight);
  }
}
