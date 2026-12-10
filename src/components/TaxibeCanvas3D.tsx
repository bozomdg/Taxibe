import React, { useEffect, useRef } from 'react';

import * as THREE from 'three';
import { TaxibeLine, TaxibeVehicleSpec } from '../data/madagascarData';
import { soundEngine } from '../utils/soundEffects';
import { createSkyDome } from '../engine/proceduralTextures';
import { buildMalagasyTaxibe } from '../engine/malagasyBusModels';
import { install, manual, sendKey } from '../hook';
import {
  animatePersonBrace,
  animatePersonHail,
  animatePersonIdle,
  animatePersonWalk,
  animateReceveur,
  ArticulatedPersonRig,
  createArticulatedPerson,
  PERSON_ANIM_RADIUS,
  resetPersonPose
} from '../engine/malagasyCharacters';
import { buildTrafficVehicle, TrafficVehicleRig, TrafficVehicleType } from '../engine/malagasyVehicles';
import { makeObb2D, type Obb2D, pointHitsObb2D, testObbOverlap } from '../engine/collision2d';
import { applyTimeOfDay, clearLitWindows, matCarGlass, matCarPaint, matLamp, matPlain } from '../engine/pbrMaterials';
import { updateCockpitArms } from '../engine/cockpitModel';
import { PedestrianRagdoll } from '../engine/pedestrianRagdoll';
import { buildRoadSignage, type SignSpec } from '../engine/roadSigns';
import {
  baseMassForVehicle,
  createInitialPhysicsState,
  GearLabel,
  getDrivetrainSpec,
  RoadQuery,
  StepResult,
  stepVehiclePhysics
} from '../engine/vehiclePhysics';
import { buildMalagasyWorld, StopVisual } from '../engine/malagasyWorld';
import {
  createPedMind,
  firstFrom,
  hazeProfile,
  newVehicleSample,
  type PedMind,
  posePedestrian,
  thinkPedestrian,
  UrbanPollution
} from '../engine/urbanPollution';
import { getRouteFrame, quartierAt } from '../engine/tanaGeo';
import { buildTanaCity, CITY_GROUND_Y } from '../engine/tanaCity';
import { shapeRoad, clearRoadsideObjects, buildRoadOverhaul, makeTerrainSampler } from '../engine/roadOverhaul';
import { WeatherSystem, type WeatherKind } from '../engine/weather';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { N8AOPass } from 'n8ao';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import {
  blurPx,
  buy,
  consume,
  deathCause,
  drowsyStep,
  faint,
  FATIGUE,
  FUEL_PRICE_PER_PERCENT,
  GESTURES,
  JERRYCAN_PERCENT,
  middleFinger,
  newDrowsy,
  peeStep,
  pumpFuel,
  SHOP_ITEMS,
  sleepHours,
  sleepNeeds,
  startingInventory,
  startingNeeds,
  tickFatigue,
  tickNeeds,
  wetSelf,
  type DeathCause,
  type ItemId
} from '../engine/survival';
import { carHitsWalker, inZone, WALK, walkStep, type Walker } from '../engine/onFoot';
import { addHours, advanceClock, CLOCK, dayKeys, dayLightAt, formatClock, isNight, newClock } from '../engine/gameClock';
import { buildHome, carvePlot, chooseHomeZ, HOME, toWorld } from '../engine/home';
import { buildSideStreet } from '../engine/sideStreet';
import {
  alignTo,
  chooseJunction,
  makeSideStreet,
  netToWorld,
  pickStreet,
  planRoute,
  roadYawOf,
  STREET,
  streetToWorld,
  toLineFrame,
  toStreetFrame,
  whereOnNet,
  wrapAngle,
  type JunctionQuery,
  type NavInfo,
  type SideStreet,
  type StreetNet
} from '../engine/streets';
import { drawMinimap, type MinimapData } from '../engine/minimap';
import { writeSave, type SaveData } from '../engine/saveGame';
import { createFirstPersonBody, updateFirstPersonBody, type Gesture } from '../engine/firstPersonBody';
import { createEngineMode, type EngineTelemetry } from '../engine/engineMode';
import { buyPart, effectsOf, newMaintenance, RECHARGE_PRICE, startedEvent, tickWear, type PartId } from '../engine/maintenance';

/**
 * Filtre « PS2 » optionnel, appliqué après OutputPass (couleurs déjà en sRGB) :
 * image 640×448 étirée comme sur la console, halo doux, saturation et teinte chaude.
 */
const PS2_FILTER = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      const vec2 px = vec2(640.0, 448.0);
      vec2 uv = (floor(vUv * px) + 0.5) / px;
      vec3 c = texture2D(tDiffuse, uv).rgb;
      vec2 o = 2.5 / px;
      vec3 h = texture2D(tDiffuse, uv + vec2(o.x, 0.0)).rgb + texture2D(tDiffuse, uv - vec2(o.x, 0.0)).rgb
        + texture2D(tDiffuse, uv + vec2(0.0, o.y)).rgb + texture2D(tDiffuse, uv - vec2(0.0, o.y)).rgb
        + texture2D(tDiffuse, uv + o).rgb + texture2D(tDiffuse, uv - o).rgb
        + texture2D(tDiffuse, uv + vec2(o.x, -o.y)).rgb + texture2D(tDiffuse, uv + vec2(-o.x, o.y)).rgb;
      h *= 0.125;
      c = mix(c, max(c, h), 0.55);
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      c = mix(vec3(l), c, 1.18);
      c = c * vec3(1.05, 1.0, 0.9) + vec3(0.035, 0.03, 0.025);
      c = (c - 0.5) * 1.06 + 0.5;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`
};
export type CameraMode = 'chase' | 'cockpit' | 'drone';
export type CockpitAction = 'beer' | 'toka' | 'cigarette' | 'food' | 'water' | 'jerrycan';

/** Article de l'inventaire consommé par chaque action (touches 1 à 5). */
const ACTION_ITEM: Record<Exclude<CockpitAction, 'jerrycan'>, 'beer' | 'toka' | 'cigarettes' | 'mofo' | 'rano'> = {
  beer: 'beer',
  toka: 'toka',
  cigarette: 'cigarettes',
  food: 'mofo',
  water: 'rano'
};
const DIGIT_ACTIONS: CockpitAction[] = ['beer', 'toka', 'cigarette', 'food', 'water', 'jerrycan'];

/** Durée de l’animation boire / fumer (s) */
const COCKPIT_ACTION_TIME = 2.8;

/** Position du pommeau sur la grille de vitesses (tangage, roulis du levier) */
const GEAR_SHIFTER_POSES: Record<string, [number, number]> = {
  R: [-0.3, -0.2],
  N: [0, 0],
  '1': [0.3, -0.2],
  '2': [-0.3, -0.2],
  '3': [0.3, 0],
  '4': [-0.3, 0],
  '5': [0.3, 0.2]
};

const COCKPIT_CONTROL_HINTS: Record<string, string> = {
  ignition: 'Clé de contact (I) — clic maintenu : le démarreur entraîne le moteur',
  choke: 'Tirette de starter (C) — clic : tirer, puis repousser une fois chaud',
  gear: 'Levier de vitesses (E/R) — clic : monter un rapport, clic droit : rétrograder',
  handbrake: 'Frein à main (Espace) — clic : serrer / relâcher',
  headlights: 'Commodo phares (L) — clic : Éteints / Croisement / Pleins phares',
  wipers: 'Commodo essuie-glaces (K) — clic : Arrêt / Lent / Rapide'
};

const COCKPIT_IDLE_HINT =
  'Vue chauffeur : clé (I), starter (C), vitesses (E/R), frein à main (Espace), phares (L), essuie-glaces (K).';

export interface TelemetryState {
  speedKmh: number;
  distanceMeters: number;
  lapCount: number;
  passengersOnBoard: number;
  maxCapacity: number;
  ariaryEarned: number;
  suspensionHealth: number;
  fuelPercent: number;
  inStopZone: boolean;
  activeStopName: string | null;
  boardingProgress: number;
  nextStopName: string;
  nextStopDistance: number;
  receveurMessage: string;
  receveurMood: 'call' | 'board' | 'go' | 'warn';
  currentGps: string;
  gear: GearLabel;
  rpm: number;
  /** Conduite manuelle « My Summer Car » */
  engineState: 'off' | 'cranking' | 'running' | 'stalled';
  engineHealth: number;
  engineTorqueNm: number;
  coolantTemp: number;
  clutchWear: number;
  /** 0 = embrayé, 100 = pédale au plancher (débrayé) */
  clutchPercent: number;
  clutchSlip: number;
  wheelSlip: number;
  chokePercent: number;
  limiterActive: boolean;
  redlineRpm: number;
  limiterRpm: number;
  /** Aides de conduite actives (embrayage + boîte automatiques) */
  assist: boolean;
  roadGradePercent: number;
  surfaceType: 'asphalt' | 'cobble' | 'laterite';
  isDrifting: boolean;
  routeLengthMeters: number;
  thirst: number;
  stress: number;
  intoxication: number;
  cigaretteCount: number;
  /** Besoins et inventaire « My Summer Car » (src/engine/survival.ts) */
  hunger: number;
  /** Vessie (%) : U pour faire pipi à pied, à 100 % on se fait dessus */
  bladder: number;
  inventory: { mofo: number; rano: number; beer: number; toka: number; jerrycan: number };
  /** Chauffeur sorti du taxi-be (Entrée) */
  onFoot: boolean;
  /** Ce que le chauffeur à pied peut faire ici */
  footPrompt: string;
  /** À portée du comptoir d'une épicerie */
  nearShop: boolean;
  /** Distance (m, le long de la ligne) de la station GASOIL et de l'épicerie les plus proches */
  nearestPumpMeters: number;
  nearestShopMeters: number;
  deathCause: DeathCause | null;
  cockpitMessage: string;
  /** Aide affichée quand la souris survole un organe de l’habitacle */
  cockpitHint: string;
  worldEventMessage: string;
  worldEventType: 'accident' | 'pedestrian' | null;
  weatherKind: WeatherKind;
  weatherRain: number;
  headlightMode: 0 | 1 | 2;
  /** Entretien du moteur, pièces et vue moteur (capot ouvert) */
  engine: EngineTelemetry;
  /** À portée du comptoir d'un garage de pièces */
  nearGarage: boolean;
  /** Horloge du jeu (« Jour 1, 17:30 ») et fatigue du chauffeur (%) */
  clock: string;
  fatigue: number;
  /** Distance (m, le long de la ligne) de la maison du chauffeur */
  homeMeters: number;
  /** Itinéraire vers la destination choisie (N) : consigne, prochaine manœuvre et mètres jusqu'à elle */
  nav: { target: string; text: string; meters: number; kind: NavInfo['kind'] } | null;
}

interface TaxibeCanvas3DProps {
  line: TaxibeLine;
  vehicle: TaxibeVehicleSpec;
  cameraMode: CameraMode;
  timeOfDay: 'golden' | 'midday';
  weatherMode?: WeatherKind | 'auto';
  onWeatherModeChange?: (mode: WeatherKind | 'auto') => void;
  isPaused: boolean;
  touchControls: {
    throttle: boolean;
    brake: boolean;
    left: boolean;
    right: boolean;
    clutch?: boolean;
    starter?: boolean;
    choke?: boolean;
    shiftUp?: boolean;
    shiftDown?: boolean;
    handbrake?: boolean;
  };
  hornTrigger: number;
  headlightTrigger?: number;
  cockpitAction: { id: number; action: CockpitAction } | null;
  onRequestCockpitMode?: () => void;
  onTelemetryUpdate: (telemetry: TelemetryState) => void;
  /** Aides de conduite : embrayage/boîte automatiques (conduite arcade d'origine) */
  assistMode: boolean;
  /** Filtre d'image façon PS2 / GTA SA (désactivé : rendu moderne inchangé) */
  ps2Filter?: boolean;
  /** Ombres de contact (occlusion ambiante n8ao) ; coupées d'office si le GPU passe sous 40 i/s */
  ambientOcclusion?: boolean;
  /** Achat demandé dans l'épicerie (le chauffeur doit être au comptoir) */
  shopRequest?: { id: number; item: ItemId } | null;
  /** Achat d'une pièce (ou recharge de la batterie) demandé au garage */
  garageRequest?: { id: number; part: PartId | 'recharge' } | null;
  /** Partie reprise depuis la sauvegarde (lue quand la scène se construit) */
  resume?: SaveData | null;
  /** Canvas de la mini-carte, posé par le HUD ; la boucle de jeu y dessine */
  minimapRef?: React.RefObject<HTMLCanvasElement | null>;
}

interface TrafficCar {
  zPos: number;
  dir: 1 | -1;
  laneX: number;
  baseLaneX: number;
  targetLaneX: number;
  baseSpeed: number;
  currentSpeed: number;
  mass: number;
  rig: TrafficVehicleRig;
  length: number;
  frontExtent: number;
  backExtent: number;
  halfWidth: number;
  lastHitTime: number;
  /** idle → signal (clignotant avant de déboîter) → pass (voie opposée) → back (rabattement) */
  overtake: 'idle' | 'signal' | 'pass' | 'back';
  overtakeTimer: number;
  overtakeTarget: TrafficCar | 'player' | null;
  blink: -1 | 0 | 1;
  accel: number;
  steer: number;
  wheelPhase: number;
  /** caractère du conducteur, tiré au départ : temps inter-véhicules (s) et facteur d'accélération */
  headway: number;
  accelMul: number;
  /** secondes passées arrêté juste derrière le taxi-be (coup de klaxon au-delà de 3 s) */
  stuck: number;
}

/** Scooters et taxi-be : changent de voie et se rabattent plus sec que les autres. */
const nimble = (type: TrafficVehicleType) => type === 'scooter' || type === 'sprinter' || type === 'bongo' || type === 'mercedes307';

/** Entrées neutres quand personne n'est au volant (chauffeur dehors ou mort). */
const NO_KEYS: Record<string, boolean> = {};
const NO_TOUCH: TaxibeCanvas3DProps['touchControls'] = {
  throttle: false,
  brake: false,
  left: false,
  right: false
};

/** Longueur / demi-largeur de repli du taxibe joueur pour le trafic */
const BUS_HALF_LEN = 2.55;

/** Montagnes lointaines des Hautes Terres : anneau de silhouettes brumeuses suivant le joueur. */
function buildMountainRing(radius: number, height: number, seed: number, color: THREE.Color): THREE.Mesh {
  const seg = 160;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const h =
      height *
      (0.45 +
        0.3 * Math.sin(a * 3 + seed) +
        0.18 * Math.sin(a * 7.3 + seed * 2.1) +
        0.09 * Math.sin(a * 17.9 + seed * 0.7) +
        0.05 * Math.sin(a * 41 + seed));
    const x = Math.sin(a) * radius;
    const z = Math.cos(a) * radius;
    pos.push(x, -30, z, x, Math.max(6, h), z);
    if (i < seg) {
      const b = i * 2;
      idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, fog: false, side: THREE.DoubleSide }));
  m.frustumCulled = false;
  return m;
}

/** Ciel procédural (zénith d'altitude → horizon → terre rouge) pour l'environnement PMREM des reflets. */
function buildEnvScene(top: THREE.Color, horizon: THREE.Color, ground: THREE.Color): THREE.Scene {
  const s = new THREE.Scene();
  const geo = new THREE.SphereGeometry(10, 32, 16);
  const col: number[] = [];
  const p = geo.getAttribute('position');
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const h = p.getY(i) / 10;
    if (h >= 0) c.copy(horizon).lerp(top, Math.pow(h, 0.55));
    else c.copy(horizon).lerp(ground, Math.min(1, -h * 4));
    col.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  s.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  return s;
}

interface PedestrianCrossing {
  zPos: number;
  group: THREE.Group;
  rig: ArticulatedPersonRig;
  direction: 1 | -1;
  startedAt: number | null;
  completed: boolean;
  hit: boolean;
  ragdoll: PedestrianRagdoll;
}

/** Foule sur les trottoirs + vendeurs ambulants (percutables comme les passants). */
interface SidewalkAgent {
  kind: 'crowd' | 'vendor';
  zPos: number;
  /** Offset latéral fixe par rapport au centre de la route */
  homeX: number;
  group: THREE.Group;
  rig: ArticulatedPersonRig;
  /** Sens de marche le long de la route */
  dirZ: 1 | -1;
  walkSpeed: number;
  phase: number;
  hit: boolean;
  ragdoll: PedestrianRagdoll;
  mind: PedMind;
}

interface GoreDebris {
  mesh: THREE.Object3D;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  life: number;
  maxLife: number;
  onGround: boolean;
  isLimb: boolean;
}

interface BloodPool {
  mesh: THREE.Mesh;
  age: number;
}

interface PoliceCheckpoint {
  zPos: number;
  group: THREE.Group;
  officer: ArticulatedPersonRig;
  lastControlAt: number;
}

const ROUTE_LENGTH = 2400;

export const TaxibeCanvas3D: React.FC<TaxibeCanvas3DProps> = ({
  line,
  vehicle,
  cameraMode,
  timeOfDay,
  weatherMode = 'auto',
  onWeatherModeChange,
  isPaused,
  touchControls,
  hornTrigger,
  headlightTrigger = 0,
  cockpitAction,
  onRequestCockpitMode,
  onTelemetryUpdate,
  assistMode,
  ps2Filter = false,
  ambientOcclusion = true,
  shopRequest = null,
  garageRequest = null,
  resume = null,
  minimapRef
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const minimapPropRef = useRef(minimapRef);
  minimapPropRef.current = minimapRef;
  // sauvegarde à reprendre, lue quand la scène se construit ; App la remet à null dès qu'on change de ligne,
  // de taxi-be ou d'heure de départ (la scène se reconstruit alors en nouvelle partie)
  const resumeRef = useRef(resume);
  resumeRef.current = resume;

  const cameraModeRef = useRef<CameraMode>(cameraMode);
  cameraModeRef.current = cameraMode;

  const isPausedRef = useRef<boolean>(isPaused);
  isPausedRef.current = isPaused;

  const touchControlsRef = useRef(touchControls);
  touchControlsRef.current = touchControls;

  const assistModeRef = useRef(assistMode);
  assistModeRef.current = assistMode;
  const ps2FilterRef = useRef(ps2Filter);
  ps2FilterRef.current = ps2Filter;
  const ambientOcclusionRef = useRef(ambientOcclusion);
  ambientOcclusionRef.current = ambientOcclusion;

  const onTelemetryRef = useRef(onTelemetryUpdate);
  onTelemetryRef.current = onTelemetryUpdate;

  const onRequestCockpitRef = useRef(onRequestCockpitMode);
  onRequestCockpitRef.current = onRequestCockpitMode;

  const weatherModeRef = useRef<WeatherKind | 'auto'>(weatherMode);
  weatherModeRef.current = weatherMode;
  const onWeatherModeChangeRef = useRef(onWeatherModeChange);
  onWeatherModeChangeRef.current = onWeatherModeChange;
  const weatherSystemRef = useRef<WeatherSystem | null>(null);

  useEffect(() => {
    const ws = weatherSystemRef.current;
    if (!ws) return;
    if (weatherMode === 'auto') {
      ws.auto = true;
    } else {
      ws.auto = false;
      ws.setWeather(weatherMode, 4.5);
    }
  }, [weatherMode]);

  const honkScatterRef = useRef<number>(0);
  const pendingToggleHeadlightsRef = useRef<boolean>(false);
  const pendingCockpitActionRef = useRef<CockpitAction | null>(null);
  const lastCockpitActionIdRef = useRef(0);

  useEffect(() => {
    if (headlightTrigger > 0) {
      pendingToggleHeadlightsRef.current = true;
    }
  }, [headlightTrigger]);

  const pendingShopRef = useRef<ItemId | null>(null);
  const lastShopIdRef = useRef(0);
  useEffect(() => {
    if (shopRequest && shopRequest.id !== lastShopIdRef.current) {
      lastShopIdRef.current = shopRequest.id;
      pendingShopRef.current = shopRequest.item;
    }
  }, [shopRequest]);

  const pendingGarageRef = useRef<PartId | 'recharge' | null>(null);
  const lastGarageIdRef = useRef(0);
  useEffect(() => {
    if (garageRequest && garageRequest.id !== lastGarageIdRef.current) {
      lastGarageIdRef.current = garageRequest.id;
      pendingGarageRef.current = garageRequest.part;
    }
  }, [garageRequest]);

  useEffect(() => {
    if (cockpitAction && cockpitAction.id !== lastCockpitActionIdRef.current) {
      lastCockpitActionIdRef.current = cockpitAction.id;
      pendingCockpitActionRef.current = cockpitAction.action;
    }
  }, [cockpitAction]);

  useEffect(() => {
    if (hornTrigger > 0) {
      soundEngine.playKlaxon();
      honkScatterRef.current = 1.4;
    }
  }, [hornTrigger]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    let effectDisposed = false;

    // --- 1. SCENE, SKY DOME & RENDERER ---
    const scene = new THREE.Scene();
    const isGolden = timeOfDay === 'golden';
    // Horloge du jeu (src/engine/gameClock.ts) : heure de départ du menu, ou celle de la sauvegarde reprise.
    // shortcut: les reflets (PMREM) et quelques décors restent ceux de la lumière du menu, à refaire si la nuit les trahit.
    const resumeSave = resumeRef.current?.lineId === line.id ? resumeRef.current : null;
    const clock = resumeSave ? newClock(resumeSave.hour, resumeSave.day) : newClock(CLOCK.startHour[timeOfDay]);
    const dayKeyframes = dayKeys({ top: line.skyTopHex, horizon: line.skyHorizonHex });
    const daylight = dayLightAt(dayKeyframes, clock.hour, { ...dayKeyframes[0][1] });
    // brume = couleur exacte de l'horizon du dôme céleste (pas de couture ciel / décor)
    const fogColor = new THREE.Color(isGolden ? line.skyHorizonHex : '#DBEAFE');
    scene.background = fogColor;
    scene.fog = new THREE.FogExp2(fogColor.getHex(), isGolden ? 0.0026 : 0.0021);

    const camera = new THREE.PerspectiveCamera(
      62,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.35,
      650
    );

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance'
    });
    // Plafonner le DPR à 1.5 évite de rendre en 4K/5K sur écrans HiDPI sans perte visuelle.
    const renderPixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(renderPixelRatio);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoft est retiré de three 0.187 (remplacé à l'identique)
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = isGolden ? 1.15 : 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const skyDome = createSkyDome(line.skyTopHex, line.skyHorizonHex, isGolden);
    scene.add(skyDome);

    // --- Post-processing : scène + occlusion ambiante ½ rés. + Bloom ½ rés. + Output (ACES/sRGB) + SMAA ---
    // (Sans GTAOPass ni MSAA 4x offscreen qui doublaient le coût géométrique et le fillrate : l'AO n8ao et le
    //  SMAA les remplacent à moindre coût, docs/architecture/adr-0001-anticrenelage-et-occlusion-ambiante.md)
    const composer = new EffectComposer(renderer);
    composer.setPixelRatio(renderPixelRatio);
    composer.setSize(container.clientWidth, container.clientHeight);
    const renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);
    // l'AO rend la scène elle-même : le RenderPass ne sert plus qu'au filtre PS2 et au repli d'un GPU trop lent
    const aoPass = new N8AOPass(scene, camera);
    aoPass.configuration.gammaCorrection = false; // l'OutputPass convertit déjà en sRGB
    aoPass.configuration.halfRes = true;
    aoPass.configuration.aoRadius = 2;
    aoPass.configuration.distanceFalloff = 1;
    aoPass.configuration.intensity = 2.2;
    aoPass.setQualityMode('Low');
    // sans ça, n8ao parcourt toute la scène à chaque image et, voyant des vitres, la redessine 2 fois de plus
    // (68 ms au lieu de 24 sur une GTX 1060) ; prix : les vitres qui écrivent la profondeur masquent l'AO derrière elles
    aoPass.autoDetectTransparency = false;
    composer.addPass(aoPass);
    /** aoOn : le GPU suit (faux après le repli) ; aoWanted : réglage du joueur à l'image précédente */
    let aoOn = true;
    let aoWanted = true;

    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(
        Math.max(1, container.clientWidth >> 1),
        Math.max(1, container.clientHeight >> 1)
      ),
      // seuil au-dessus d'une carrosserie blanche éclairée par nos phares : seuls les lampes et le soleil débordent
      0.25,
      0.4,
      1.0
    );
    composer.addPass(bloomPass);

    const outputPass = new OutputPass();
    composer.addPass(outputPass);
    // anticrénelage : les cibles du composer n'ont pas de MSAA (l'option antialias du renderer ne s'y applique pas)
    const smaaPass = new SMAAPass();
    composer.addPass(smaaPass);
    const ps2Pass = new ShaderPass(PS2_FILTER);
    ps2Pass.enabled = false;
    composer.addPass(ps2Pass);

    // Environnement PMREM procédural : ciel des Hautes Terres + horizon de terre rouge → reflets
    // réalistes sur carrosseries vernies, vitres et chromes (pas d'image externe).
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = buildEnvScene(
      new THREE.Color(isGolden ? '#6d5a8c' : '#4a86c8'),
      new THREE.Color(isGolden ? '#ffb070' : '#dbe8f2'),
      new THREE.Color('#9a3b26')
    );
    const envRT = pmrem.fromScene(envScene, 0.035);
    scene.environment = envRT.texture;
    scene.environmentIntensity = isGolden ? 0.45 : 0.6;
    pmrem.dispose();

    // Silhouettes de montagnes (Ankaratra, collines d'Analamanga) dans la brume
    const mountainsFar = buildMountainRing(440, 70, 1.7, new THREE.Color(isGolden ? '#b9806e' : '#9fb3c4').lerp(fogColor, 0.35));
    const mountainsNear = buildMountainRing(395, 46, 4.2, new THREE.Color(isGolden ? '#8a5a4e' : '#7d8f86').lerp(fogColor, 0.25));
    scene.add(mountainsFar, mountainsNear);
    const mountainBase = [mountainsFar, mountainsNear].map((m) => (m.material as THREE.MeshBasicMaterial).color.clone());

    // --- 2. HIGHLAND LIGHTING & SUN ---
    // Ciel d'altitude (bleu clair / or chaud) et rebond de la latérite rouge
    // Lumière ambiante faible (pilotée par le système météo avec l'hémisphère)
    // golden : appoint froid (ciel lavande) face au soleil orange, sinon les ombres virent au même orange que le reste
    const ambientLight = new THREE.AmbientLight(isGolden ? 0xb8b6dc : 0xf8fafc, isGolden ? 0.25 : 0.22);
    scene.add(ambientLight);

    const hemiLight = new THREE.HemisphereLight(
      isGolden ? 0x8f9ccc : 0x7dd3fc,
      isGolden ? 0x6e4636 : 0x9a3b26, // golden : rebond du sol moins rouge, il s'ajoutait au soleil orange
      isGolden ? 0.55 : 0.75
    );
    scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight(
      isGolden ? 0xffa25a : 0xfff3df,
      isGolden ? 2.6 : 3.2
    );
    // Soleil bas et rasant en Golden Hour → ombres longues
    const sunOffset = isGolden ? new THREE.Vector3(115, 34, 70) : new THREE.Vector3(60, 105, -40);
    dirLight.position.copy(sunOffset);
    dirLight.castShadow = true;
    const shadowMapSize = window.innerWidth < 900 ? 1024 : 1536;
    dirLight.shadow.mapSize.width = shadowMapSize;
    dirLight.shadow.mapSize.height = shadowMapSize;
    dirLight.shadow.camera.near = 5;
    dirLight.shadow.camera.far = 210;
    dirLight.shadow.bias = -0.0004;
    dirLight.shadow.normalBias = 0.035;
    dirLight.shadow.radius = 2;
    const d = 48;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    scene.add(dirLight, dirLight.target);

    // Lumière de contre-jour douce (détache silhouettes et véhicules du fond)
    const rimLight = new THREE.DirectionalLight(isGolden ? 0xffc38a : 0xb9d8ff, isGolden ? 0.55 : 0.4);
    scene.add(rimLight, rimLight.target);
    const shadowCenter = new THREE.Vector3();
    const sunDir = sunOffset.clone().normalize();

    const sunMesh = new THREE.Mesh(
      new THREE.SphereGeometry(20, 24, 24),
      new THREE.MeshBasicMaterial({
        color: isGolden ? 0xff7b38 : 0xfef08a,
        fog: false
      })
    );
    scene.add(sunMesh);

    // --- 3. ROAD SPLINE QUERY FUNCTIONS ---
    const routeFrame = getRouteFrame(line.id);
    const legacyRoad: RoadQuery = {
      getRoadX: (z: number) => Math.sin(z * 0.0075) * 14 + Math.cos(z * 0.018) * 5.5,
      getRoadY: (z: number) =>
        (Math.sin(z * 0.009) * 6.5 + Math.cos(z * 0.022) * 2.5) * line.hilliness,
      getRoadSlopeX: (z: number) => {
        const dz = 1.0;
        return (legacyRoad.getRoadX(z + dz) - legacyRoad.getRoadX(z - dz)) / (2 * dz);
      },
      getRoadCurvature: (z: number) => {
        const y1 = Math.atan2(legacyRoad.getRoadSlopeX(z + 1.5), 1);
        const y0 = Math.atan2(legacyRoad.getRoadSlopeX(z - 1.5), 1);
        return (y1 - y0) / 3.0;
      }
    };
    // Route adoucie (cap max ~25°) : fini les arbres/bâtiments qui finissent sur la chaussée
    const shapedFlag = routeFrame as unknown as { shaped?: boolean } | null;
    if (routeFrame && shapedFlag && !shapedFlag.shaped) {
      routeFrame.road = shapeRoad(routeFrame.road, line, routeFrame.totalLength);
      shapedFlag.shaped = true;
    }
    const road: RoadQuery = routeFrame ? routeFrame.road : legacyRoad;
    if (routeFrame) road.isCobble = (z) => quartierAt(routeFrame.sectors, z) === '67ha';
    const routeLength = routeFrame ? routeFrame.totalLength : ROUTE_LENGTH;

    // --- 4. BUILD MADAGASCAR SCENERY, LANDMARKS, STOPS & POTHOLES ---
    const { stopVisuals, potholes, particles, clouds, shops, pumps, garages, update: worldUpdate } = buildMalagasyWorld(
      scene,
      line,
      road,
      routeLength,
      isGolden,
      routeFrame ? { sectors: routeFrame.sectors, stopZ: routeFrame.stopZ } : undefined
    );

    let cityUpdate: ((playerZ: number) => void) | null = null;
    if (routeFrame) {
      const city = buildTanaCity(scene, line, routeFrame, isGolden);
      clearRoadsideObjects(city.group, road);
      cityUpdate = city.update;
    }
    const overhaul = buildRoadOverhaul(
      scene,
      line,
      road,
      routeLength,
      stopVisuals.map((s) => s.zPos),
      routeFrame ? routeFrame.sectors : undefined,
      potholes
    );

    // --- 5. BUILD DENSE, INTELLIGENT MALAGASY TRAFFIC ---
    const trafficCars: TrafficCar[] = [];
    let lastTrafficHonkAt = -1e9;
    const densityBoost = Math.max(0.85, line.trafficDensity * 1.65);
    const numTraffic = Math.max(24, Math.floor((routeLength / 2400) * 28 * densityBoost));
    // Mix réaliste de Tana : taxis 2CV / 4L crème, taxibe concurrents, utilitaires, scooters, charrettes à zébus
    const trafficTypes: TrafficVehicleType[] = [
      '2cv', 'sprinter', '4l', 'mercedes307', '2cv', 'bongo',
      'pickup', '4l', 'scooter', 'sprinter', '2cv', 'sarety'
    ];

    for (let t = 0; t < numTraffic; t++) {
      // Spread cars organically with slight clusters to simulate Tana congestion pockets
      const clusterOffset = Math.sin(t * 2.3) * 18;
      const zPos =
        (((t * (routeLength / numTraffic) + 95 + clusterOffset) % routeLength) + routeLength) %
        routeLength;
      // près du départ du joueur (z = 40, cf. createInitialPhysicsState) : voie d'en face, sinon la caméra traversait le véhicule
      const dir: 1 | -1 = t % 2 === 0 || Math.abs(zPos - 40) < 30 ? -1 : 1;
      const carType = trafficTypes[t % trafficTypes.length];
      const rig = buildTrafficVehicle(carType, t + 1, isGolden);
      scene.add(rig.root);
      // Conduite à droite : dir 1 → voie -x, dir -1 → voie +x ; deux-roues et charrettes serrent le trottoir
      const laneMag = carType === 'sarety' ? 4.3 : carType === 'scooter' ? 4.5 : 3.05;
      const baseLaneX = dir === 1 ? -laneMag : laneMag;
      // chaque conducteur a son caractère (fixe d'une partie à l'autre) : vitesse ±15 %, 1,0 à 1,8 s derrière
      // le véhicule de devant, accélération ×0,8 à ×1,25
      const trait = (k: number) => {
        const x = Math.sin((t + 1) * 12.9898 + k * 78.233) * 43758.5453;
        return x - Math.floor(x);
      };
      const cruise = rig.baseSpeed * (0.85 + 0.3 * trait(1));

      trafficCars.push({
        zPos,
        dir,
        laneX: baseLaneX,
        baseLaneX,
        targetLaneX: baseLaneX,
        baseSpeed: cruise,
        currentSpeed: cruise,
        mass: rig.mass,
        rig,
        length: rig.length,
        frontExtent: rig.frontExtent,
        backExtent: rig.backExtent,
        halfWidth: rig.halfWidth,
        lastHitTime: 0,
        overtake: 'idle',
        overtakeTimer: 0,
        overtakeTarget: null,
        blink: 0,
        accel: 0,
        steer: 0,
        wheelPhase: 0,
        headway: 1.0 + 0.8 * trait(2),
        accelMul: 0.8 + 0.45 * trait(3),
        stuck: 0
      });
    }

    // --- 6. BUILD PLAYER TAXIBE MODEL RIG ---
    const taxibe = buildMalagasyTaxibe(vehicle, line);
    scene.add(taxibe.root);
    const glbHeadlightMats: THREE.MeshStandardMaterial[] = [];

    // --- 6b. SYSTÈME MÉTÉO (pluie 3D, éclairs, brouillard, sol mouillé, pare-brise) ---
    const weather = new WeatherSystem({
      scene,
      sun: dirLight,
      ambient: [ambientLight, hemiLight],
      initial: weatherModeRef.current === 'auto' ? 'clear' : weatherModeRef.current,
      auto: weatherModeRef.current === 'auto',
      rainCount: 4200,
      nearFade: cameraModeRef.current === 'cockpit' ? 1.05 : 2.5,
      onThunder: (e) => {
        if (!isPausedRef.current) {
          soundEngine.playThunder(e.strength);
        }
      }
    });
    weather.registerMaterials(scene);

    // --- 6c. JOUR ET NUIT : ciel, brume, soleil (ou lune) et éclairage public suivent l'horloge ---
    const skyU = (skyDome.material as THREE.ShaderMaterial).uniforms;
    const _fogBase = new THREE.Color();
    let lightsOn = -1;
    const applyDaylight = () => {
      const L = dayLightAt(dayKeyframes, clock.hour, daylight);
      _fogBase.setHex(L.skyBottom);
      weather.setBaseFogColor(_fogBase);
      weather.setBaseFogDensity(L.fogDensity);
      weather.setDaylight(L.daylight);
      renderer.toneMappingExposure = L.exposure;
      ambientLight.color.setHex(L.ambient);
      weather.setBaseLightIntensity(ambientLight, L.ambientI);
      hemiLight.color.setHex(L.hemiSky);
      hemiLight.groundColor.setHex(L.hemiGround);
      weather.setBaseLightIntensity(hemiLight, L.hemiI);
      dirLight.color.setHex(L.sun);
      weather.setBaseLightIntensity(dirLight, L.sunI);
      sunOffset.set(L.sunX, L.sunY, L.sunZ);
      sunDir.copy(sunOffset).normalize();
      rimLight.color.setHex(L.rim);
      rimLight.intensity = L.rimI;
      (skyU.topColor.value as THREE.Color).setHex(L.skyTop);
      (skyU.midColor.value as THREE.Color).setHex(L.skyMid);
      (skyU.bottomColor.value as THREE.Color).setHex(L.skyBottom);
      (skyU.uCloudLit.value as THREE.Color).setHex(L.cloudLit);
      (skyU.uCloudShade.value as THREE.Color).setHex(L.cloudShade);
      mountainBase[0].setHex(L.mountainFar).lerp(_fogBase, 0.35);
      mountainBase[1].setHex(L.mountainNear).lerp(_fogBase, 0.25);
      (sunMesh.material as THREE.MeshBasicMaterial).color.setHex(L.disc);
      if (Math.abs(L.lightsOn - lightsOn) > 0.01) {
        lightsOn = L.lightsOn;
        applyTimeOfDay(lightsOn);
      }
    };
    const tunnelStart = routeFrame
      ? routeFrame.sectors.tunnelStart
      : line.id === 'ligne-119'
        ? 760
        : 0;
    const tunnelEnd = routeFrame
      ? routeFrame.sectors.tunnelEnd
      : line.id === 'ligne-119'
        ? 825
        : 0;
    weather.setTunnelBounds(
      tunnelStart,
      tunnelEnd,
      (z) => ({
        x: road.getRoadX(z),
        y: road.getRoadY(z),
        slopeX: road.getRoadSlopeX(z)
      }),
      routeFrame ? 9.0 : 8.0,
      routeFrame ? 14.5 : 13.5
    );
    weatherSystemRef.current = weather;
    const weatherSkyColor = new THREE.Color();

    // The custom GLB is Z-up; convert it to the game's Y-up, +Z-forward coordinates.
    // Keep the procedural model visible as a fallback until the file loads successfully.
    if (vehicle.id === 'mercedes-307d') {
      new GLTFLoader().load(
        '/models/taxi_brousse_refined.glb',
        (gltf) => {
          if (effectDisposed) return;

          const modelRoot = new THREE.Group();
          modelRoot.name = 'taxi-brousse-refined';
          modelRoot.scale.set(1.03, 0.78, 1.1);
          modelRoot.rotation.y = Math.PI / 2;

          const axisCorrection = new THREE.Group();
          axisCorrection.rotation.x = -Math.PI / 2;
          axisCorrection.add(gltf.scene);
          modelRoot.add(axisCorrection);
          gltf.scene.traverse((object) => {
            if (object instanceof THREE.Mesh) {
              object.castShadow = true;
              object.receiveShadow = true;
              const materials = Array.isArray(object.material)
                ? object.material
                : [object.material];
              materials.forEach((material) => {
                const textured = material as THREE.MeshStandardMaterial;
                if (textured.map) {
                  textured.map.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
                  textured.map.minFilter = THREE.LinearMipmapLinearFilter;
                  textured.map.magFilter = THREE.LinearFilter;
                  textured.map.needsUpdate = true;
                }
              });
            }
          });

          modelRoot.updateMatrixWorld(true);
          const bounds = new THREE.Box3().setFromObject(modelRoot);
          modelRoot.position.y = -bounds.min.y;
          taxibe.chassis.add(modelRoot);
          taxibe.chassis.updateMatrixWorld(true);

          // Fit player collision footprint tightly to the visible GLB chassis/bumpers (exclude mirrors)
          // and wire GLB headlamp meshes so they illuminate when headlights are toggled.
          const bodyBox = new THREE.Box3();
          const lampPositions: THREE.Vector3[] = [];
          modelRoot.traverse((obj) => {
            if (!(obj instanceof THREE.Mesh)) return;
            if (!obj.name.startsWith('mirror')) {
              bodyBox.expandByObject(obj);
            }
            if (/^headlamp/i.test(obj.name)) {
              const srcMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
              const lampMat =
                srcMat instanceof THREE.MeshStandardMaterial
                  ? srcMat.clone()
                  : new THREE.MeshStandardMaterial({ color: 0xfef9c3, roughness: 0.15 });
              lampMat.emissive = new THREE.Color(0xffe8a3);
              lampMat.emissiveIntensity = 0.15;
              obj.material = lampMat;
              glbHeadlightMats.push(lampMat);

              const lampBox = new THREE.Box3().setFromObject(obj);
              const lampCenter = new THREE.Vector3();
              lampBox.getCenter(lampCenter);
              taxibe.chassis.worldToLocal(lampCenter);
              lampPositions.push(lampCenter);
            }
          });
          if (!bodyBox.isEmpty()) {
            const localMin = taxibe.chassis.worldToLocal(bodyBox.min.clone());
            const localMax = taxibe.chassis.worldToLocal(bodyBox.max.clone());
            taxibe.footprint.halfWidth = Math.max(Math.abs(localMin.x), Math.abs(localMax.x));
            taxibe.footprint.halfFront = Math.max(1.8, localMax.z);
            taxibe.footprint.halfBack = Math.max(1.8, -localMin.z);
          }
          if (lampPositions.length >= 2) {
            lampPositions.sort((a, b) => a.x - b.x);
            for (let li = 0; li < Math.min(2, taxibe.headlightBeams.length); li++) {
              const lp = lampPositions[li];
              const frontZ = Math.max(lp.z + 0.04, taxibe.footprint.halfFront + 0.02);
              taxibe.headlightBeams[li].position.set(lp.x, lp.y, frontZ);
              taxibe.headlightBeams[li].target.position.set(lp.x * 0.6, 0.0, frontZ + 24);
              if (taxibe.headlightCones[li]) {
                taxibe.headlightCones[li].position.set(lp.x, lp.y, frontZ);
              }
              if (taxibe.headlightGlows[li]) {
                taxibe.headlightGlows[li].position.set(lp.x, lp.y, frontZ + 0.03);
              }
            }
          }

          weather.registerMaterials(modelRoot);

          const animatedDriver = taxibe.driverRightArm.parent;
          const retainedParts = new Set<THREE.Object3D>([
            taxibe.steeringWheel,
            taxibe.cockpitGroup,
            taxibe.windshieldRain.mesh,
            ...taxibe.cockpitControls,
            ...taxibe.headlightBeams.flatMap((b) => [b, b.target]),
            ...taxibe.headlightCones,
            ...taxibe.headlightGlows,
            taxibe.slidingDoor,
            taxibe.receveur.group,
            ...taxibe.seatedPassengers,
            ...taxibe.smokePuffs,
            ...(animatedDriver ? [animatedDriver] : [])
          ]);
          taxibe.chassis.children.forEach((child) => {
            if (child !== modelRoot) child.visible = retainedParts.has(child);
          });
          taxibe.wheelMeshes.forEach((wheel) => {
            wheel.visible = false;
          });
        },
        undefined,
        (error) => {
          if (!effectDisposed) {
            console.warn('Le modèle GLB n’a pas pu être chargé ; le modèle de secours reste actif.', error);
          }
        }
      );
    }

    // Animated pedestrians wait beside and cross at many marked road crossings (crowded streets).
    const CROSSING_RATIOS = [
      0.08, 0.14, 0.22, 0.29, 0.36, 0.43, 0.49, 0.55, 0.62, 0.69, 0.76, 0.83, 0.9
    ];
    const pedestrianCrossings: PedestrianCrossing[] = CROSSING_RATIOS.map((ratio, index) => {
      const zPos = routeLength * ratio;
      const direction: 1 | -1 = index % 2 === 0 ? 1 : -1;
      const rig = createArticulatedPerson(31 + index * 3, false);
      const group = rig.group;
      group.visible = false;
      group.position.set(road.getRoadX(zPos) + direction * 8, road.getRoadY(zPos), zPos);
      group.rotation.y = -direction * Math.PI * 0.5;
      scene.add(group);
      return {
        zPos,
        group,
        rig,
        direction,
        startedAt: null,
        completed: false,
        hit: false,
        ragdoll: new PedestrianRagdoll(rig)
      };
    });

    // --- SIDEWALK CROWD + AMBULANT VENDORS (hittable with same gore) ---
    const revivePerson = (rig: ArticulatedPersonRig) => {
      resetPersonPose(rig);
      rig.group.rotation.set(0, 0, 0);
      rig.head.visible = true;
      rig.leftArm.visible = true;
      rig.rightArm.visible = true;
      rig.leftLeg.visible = true;
      rig.rightLeg.visible = true;
    };

    const attachVendorProp = (rig: ArticulatedPersonRig, seed: number) => {
      const prop = new THREE.Group();
      const basinColors = [0x2563eb, 0xdc2626, 0x16a34a, 0xf59e0b, 0xdb2777];
      const basin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.3, 0.24, 0.16, 12),
        new THREE.MeshStandardMaterial({
          color: basinColors[seed % basinColors.length],
          roughness: 0.65
        })
      );
      basin.castShadow = true;
      prop.add(basin);
      // Marchandise colorée dans le bac
      const goodsMat = new THREE.MeshStandardMaterial({
        color: seed % 2 === 0 ? 0xfbbf24 : 0x4ade80,
        roughness: 0.85
      });
      for (let g = 0; g < 5; g++) {
        const item = new THREE.Mesh(
          new THREE.SphereGeometry(0.055 + (g % 3) * 0.02, 6, 5),
          goodsMat
        );
        item.position.set(
          Math.cos(g * 1.3) * 0.12,
          0.1 + (g % 2) * 0.04,
          Math.sin(g * 1.3) * 0.1
        );
        prop.add(item);
      }
      prop.position.y = 0.28;
      rig.head.add(prop);
      rig.accessories.push(prop);
    };

    const sidewalkAgents: SidewalkAgent[] = [];
    const crowdCount = Math.max(48, Math.floor(routeLength / 42));
    for (let i = 0; i < crowdCount; i++) {
      const isVendor = i % 4 === 0;
      const kind: SidewalkAgent['kind'] = isVendor ? 'vendor' : 'crowd';
      const zPos = 35 + ((i * 97 + (i % 7) * 31) % Math.max(80, routeLength - 70));
      const side: 1 | -1 = i % 2 === 0 ? 1 : -1;
      // Trottoir : proche de la chaussée, les vendeurs un peu plus large
      const homeX =
        side * (isVendor ? 7.4 + (i % 3) * 0.45 : 6.6 + (i % 5) * 0.35);
      const rig = createArticulatedPerson(500 + i * 7 + (isVendor ? 3 : 0), false);
      const group = rig.group;
      group.position.set(road.getRoadX(zPos) + homeX, road.getRoadY(zPos), zPos);
      group.rotation.y = i % 2 === 0 ? 0 : Math.PI;
      scene.add(group);
      if (isVendor) attachVendorProp(rig, i);

      sidewalkAgents.push({
        mind: createPedMind(100 + sidewalkAgents.length),
        kind,
        zPos,
        homeX,
        group,
        rig,
        dirZ: (i % 3 === 0 ? -1 : 1) as 1 | -1,
        walkSpeed: isVendor ? 0.55 + (i % 3) * 0.15 : 0.85 + (i % 4) * 0.22,
        phase: (i * 1.7) % (Math.PI * 2),
        hit: false,
        ragdoll: new PedestrianRagdoll(rig)
      });
    }

    // --- GORE EFFECTS (blood pools, spray, dismembered limbs) ---
    const goreDebris: GoreDebris[] = [];
    const bloodPools: BloodPool[] = [];
    const bloodPoolGeo = new THREE.CircleGeometry(1, 20);
    const bloodPoolMat = new THREE.MeshBasicMaterial({
      color: 0x6a040f,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const bloodDropGeo = new THREE.SphereGeometry(1, 5, 5);

    const spawnBloodPool = (x: number, y: number, z: number, radius: number) => {
      const mat = bloodPoolMat.clone();
      const mesh = new THREE.Mesh(bloodPoolGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, y + 0.02, z);
      mesh.scale.setScalar(radius);
      scene.add(mesh);
      bloodPools.push({ mesh, age: 0 });
    };

    const spawnBloodSpray = (
      origin: THREE.Vector3,
      dir: THREE.Vector3,
      count: number,
      power: number
    ) => {
      for (let i = 0; i < count; i++) {
        const size = 0.025 + Math.random() * 0.07;
        const mat = new THREE.MeshBasicMaterial({
          color: new THREE.Color().setHSL(0.0, 0.9, 0.12 + Math.random() * 0.18),
          transparent: true,
          opacity: 0.95
        });
        const drop = new THREE.Mesh(bloodDropGeo, mat);
        drop.scale.setScalar(size);
        drop.position.copy(origin);
        drop.position.y += 0.55 + Math.random() * 0.75;
        scene.add(drop);
        const vel = new THREE.Vector3(
          dir.x * (1.5 + Math.random() * power) + (Math.random() - 0.5) * 5.5,
          2.5 + Math.random() * power * 0.85,
          dir.z * (1.5 + Math.random() * power) + (Math.random() - 0.5) * 5.5
        );
        goreDebris.push({
          mesh: drop,
          vel,
          angVel: new THREE.Vector3(),
          life: 1.2 + Math.random() * 1.8,
          maxLife: 3,
          onGround: false,
          isLimb: false
        });
      }
    };

    // Police checkpoints sit on the roadside and stop heavily intoxicated drivers.
    const policeCheckpoints: PoliceCheckpoint[] = [0.31, 0.64].map((ratio) => {
      const zPos = routeLength * ratio;
      const group = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.72, 4.1), matCarPaint(0xf1f1ec));
      body.position.y = 0.68;
      body.castShadow = true;
      group.add(body);
      const hood = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.36, 1.35), matCarPaint(0x1e3a8a));
      hood.position.set(0, 1.02, 1.05);
      group.add(hood);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.2, 2.2), matCarPaint(0x1e3a8a));
      stripe.position.set(0, 0.78, -0.38);
      group.add(stripe);
      // gyrophare bleu discret : deux optiques qui clignotent en alternance
      const lightBar = new THREE.Group();
      const beaconL = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.2), matLamp(0x2563eb, 1.6));
      const beaconR = new THREE.Mesh(beaconL.geometry, beaconL.material);
      beaconL.position.x = -0.22;
      beaconR.position.x = 0.22;
      lightBar.add(beaconL, beaconR);
      lightBar.position.set(0, 1.2, -0.15);
      group.add(lightBar);
      const windowMesh = new THREE.Mesh(
        new THREE.BoxGeometry(1.72, 0.34, 1.42),
        matCarGlass()
      );
      windowMesh.position.set(0, 1.06, -0.8);
      group.add(windowMesh);
      const officer = createArticulatedPerson({ seed: 42, role: 'police', gender: 'm' });
      officer.group.scale.setScalar(0.88);
      officer.group.position.set(2.3, 0, 0.4);
      group.add(officer.group);
      // gilet haute visibilité + bande réfléchissante
      const vest = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.175, 0.4, 14, 1, true), matPlain(0xd7f531, 0.6, 0, { side: THREE.DoubleSide }));
      vest.scale.z = 0.68;
      vest.position.y = 1.19;
      const vestStripe = new THREE.Mesh(new THREE.CylinderGeometry(0.203, 0.192, 0.045, 14, 1, true), matPlain(0xe5e7eb, 0.25, 0.6));
      vestStripe.scale.z = 0.69;
      vestStripe.position.y = 1.12;
      officer.torso.add(vest, vestStripe);
      // cônes orange à bande blanche, alignés sur le bord de la voie
      const coneMat = matPlain(0xe0621c, 0.75);
      const coneGeo = new THREE.ConeGeometry(0.22, 0.58, 8);
      const bandGeo = new THREE.CylinderGeometry(0.068, 0.106, 0.1, 8, 1, true);
      const bandMat = matPlain(0xf4f4f4, 0.5);
      [-6.2, -4.0, -1.8, 1.8, 4.0, 6.2].forEach((zOffset) => {
        const cone = new THREE.Mesh(coneGeo, coneMat);
        cone.position.set(3.8, 0.29, zOffset);
        const band = new THREE.Mesh(bandGeo, bandMat);
        band.position.y = 0.07;
        cone.add(band);
        group.add(cone);
      });
      const side = -1;
      group.position.set(road.getRoadX(zPos) + side * 8.2, road.getRoadY(zPos), zPos);
      group.rotation.y = Math.atan2(road.getRoadSlopeX(zPos), 1);
      scene.add(group);
      return { zPos, group, officer, lastControlAt: -Infinity };
    });

    // --- SIGNALISATION 3D : panneaux en amont (90 m piétons, 110 m contrôles, zones 30/40) + passages cloutés ---
    // Remplace les bandeaux d'alerte du HUD : la route se lit dans le décor.
    const signs: SignSpec[] = [];
    const signBothWays = (z: number, ahead: number, panels: SignSpec['panels']) =>
      signs.push({ z: z - ahead, dir: 1, panels }, { z: z + ahead, dir: -1, panels });
    pedestrianCrossings.forEach((c) => signBothWays(c.zPos, 90, ['pedestrian']));
    // passages peints près des arrêts par malagasyWorld (arrêt + 11,5 m)
    stopVisuals.forEach((sv) => signBothWays(sv.zPos + 11.5, 90, ['pedestrian']));
    policeCheckpoints.forEach((cp, i) => signBothWays(cp.zPos, 110, ['danger', i % 2 ? 'halte' : 'police']));
    stopVisuals.forEach((sv) => {
      const campus = /ankatso|univ|campus/i.test(sv.name);
      const market = /analakely|behoririka|andravoahangy|march|tsena|pochard/i.test(sv.name);
      if (campus || market) signBothWays(sv.zPos, 220, campus ? ['limit30', 'children'] : ['limit40', 'pedestrian']);
    });
    const signage = buildRoadSignage(road, {
      signs: signs.filter((s) => s.z > 5 && s.z < routeLength - 5 && (s.z < tunnelStart - 10 || s.z > tunnelEnd + 10)),
      crosswalks: pedestrianCrossings.map((c) => c.zPos),
      holes: potholes,
      isGolden
    });
    scene.add(signage);
    weather.registerMaterials(signage);

    // Foules d'arrêt regroupées par arrêt : masquées en bloc au-delà de 190 m (draw calls)
    const stopCrowds = stopVisuals.map((sv) => {
      const g = new THREE.Group();
      scene.add(g);
      sv.waitingRigs.forEach((r) => g.add(r.group));
      sv.alightingRigs.forEach((r) => g.add(r.group));
      return g;
    });

    // Maison du chauffeur (src/engine/home.ts) : premier terrain plat loin des arrêts et des commerces,
    // trottoir de droite ; le bâti de la ville posé sur la parcelle est retiré avant d'y bâtir.
    const terrainAt = makeTerrainSampler(line, road, routeFrame?.sectors);
    const homeAvoid: [number, number][] = [];
    if (tunnelEnd > tunnelStart) homeAvoid.push([tunnelStart, tunnelEnd]);
    if (routeFrame && line.hasLakeAnosy && routeFrame.sectors.lakeSide === HOME.side) {
      homeAvoid.push([routeFrame.sectors.lakeStart, routeFrame.sectors.lakeEnd]);
    }
    const home = buildHome(
      road,
      chooseHomeZ({
        routeLength,
        stops: stopVisuals.map((s) => s.zPos),
        services: [...shops, ...pumps, ...garages].map((s) => s.z),
        avoid: homeAvoid,
        // le terrain est une grille de rangées tous les 6 m : hauteur au-dessus de la chaussée de la rangée
        groundH: (z, off) => terrainAt(z, off).y - road.getRoadY(-120 + Math.round((z + 120) / 6) * 6),
        roadY: road.getRoadY
      })
    );
    carvePlot(scene, home.frame);
    scene.add(home.group);

    // Monde ouvert (phase 3) : une ruelle en T sur la ligne, devant la maison (src/engine/streets.ts).
    // shortcut: une seule ruelle, sur les seules lignes de Tana (colonnes 14/34/70 de leur terrain), en ajouter ici une fois ce carrefour validé en jeu.
    const sideStreets: SideStreet[] = [];
    if (routeFrame) {
      const S = routeFrame.sectors;
      const blocked: JunctionQuery['blocked'] = [];
      if (tunnelEnd > tunnelStart) blocked.push({ from: tunnelStart, to: tunnelEnd, side: 0 });
      if (line.id === 'ligne-119') blocked.push({ from: 0, to: S.avenueEnd, side: 0 });
      if (line.hasLakeAnosy) blocked.push({ from: S.lakeStart, to: S.lakeEnd, side: S.lakeSide > 0 ? 1 : -1 });
      if (line.id === 'ligne-194') blocked.push({ from: S.stadiumZ - 65, to: S.stadiumZ + 65, side: 1 });
      // 67 Ha : la terre y couvre la bordure du trottoir à +0,285, elle percerait la rampe de la ruelle
      (S.quartiers ?? []).forEach(([z, q], i, all) => {
        if (q === '67ha') blocked.push({ from: z, to: all[i + 1]?.[0] ?? routeLength, side: 0 });
      });
      // sol visible : dans les creux du relief, la plaine de la ville ; la ruelle reste 0,45 m au-dessus
      // (plus bas, la plaine recouvrait le pavé et le taxi-be jusqu'à mi-hauteur)
      const visibleGround = (z: number, off: number) => Math.max(terrainAt(z, off).y, CITY_GROUND_Y + 0.45);
      const j = chooseJunction({
        road,
        routeLength,
        busy: [
          ...stopVisuals.map((s) => ({ z: s.zPos, r: 55 })),
          ...[...shops, ...pumps, ...garages].map((s) => ({ z: s.z, r: 32 })),
          ...policeCheckpoints.map((c) => ({ z: c.zPos, r: 90 })),
          { z: home.frame.z, r: 48 }
        ],
        blocked,
        ground: visibleGround,
        from: home.frame.z + 60
      });
      if (j) sideStreets.push(makeSideStreet(1, 'la ruelle', road, j.zJ, j.side, (s) => visibleGround(j.zJ, j.side * s)));
    }
    const net: StreetNet = { road, length: routeLength, streets: sideStreets };
    const sideDecor = sideStreets.map((st) => buildSideStreet(scene, road, st, line.roadHex));
    const walkZones = [home.zone, ...sideDecor.map((d) => d.zone)];
    /** sol sous un piéton : la dalle plate de la parcelle, la ruelle, sinon la chaussée */
    const groundY = (x: number, z: number) => {
      if (inZone({ x, z }, home.zone)) return home.frame.y;
      const d = sideDecor.find((sd) => inZone({ x, z }, sd.zone));
      return d ? d.groundAt(x, z) : road.getRoadY(z);
    };
    /** rue où roule la physique (0 = la ligne) et biais de caméra qui absorbe le saut d'axe au carrefour */
    let curStreet = 0;
    let camYawBias = 0;

    // Itinéraire (N) et mini-carte
    const navTargets: { name: string; points: { street: number; s: number }[] }[] = [
      { name: 'Maison', points: [{ street: 0, s: home.frame.z }] },
      { name: 'Pompe à gasoil', points: pumps.map((p) => ({ street: 0, s: p.z })) },
      { name: 'Épicerie', points: shops.map((p) => ({ street: 0, s: p.z })) },
      { name: 'Garage', points: garages.map((p) => ({ street: 0, s: p.z })) },
      ...sideStreets.map((st) => ({ name: `Placette de ${st.name}`, points: [{ street: st.id, s: STREET.placetteS - 10 }] }))
    ].filter((t) => t.points.length > 0);
    let navIndex = -1;
    let nav: (NavInfo & { target: string; dest: { x: number; z: number } }) | null = null;
    let navTimer = 0;
    /** secondes d'affichage restantes de « Tu es arrivé » avant d'effacer l'itinéraire */
    let navDoneT = 0;
    /** consigne du GPS, en tutoiement comme le receveur */
    const navText = (n: NavInfo) => {
      const m = n.dist < 950 ? `${Math.max(10, Math.round(n.dist / 10) * 10)} m` : `${(n.dist / 1000).toFixed(1).replace('.', ',')} km`;
      if (n.kind === 'arrive') return n.dist < 15 ? 'Tu es arrivé' : `Arrivée dans ${m}`;
      if (n.kind === 'uturn') return `Demi-tour ${n.street ? 'sur la placette' : 'au terminus'} dans ${m}`;
      const where = n.street ? `dans ${sideStreets[n.street - 1].name}` : 'sur la ligne';
      return `${n.kind === 'left' ? 'À gauche' : 'À droite'} dans ${m}, ${where}`;
    };
    const minimap: MinimapData = {
      line: Array.from({ length: Math.ceil(routeLength / 8) + 1 }, (_, i) => ({ x: road.getRoadX(i * 8), z: i * 8 })),
      step: 8,
      streets: sideStreets.map((st) => ({
        from: streetToWorld(st, STREET.rampFrom, 0),
        to: streetToWorld(st, STREET.placetteS, 0),
        half: STREET.half,
        r: STREET.placetteR
      })),
      pois: [
        ...stopVisuals.map((s) => ({ x: road.getRoadX(s.zPos), z: s.zPos, kind: 'stop' as const })),
        { x: home.frame.x, z: home.frame.z, kind: 'home' as const },
        ...pumps.map((p) => ({ x: p.x, z: p.z, kind: 'pump' as const })),
        ...garages.map((p) => ({ x: p.x, z: p.z, kind: 'garage' as const })),
        ...shops.map((p) => ({ x: p.x, z: p.z, kind: 'shop' as const }))
      ],
      lineColor: line.bannerHex
    };

    // Éclairage selon l'heure de l'horloge : ciel, soleil ou lune, vitrines, lampadaires et phares
    applyDaylight();
    worldUpdate(40);
    cityUpdate?.(40);

    // --- 7. KEYBOARD INPUT LISTENERS ---
    const keys: Record<string, boolean> = {};
    const handleKeyDown = (e: KeyboardEvent) => {
      // saisie de texte (Client ID Spotify) : les lettres ne pilotent pas le jeu
      if (e.target instanceof HTMLInputElement && e.target.type === 'text') return;
      keys[e.code] = true;
      // 1 bière, 2 toka, 3 cigarette, 4 mofo, 5 eau, 6 bidon de gasoil
      const digit = /^(Digit|Numpad)([1-6])$/.exec(e.code);
      if (digit) {
        e.preventDefault();
        pendingCockpitActionRef.current = DIGIT_ACTIONS[Number(digit[2]) - 1];
      }
      if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat) {
        e.preventDefault();
        pendingToggleFoot = true;
      }
      if (e.code === 'KeyH' && !onFoot) {
        soundEngine.playKlaxon();
        honkScatterRef.current = 1.4;
      }
      if (e.code === 'KeyL' && !e.repeat) {
        pendingToggleHeadlights = true;
      }
      if (e.code === 'KeyK' && !e.repeat) {
        pendingToggleWipers = true;
      }
      if (e.code === 'KeyM' && !e.repeat) {
        pendingCycleWeather = true;
      }
      // N : destination suivante de l'itinéraire (maison, pompe, épicerie, garage, placette), puis aucune
      if (e.code === 'KeyN' && !e.repeat && navTargets.length) {
        navIndex = navIndex + 1 >= navTargets.length ? -1 : navIndex + 1;
        nav = null;
        navTimer = 0;
        navDoneT = 0;
        cockpitMessage = navIndex < 0 ? 'Itinéraire effacé.' : `Itinéraire : ${navTargets[navIndex].name}. N : destination suivante.`;
      }
      // Espace = frein à main (comme dans My Summer Car).
      if (e.code === 'Space') e.preventDefault();
      // E devant le capot : ouvrir / refermer la vue moteur ; Tab : pièce suivante ; Espace maintenu : dévisser ou visser
      // E à la porte de la maison : l'ouvrir ou la fermer (avant le capot, si le taxi-be est garé devant)
      if (onFoot && !dead && !engineMode.view && e.code === 'KeyE' && !e.repeat && home.nearDoor(walker.x, walker.z)) {
        e.preventDefault();
        pendingDoor = true;
      } else if (onFoot && !dead && e.code === 'KeyE' && !e.repeat && (engineMode.view || engineMode.reach(walker.x, walker.z))) {
        e.preventDefault();
        engineMode.toggle();
      }
      if (engineMode.view) {
        if (e.code === 'Escape') engineMode.close();
        if (e.code === 'Tab') {
          e.preventDefault();
          engineMode.cycle(e.shiftKey ? -1 : 1);
        }
        if (e.code === 'Space') engineMode.setSpace(true);
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      keys[e.code] = false;
      if (e.code === 'Space') {
        e.preventDefault();
        engineMode.setSpace(false);
      }
    };
    const handleWindowBlur = () => {
      for (const k in keys) keys[k] = false;
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);

    // --- 8. SIMULATION, TERMINUS U-TURN & PHYSICS STATE ---
    const phys = createInitialPhysicsState(40, -2.6);
    // Réglages de boîte/pont du véhicule (pour le compte-tours et le HUD)
    const drivetrainSpec = getDrivetrainSpec(
      vehicle,
      taxibe.wheelRadius,
      baseMassForVehicle(vehicle)
    );
    const exhaustWorldPos = new THREE.Vector3();

    let lapCount = 1;
    let passengersOnBoard = 6;
    // ?cash=N dans l'adresse : recette de départ (essais automatiques)
    let ariaryEarned = Number(new URLSearchParams(window.location.search).get('cash')) || 3600;
    let boardingTimer = 0;
    let activeStopIdForCycle = '';
    let stopAlightCount = 0;
    let stopBoardCount = 0;
    let doorSlideOffset = 0;
    let receveurMessage = `Ligne ${line.number} prête ! Moteur froid : maintiens X et C, puis I pour démarrer le taxi-be — Mandrosoa tompoko ô !`;
    let receveurMood: 'call' | 'board' | 'go' | 'warn' = 'call';
    let lastWhistleStopId = '';
    // Besoins et inventaire (src/engine/survival.ts) ; soif, stress et ivresse restent aussi
    // des variables locales, lues par la police, l'ivresse au volant et la caméra.
    const needs = startingNeeds();
    const inventory = startingInventory();
    let { thirst, stress, intoxication } = needs;
    let dead: DeathCause | null = null;
    // Chauffeur à pied (src/engine/onFoot.ts)
    let onFoot = false;
    let pendingToggleFoot = false;
    const walker: Walker = { x: 0, z: 0, yaw: 0, pitch: 0, bob: 0 };
    let walkerMoving = false;
    let footPrompt = '';
    let nearShop = false;
    let nearGarage = false;
    let doorDist = Infinity;
    let pumpingMsgAt = -Infinity;
    // Corps en vue subjective, pipi (U maintenu) et doigt d'honneur (G maintenu)
    const fpBody = createFirstPersonBody(scene);
    let gesture: Gesture = 'none';
    let fingerReadyAt = 0;
    const _door = new THREE.Vector3();
    const _focus = new THREE.Vector3();
    let cockpitMessage = 'Conduite manuelle : X embrayage · E/R vitesses · I démarreur · C starter · Espace frein à main.';
    let worldEventMessage = '';
    let worldEventType: TelemetryState['worldEventType'] = null;
    let worldEventTimer = 0;
    let lastAccidentAt = -Infinity;
    let activePoliceCheckpoint: PoliceCheckpoint | null = null;
    let policeHoldTimer = 0;
    let actionDuration = 0;
    let activeCockpitItem: CockpitAction | null = null;
    let headDrinkTilt = 0;
    let totalOdometerKm = 142850.0;
    let headlightMode: 0 | 1 | 2 = 0; // 0 = off, 1 = croisement, 2 = pleins phares
    let wiperMode: 0 | 1 | 2 = 0; // 0 = arrêt, 1 = lent, 2 = rapide
    let wiperPhase = 0;
    let pendingToggleHeadlights = false;
    let pendingToggleWipers = false;
    let pendingCycleWeather = false;
    let prevGearState: GearLabel = phys.gear;
    let prevChokeState = false;
    let prevHandbrakeState = false;
    let rightHandTask: 'wheel' | 'gear' | 'ignition' | 'choke' | 'handbrake' | 'wipers' = 'wheel';
    let rightHandTaskTimer = 0;
    let rightHandBlend = 0;
    let leftHandTask: 'wheel' | 'headlights' = 'wheel';
    let leftHandTaskTimer = 0;
    let leftHandBlend = 0;
    const lhAnchorPos = new THREE.Vector3();
    const lhAnchorQuat = new THREE.Quaternion();
    const lhTargetPos = new THREE.Vector3();
    const lhTargetQuat = new THREE.Quaternion();
    const rhAnchorPos = new THREE.Vector3();
    const rhAnchorQuat = new THREE.Quaternion();
    const rhTargetPos = new THREE.Vector3();
    const rhTargetQuat = new THREE.Quaternion();
    const rhCockpitWorldInv = new THREE.Matrix4();
    const rhWorldMat = new THREE.Matrix4();
    const rhTempScale = new THREE.Vector3();
    const rhTwistQuat = new THREE.Quaternion();
    const rhAxisZ = new THREE.Vector3(0, 0, 1);
    const _handOffTmp = new THREE.Vector3();
    const _camTargetPos = new THREE.Vector3();
    const _camLookTarget = new THREE.Vector3();
    const _eyeLocal = new THREE.Vector3();
    const _dronePos = new THREE.Vector3();
    const makeHandGripQuat = (wristDir: THREE.Vector3, backDir: THREE.Vector3) => {
      const y = wristDir.clone().normalize();
      const x = new THREE.Vector3().crossVectors(y, backDir).normalize();
      const z = new THREE.Vector3().crossVectors(x, y).normalize();
      return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    };
    const lhStalkQuat = makeHandGripQuat(
      new THREE.Vector3(0.24, -0.45, -0.86),
      new THREE.Vector3(0.62, 0.28, -0.73)
    );
    const rhGearQuat = makeHandGripQuat(
      new THREE.Vector3(-0.34, 0.25, -0.90),
      new THREE.Vector3(0.08, 0.78, -0.62)
    );
    const rhDashControlQuat = makeHandGripQuat(
      new THREE.Vector3(-0.24, -0.45, -0.86),
      new THREE.Vector3(-0.62, 0.28, -0.73)
    );
    const busDoorWorld = new THREE.Vector3();

    // Entretien du moteur (src/engine/maintenance.ts) et vue moteur à pied (src/engine/engineMode.ts)
    const maint = newMaintenance();
    const engineMode = createEngineMode(taxibe, camera, {
      maint,
      engineOn: () => phys.drivetrain.engineState === 'running',
      coolant: () => phys.drivetrain.coolantTemp,
      battery: () => phys.drivetrain.battery,
      say: (msg) => {
        cockpitMessage = msg;
      },
      applied: (res) => {
        if (res.batteryCharge !== undefined) phys.drivetrain.battery = res.batteryCharge;
        if (res.clutchWear !== undefined) phys.drivetrain.clutchWear = res.clutchWear;
      },
      cutEngine: () => {
        phys.drivetrain.engineState = 'off';
      }
    });
    let prevEngineState = phys.drivetrain.engineState as string;
    // boîte du taxi-be pour le chauffeur à pied : longueur réelle du modèle (nez compris) moins 30 cm de marge
    const busBoxHalfLen = (taxibe.footprint.halfFront + taxibe.footprint.halfBack) * 0.5 - 0.3;
    const busBoxOff = (taxibe.footprint.halfFront - taxibe.footprint.halfBack) * 0.5;

    // Fatigue (src/engine/survival.ts) : paupières, flou, micro-sommeils ; le lit de la maison efface tout
    const drowsy = newDrowsy();
    let bedHold = 0;
    let pendingDoor = false;
    let nearBed = false;
    let lastBlur = 0;
    // paupières : deux bandeaux noirs qui se referment sur la vue
    const lids = (['top', 'bottom'] as const).map((edge) => {
      const lid = document.createElement('div');
      lid.style.cssText = `position:absolute;left:0;right:0;${edge}:0;height:0;background:#000;pointer-events:none;z-index:5`;
      container.appendChild(lid);
      return lid;
    });

    // Reprise de la sauvegarde : réveil dans la maison, le taxi-be là où on l'a garé
    if (resumeSave) {
      ariaryEarned = resumeSave.money;
      Object.assign(needs, resumeSave.needs);
      ({ thirst, stress, intoxication } = needs);
      Object.assign(inventory, resumeSave.inventory);
      Object.assign(maint.parts, resumeSave.maint.parts);
      Object.assign(maint.stock, resumeSave.maint.stock);
      const b = resumeSave.bus;
      phys.z = b.z;
      phys.laneOffset = b.laneOffset;
      phys.routeDir = b.routeDir;
      // garé dans une ruelle : on y reprend, la caisse dans l'axe où on l'a laissée
      if (b.street && b.street <= sideStreets.length) curStreet = b.street;
      if (b.yaw !== undefined) phys.headingRel = wrapAngle(b.yaw - roadYawOf(net, 0, phys.z, phys.routeDir));
      phys.fuelPercent = b.fuel;
      phys.suspensionHealth = b.suspension;
      phys.drivetrain.battery = b.battery;
      phys.drivetrain.engineHealth = b.engineHealth;
      phys.drivetrain.clutchWear = b.clutchWear;
      totalOdometerKm = b.odometerKm;
      passengersOnBoard = 0;
      onFoot = true;
      const w = home.wakeSpot();
      walker.x = w.x;
      walker.z = w.z;
      walker.yaw = w.yaw;
      drowsy.lids = 1;
      drowsy.closedLeft = 1;
      receveurMessage = `Ligne ${line.number} : le taxi-be attend dehors, vide. ${clock.hour >= 18 || clock.hour < 5 ? 'Bonne soirée' : 'Bonne journée'} !`;
      cockpitMessage = `${formatClock(clock)} — réveil à la maison. E : ouvrir la porte, Entrée près de la portière : prendre le volant.`;
    }
    /** progression sur la ligne (arrêts, compteur) : gelée au carrefour tant qu'on roule dans une ruelle, où le cap,
     *  perpendiculaire à la ligne, ferait basculer le sens d'une image à l'autre */
    let lineZ = curStreet ? sideStreets[curStreet - 1].zJ : phys.z;
    let lineDir = phys.routeDir;

    // --- POSTE DE CONDUITE INTERACTIF (clic souris en vue première personne) ---
    const cockpitControls = taxibe.cockpitControls;
    const cockpitRaycaster = new THREE.Raycaster();
    const cockpitPointer = new THREE.Vector2();
    let mouseStarter = false;
    let mouseChoke = false;
    let mouseHandbrake = false;
    let mouseShiftUp = false;
    let mouseShiftDown = false;
    let hoveredCockpitControl: string | null = null;
    let cockpitHint = COCKPIT_IDLE_HINT;

    /** Organe de l’habitacle sous le pointeur (null hors vue chauffeur). */
    const pickCockpitControl = (event: MouseEvent): string | null => {
      if (cameraModeRef.current !== 'cockpit') return null;
      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      cockpitPointer.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1
      );
      cockpitRaycaster.setFromCamera(cockpitPointer, camera);
      const hits = cockpitRaycaster.intersectObjects(cockpitControls, true);
      for (const hit of hits) {
        let node: THREE.Object3D | null = hit.object;
        while (node) {
          const control = node.userData?.cockpitControl as string | undefined;
          if (control) return control;
          node = node.parent;
        }
      }
      return null;
    };

    // Caméra 3e personne orbitale : glisser pour tourner autour du taxi-be, recentrage après 1,6 s sans geste.
    let orbitYaw = 0;
    let orbitIdle = 0;
    let orbitDragX: number | null = null;

    // Regard à pied : souris capturée (clic sur la vue) ou glisser (tactile, ou capture refusée).
    let lookDrag: { x: number; y: number } | null = null;
    const look = (dx: number, dy: number, k: number) => {
      walker.yaw -= dx * k;
      walker.pitch = THREE.MathUtils.clamp(walker.pitch - dy * k, -1.35, 1.35);
    };

    const handleCockpitPointerMove = (event: PointerEvent) => {
      if (engineMode.view) {
        engineMode.pointerMove(event, renderer.domElement.getBoundingClientRect());
        return;
      }
      if (onFoot) {
        if (document.pointerLockElement === renderer.domElement) look(event.movementX, event.movementY, WALK.lookSensitivity);
        else if (lookDrag) {
          look(event.clientX - lookDrag.x, event.clientY - lookDrag.y, 0.005);
          lookDrag = { x: event.clientX, y: event.clientY };
        }
        return;
      }
      if (orbitDragX !== null) {
        const o = orbitYaw - (event.clientX - orbitDragX) * 0.008;
        orbitYaw = Math.atan2(Math.sin(o), Math.cos(o));
        orbitDragX = event.clientX;
        orbitIdle = 0;
        return;
      }
      const control = pickCockpitControl(event);
      if (control === hoveredCockpitControl) return;
      hoveredCockpitControl = control;
      cockpitHint = control ? COCKPIT_CONTROL_HINTS[control] : COCKPIT_IDLE_HINT;
      renderer.domElement.style.cursor = control ? 'pointer' : 'grab';
    };

    const handleCockpitPointerDown = (event: PointerEvent) => {
      if (engineMode.view) {
        event.preventDefault();
        engineMode.pointerDown(event, renderer.domElement.getBoundingClientRect());
        return;
      }
      if (onFoot) {
        lookDrag = { x: event.clientX, y: event.clientY };
        if (event.pointerType === 'mouse' && document.pointerLockElement !== renderer.domElement) {
          // shortcut: capture refusée (iframe, navigateur) → on garde le glisser, rien à faire de plus
          Promise.resolve(renderer.domElement.requestPointerLock?.()).catch(() => undefined);
        }
        return;
      }
      if (cameraModeRef.current === 'chase' && event.button === 0) {
        orbitDragX = event.clientX;
        return;
      }
      const control = pickCockpitControl(event);
      if (!control) return;
      event.preventDefault();
      renderer.domElement.style.cursor = 'pointer';
      if (control === 'ignition') {
        mouseStarter = true;
        cockpitMessage = 'Clé tournée : le démarreur entraîne le moteur…';
      } else if (control === 'choke') {
        mouseChoke = !mouseChoke;
        cockpitMessage = mouseChoke
          ? 'Starter tiré : à repousser dès que le moteur tourne.'
          : 'Starter repoussé.';
      } else if (control === 'gear') {
        if (event.button === 2) mouseShiftDown = true;
        else mouseShiftUp = true;
      } else if (control === 'handbrake') {
        mouseHandbrake = !mouseHandbrake;
        cockpitMessage = mouseHandbrake ? 'Frein à main serré.' : 'Frein à main relâché.';
      } else if (control === 'headlights') {
        pendingToggleHeadlights = true;
      } else if (control === 'wipers') {
        pendingToggleWipers = true;
      }
    };

    const handleCockpitPointerUp = () => {
      engineMode.pointerUp();
      mouseStarter = false;
      orbitDragX = null;
      lookDrag = null;
    };

    const handleCockpitContextMenu = (event: MouseEvent) => {
      if (engineMode.view) event.preventDefault();
      if (cameraModeRef.current === 'cockpit' && pickCockpitControl(event) === 'gear') {
        event.preventDefault();
      }
    };

    renderer.domElement.addEventListener('pointermove', handleCockpitPointerMove);
    renderer.domElement.addEventListener('pointerdown', handleCockpitPointerDown);
    renderer.domElement.addEventListener('contextmenu', handleCockpitContextMenu);
    const handleEngineWheel = (event: WheelEvent) => {
      if (!engineMode.view) return;
      event.preventDefault();
      engineMode.wheel(event.deltaY);
    };
    renderer.domElement.addEventListener('wheel', handleEngineWheel, { passive: false });
    window.addEventListener('pointerup', handleCockpitPointerUp);
    window.addEventListener('pointercancel', handleCockpitPointerUp);

    // Smooth Terminus U-turn state (prevents cross-map teleportation)
    let uTurnActive = false;
    let uTurnProgress = 0;
    let uTurnStartDir: 1 | -1 = 1;
    let uTurnAnchorZ = 0;
    let uTurnStartLane = -2.6;
    let uTurnTargetLane = 2.6;

    /** Applique le choc piéton/vendeur : projection biomécanique, sang, amendes. Frôlement léger ignoré. */
    const MIN_IMPACT_SPEED = 2.8;
    const activeRagdolls: PedestrianRagdoll[] = [];
    // lieu du dernier choc : les passants à moins de 15 m s'arrêtent et regardent
    const accidentPoint = { x: 0, z: 0 };
    let accidentAt = -Infinity;
    const impactOrigin = new THREE.Vector3();
    const impactDir = new THREE.Vector3();

    /** Un à-coup par pavé franchi (~7 pavés/m), lissé entre deux pavés : [-1, 1]. */
    const cobbleNoise = (d: number, seed: number) => {
      const i = Math.floor(d);
      const f = d - i;
      const h = (k: number) => {
        const s = Math.sin(k * 12.9898 + seed * 78.233) * 43758.5453;
        return (s - Math.floor(s)) * 2 - 1;
      };
      return h(i) + (h(i + 1) - h(i)) * f * f * (3 - 2 * f);
    };

    /** Piéton à moins de 6 m devant le pare-chocs, dans le cône frontal, taxibe à plus de 3 m/s. */
    const busThreatens = (obb: Obb2D, vForward: number, px: number, pz: number) => {
      if (Math.abs(vForward) <= 3) return false;
      const dx = px - obb.cx;
      const dz = pz - obb.cz;
      const ahead = (dx * obb.fwdX + dz * obb.fwdZ) * Math.sign(vForward) - obb.halfLen;
      const across = Math.abs(dx * obb.rightX + dz * obb.rightZ);
      return ahead > 0 && ahead < 6 && across < obb.halfWidth + 0.4 + ahead * 0.25;
    };

    const applyPedestrianImpact = (
      nowMs: number,
      ragdoll: PedestrianRagdoll,
      obb: Obb2D,
      worldX: number,
      worldZ: number,
      groundY: number,
      label: string
    ): boolean => {
      const impactSpeed = Math.abs(phys.vForward);
      if (impactSpeed < MIN_IMPACT_SPEED) return false;

      // Δx d'impact : décalage latéral du piéton par rapport au centre du pare-chocs
      const offset = THREE.MathUtils.clamp(
        ((worldX - obb.cx) * obb.rightX + (worldZ - obb.cz) * obb.rightZ) / obb.halfWidth,
        -1,
        1
      );
      ragdoll.launch({
        busVx: obb.fwdX * phys.vForward,
        busVz: obb.fwdZ * phys.vForward,
        rightX: obb.rightX,
        rightZ: obb.rightZ,
        offset
      });
      activeRagdolls.push(ragdoll);
      accidentAt = nowMs;
      accidentPoint.x = worldX;
      accidentPoint.z = worldZ;

      const s = Math.sign(phys.vForward);
      impactDir.set(obb.fwdX * s, 0.22, obb.fwdZ * s);
      impactOrigin.set(worldX, groundY, worldZ);
      spawnBloodSpray(impactOrigin, impactDir, Math.min(28, 10 + Math.round(impactSpeed * 1.4)), impactSpeed);
      spawnBloodPool(worldX, groundY, worldZ, 0.7 + impactSpeed * 0.06);

      // Taxibe : perte de quantité de mouvement (~70 kg projetés à ~1,2 v), secousse, choc sourd ∝ v
      phys.vForward -= (s * impactSpeed * 70 * 1.2) / (2350 + passengersOnBoard * 72);
      camShakeAmp = Math.max(camShakeAmp, 0.35 + impactSpeed * 0.05);
      // vitesse 0 passée exprès : variante grave et sourde du choc de lavaka
      soundEngine.playLavakaImpact(impactSpeed * 0.12, false, 0, 0);
      phys.suspensionHealth = Math.max(
        0,
        phys.suspensionHealth - Math.min(7, 1.5 + impactSpeed * 0.3)
      );
      stress = Math.min(100, stress + 22);
      if (nowMs - lastAccidentAt > 1200) {
        lastAccidentAt = nowMs;
        const fine = Math.min(
          12000,
          Math.round((label === 'VENDEUR' ? 3200 : 1800) + impactSpeed * 260)
        );
        ariaryEarned = Math.max(0, ariaryEarned - fine);
        worldEventMessage = `${label} PERCUTÉ · ${Math.round(impactSpeed * 3.6)} km/h · −${fine.toLocaleString('fr-FR')} Ar`;
        worldEventType = 'pedestrian';
        worldEventTimer = 3.5;
      } else {
        worldEventMessage = `${label} PERCUTÉ !`;
        worldEventType = 'pedestrian';
        worldEventTimer = 3;
      }
      receveurMessage =
        label === 'VENDEUR'
          ? 'MAIZINA! Nandray vendeur ianao! Loza izany!'
          : 'MAIZINA! Loza ve! Nandray olona ianao!';
      receveurMood = 'warn';
      return true;
    };

    const ragdollWorld = {
      // chaussée (+0,04), bordure (+0,17) puis trottoir pavé (+0,26), comme malagasyWorld / roadOverhaul
      groundY: (x: number, z: number) => {
        const lat = Math.abs(x - road.getRoadX(z)) / Math.hypot(road.getRoadSlopeX(z), 1);
        return road.getRoadY(z) + (lat > 7.2 ? 0.26 : lat > 6.15 ? 0.17 : 0.04);
      },
      roadX: (z: number) => road.getRoadX(z)
    };

    // --- Pollution dynamique : fumées, poussière, éclaboussures, sachets, brume ---
    const pollution = new UrbanPollution(scene, ragdollWorld, overhaul.zones, overhaul.smokeSources);
    const hazeAt = hazeProfile(routeFrame?.sectors, road, routeLength);
    const sample = newVehicleSample();
    const exhaustOut = new THREE.Vector3();
    // lavaka secs (hors 67 Ha, toujours en eau) : ils soulèvent la latérite
    const dryHoles = potholes
      .filter((p) => quartierAt(routeFrame?.sectors, p.zPos) !== '67ha')
      .map((p) => ({ z: p.zPos, off: p.xPos, radius: p.radius }));
    const overDryHole = (z: number, off: number) => {
      for (let i = firstFrom(dryHoles, z - 1.5); i < dryHoles.length && dryHoles[i].z < z + 1.5; i++) {
        if (Math.abs(dryHoles[i].off - off) < dryHoles[i].radius + 0.9) return true;
      }
      return false;
    };
    // encrassement des échappements par type (0 = pas de moteur)
    const SOOT: Record<TrafficVehicleType, number> = {
      mercedes307: 1, pickup: 0.9, sprinter: 0.8, bongo: 0.7, '2cv': 0.55, '4l': 0.45, scooter: 0.3, sarety: 0
    };
    let exhaustGear = phys.gear;
    let shiftPuff = 0;
    const gradeAt = (z: number, dir: number) => (dir * (road.getRoadY(z + 4) - road.getRoadY(z - 4))) / 8;

    const releaseRagdoll = (ragdoll: PedestrianRagdoll) => {
      ragdoll.release();
      const idx = activeRagdolls.indexOf(ragdoll);
      if (idx >= 0) activeRagdolls.splice(idx, 1);
    };

    const resetStopsForDirection = (newDir: 1 | -1) => {
      stopVisuals.forEach((sv) => {
        sv.boardedThisLap = false;
        sv.alightedThisLap = false;
        const stopRoadX = road.getRoadX(sv.zPos);
        // Place waiting passengers on the right-hand sidewalk for the active direction
        const sidewalkX = stopRoadX - newDir * 6.6;
        sv.waitingRigs.forEach((rig, rIdx) => {
          rig.group.visible = true;
          const homeX = sidewalkX - newDir * (rIdx % 2) * 0.55;
          const homeZ = sv.zPos - newDir * (1.6 - rIdx * 0.85);
          sv.waitingHomePos[rIdx].set(homeX, sv.waitingHomePos[rIdx].y, homeZ);
          rig.group.position.copy(sv.waitingHomePos[rIdx]);
          // face à la chaussée (trottoir de droite selon le sens)
          rig.group.rotation.y = Math.atan2(road.getRoadSlopeX(sv.zPos), 1) + newDir * Math.PI * 0.5;
          resetPersonPose(rig);
        });
        sv.alightingRigs.forEach((rig) => {
          rig.group.visible = false;
          resetPersonPose(rig);
        });
      });
    };

    let lastTime = performance.now();
    /** temps d'image moyen (ms), temps de jeu écoulé et durée sous 40 i/s : repli de l'occlusion ambiante */
    let frameMsAvg = 1000 / 60;
    let aoWarmMs = 0;
    let aoSlowMs = 0;
    let hudAccumulator = 0;
    let animFrameId = 0;
    // Amplitude de secousse caméra (lavakas, trottoirs, collisions), amortie chaque frame.
    let camShakeAmp = 0;
    /** trépidation des pavés, 0 → 1 selon la vitesse */
    let cobbleRumble = 0;

    // --- Pédales analogiques « My Summer Car » : progressives au clavier -----
    let throttlePedal = 0;
    let brakePedal = 0;
    let clutchPedal = 1; // on démarre débrayé, comme dans une voiture froide
    let chokePull = 0;
    let prevEngineHealth = phys.drivetrain.engineHealth; // une partie reprise avec un moteur mort ne le « détruit » pas une 2e fois
    let lastStallSoundAt = -Infinity;
    let lastGrindSoundAt = -Infinity;
    let lastChokeHintAt = -Infinity;
    /** Coupure du limiteur de régime sur le dernier pas (pour le HUD) */
    let limiterActive = false;

    /**
     * Retour mécanique du dernier pas : sons (calage, pignons, moteur détruit)
     * et rappels du receveur quand le chauffeur fait une erreur de conduite.
     */
    const handleDriveFeedback = (now: number, res: StepResult) => {
      const ev = res.drive;
      limiterActive = ev.limiterCut;
      if (ev.stalled && now - lastStallSoundAt > 420) {
        lastStallSoundAt = now;
        soundEngine.playStall();
      }
      if (ev.grind && now - lastGrindSoundAt > 340) {
        lastGrindSoundAt = now;
        soundEngine.playGearGrind();
      }
      if (ev.needsChoke && now - lastChokeHintAt > 6000) {
        lastChokeHintAt = now;
        cockpitMessage = 'Moteur froid : maintiens X et C, puis I pour démarrer.';
      }
      if (prevEngineHealth > 0.5 && phys.drivetrain.engineHealth <= 0.5) {
        soundEngine.playEngineBlow();
        worldEventMessage =
          'MOTEUR DÉTRUIT — surrégime ou surchauffe de trop. Retour au garage nécessaire.';
        worldEventType = 'accident';
        worldEventTimer = 8;
      }
      prevEngineHealth = phys.drivetrain.engineHealth;
    };

    // --- 9. MAIN GAME LOOP ---
    /** touches envoyées par window.game.press, relâchées après un pas */
    const pressed: string[] = [];
    const frame = (now: number, draw = true) => {
      const frameMs = Math.min(now - lastTime, 250);
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      if (!isPausedRef.current) {
        if (honkScatterRef.current > 0) {
          honkScatterRef.current = Math.max(0, honkScatterRef.current - dt);
        }

        const tcRaw = touchControlsRef.current;
        // dehors ou mort : personne au volant, le frein à main reste serré
        const driving = !onFoot && !dead;
        // micro-sommeil : yeux fermés, plus personne ne tient le volant ni les pédales (le taxi-be roule seul)
        const awake = driving && drowsy.closedLeft === 0;
        const tc = awake ? tcRaw : NO_TOUCH;
        const dk = awake ? keys : NO_KEYS;
        const assistActive = assistModeRef.current;
        const wantThrottle = Boolean(
          dk['ArrowUp'] || dk['KeyW'] || dk['KeyZ'] || tc.throttle
        );
        const wantBrake = Boolean(dk['ArrowDown'] || dk['KeyS'] || tc.brake);
        // fatigue : coups de volant involontaires
        const isLeft = Boolean(
          dk['ArrowLeft'] || dk['KeyA'] || dk['KeyQ'] || tc.left || (driving && drowsy.twitch === 1)
        );
        const isRight = Boolean(dk['ArrowRight'] || dk['KeyD'] || dk['KeyRight'] || tc.right || (driving && drowsy.twitch === -1));
        const isHandbrake = Boolean(
          dk['Space'] || dk['ShiftLeft'] || dk['ShiftRight'] || dk['KeyB'] || tc.handbrake || mouseHandbrake || !driving
        );
        // Embrayage (X), starter/choke (C), clé de contact/démarreur (I), vitesses (E / R)
        const wantClutch = Boolean(dk['KeyX'] || tc.clutch);
        const wantChoke = Boolean(dk['KeyC'] || tc.choke || (driving && mouseChoke));
        const wantStarter = Boolean(dk['KeyI'] || tc.starter || (driving && mouseStarter));
        const wantShiftUp = Boolean(dk['KeyE'] || tc.shiftUp || (driving && mouseShiftUp));
        const wantShiftDown = Boolean(dk['KeyR'] || tc.shiftDown || (driving && mouseShiftDown));
        // Les clics sur le levier sont des impulsions d’une seule image.
        mouseShiftUp = false;
        mouseShiftDown = false;

        // Course des pédales : l'accélérateur monte plus lentement qu'il ne retombe
        throttlePedal = THREE.MathUtils.clamp(
          throttlePedal + (wantThrottle ? dt * 2.6 : -dt * 6.0),
          0,
          1
        );
        brakePedal = THREE.MathUtils.clamp(
          brakePedal + (wantBrake ? dt * 4.0 : -dt * 7.0),
          0,
          1
        );
        // Embrayage : on appuie vite, on relâche lentement (point de patinage)
        clutchPedal = THREE.MathUtils.clamp(
          clutchPedal + (wantClutch ? dt * 7.5 : -dt * 4.2),
          0,
          1
        );
        chokePull = THREE.MathUtils.clamp(
          chokePull + (wantChoke ? dt * 2.4 : -dt * 1.5),
          0,
          1
        );
        const isThrottle = throttlePedal > 0.05;
        const isBrake = brakePedal > 0.05;

        if (worldEventTimer > 0) {
          worldEventTimer = Math.max(0, worldEventTimer - dt);
          if (worldEventTimer === 0) {
            worldEventMessage = '';
            worldEventType = null;
          }
        }

        // Pedestrians cross at marked crossings — no auto-brake: you really hit them.
        const playerWorldXBase = road.getRoadX(phys.z) + phys.laneOffset;
        const pedSlopeX = road.getRoadSlopeX(phys.z);
        const pedRoadYaw =
          phys.routeDir === 1
            ? Math.atan2(pedSlopeX, 1)
            : Math.atan2(-pedSlopeX, -1);
        const pedPlayerObb = makeObb2D(
          playerWorldXBase,
          phys.z,
          pedRoadYaw + phys.headingRel,
          taxibe.footprint.halfWidth,
          taxibe.footprint.halfFront,
          taxibe.footprint.halfBack
        );
        const witnessing = now - accidentAt < 6000;
        for (const crossing of pedestrianCrossings) {
          if (crossing.hit) {
            // zéro disparition : le corps reste au sol, recyclé seulement à plus de 250 m derrière le taxibe
            crossing.ragdoll.step(dt, ragdollWorld);
            if ((crossing.ragdoll.com.z - phys.z) * phys.routeDir < -250) {
              releaseRagdoll(crossing.ragdoll);
              crossing.hit = false;
              crossing.group.visible = false;
              crossing.startedAt = null;
              crossing.completed = true;
              revivePerson(crossing.rig);
            }
            continue;
          }
          const distance = Math.abs(phys.z - crossing.zPos);
          if (crossing.completed && distance > 105) crossing.completed = false;
          if (!crossing.completed && crossing.startedAt === null && distance < 82) {
            crossing.startedAt = now;
            crossing.group.visible = true;
          }
          if (crossing.startedAt === null) continue;

          const progress = THREE.MathUtils.clamp((now - crossing.startedAt) / 5200, 0, 1);
          const pedX =
            road.getRoadX(crossing.zPos) +
            THREE.MathUtils.lerp(crossing.direction * 8, -crossing.direction * 8, progress);
          const pedY = road.getRoadY(crossing.zPos) + 0.04;
          crossing.group.position.set(pedX, pedY, crossing.zPos);
          crossing.group.rotation.y = -crossing.direction * Math.PI * 0.5;
          if (busThreatens(pedPlayerObb, phys.vForward, pedX, crossing.zPos)) {
            // réflexe : pas bloqué (la traversée se met en pause), protection, regard vers le taxibe
            crossing.startedAt += dt * 1000;
            animatePersonBrace(
              crossing.rig,
              wrapAngle(Math.atan2(pedPlayerObb.cx - pedX, pedPlayerObb.cz - crossing.zPos) - crossing.group.rotation.y)
            );
          } else if (
            // taxi-be arrêté en travers du passage : on attend devant lui au lieu de le traverser
            !uTurnActive &&
            pointHitsObb2D(pedX - crossing.direction * 0.5, crossing.zPos, pedPlayerObb, 0.45) &&
            !pointHitsObb2D(pedX, crossing.zPos, pedPlayerObb, 0.45)
          ) {
            crossing.startedAt += dt * 1000;
            animatePersonIdle(crossing.rig, now / 1000);
          } else {
            animatePersonWalk(crossing.rig, progress * 16 * 2.7, 0.7);
          }

          if (
            !uTurnActive &&
            pointHitsObb2D(pedX, crossing.zPos, pedPlayerObb, 0.28) &&
            applyPedestrianImpact(now, crossing.ragdoll, pedPlayerObb, pedX, crossing.zPos, pedY, 'PASSANT')
          ) {
            crossing.hit = true;
            continue;
          }

          if (progress >= 1) {
            crossing.group.visible = false;
            crossing.startedAt = null;
            crossing.completed = true;
            revivePerson(crossing.rig);
          }
        }

        // --- SIDEWALK CROWD + VENDORS: walk, cull far ones, real impact if you swerve onto them ---
        for (const agent of sidewalkAgents) {
          const distZ = Math.abs(phys.z - agent.zPos);
          const near = distZ < 140;

          if (agent.hit) {
            agent.ragdoll.step(dt, ragdollWorld);
            if ((agent.ragdoll.com.z - phys.z) * phys.routeDir < -250) {
              releaseRagdoll(agent.ragdoll);
              agent.group.visible = false;
              agent.hit = false;
              agent.mind.dodge = 0;
              revivePerson(agent.rig);
              agent.zPos =
                35 +
                ((agent.zPos * 13 + 97) % Math.max(80, routeLength - 70));
              const side: 1 | -1 = agent.homeX >= 0 ? 1 : -1;
              agent.homeX =
                side *
                (agent.kind === 'vendor'
                  ? 7.4 + (Math.abs(agent.zPos) % 3) * 0.45
                  : 6.6 + (Math.abs(agent.zPos) % 5) * 0.35);
              agent.group.position.set(
                road.getRoadX(agent.zPos) + agent.homeX,
                road.getRoadY(agent.zPos),
                agent.zPos
              );
            }
            continue;
          }

          if (!near) {
            agent.group.visible = false;
            continue;
          }
          agent.group.visible = true;

          // No Clip : rester dans la bande trottoir (hors chaussée, hors bâtiments)
          const walkX = THREE.MathUtils.clamp(
            agent.homeX,
            agent.homeX >= 0 ? 6.35 : -9.2,
            agent.homeX >= 0 ? 9.2 : -6.35
          );
          const preX = road.getRoadX(agent.zPos) + walkX + agent.mind.dodge;
          if (witnessing && Math.hypot(preX - accidentPoint.x, agent.zPos - accidentPoint.z) < 15) {
            // témoin : s'arrête et se tourne vers l'accident
            agent.group.rotation.y = Math.atan2(accidentPoint.x - preX, accidentPoint.z - agent.zPos);
            animatePersonIdle(agent.rig, now / 1000 + agent.phase);
          } else if (busThreatens(pedPlayerObb, phys.vForward, preX, agent.zPos)) {
            animatePersonBrace(
              agent.rig,
              wrapAngle(Math.atan2(pedPlayerObb.cx - preX, pedPlayerObb.cz - agent.zPos) - agent.group.rotation.y)
            );
          } else {
            // Marche le long du trottoir, rebondit aux bornes
            const before = agent.mind.dodge;
            const pos = agent.group.position;
            const step =
              agent.walkSpeed * dt *
              thinkPedestrian(agent.mind, pollution.env, pos.x, pos.y, agent.zPos, walkX, agent.dirZ, dt);
            // taxi-be garé sur le trottoir : demi-tour devant lui au lieu de le traverser (à l'arrêt, ni la
            // menace ni le choc ne réagissaient). Déjà dedans (il s'est garé sur nous), on continue pour en sortir.
            const nextZ = agent.zPos + agent.dirZ * step;
            const blocked =
              step > 0 &&
              !uTurnActive &&
              pointHitsObb2D(road.getRoadX(nextZ) + walkX + agent.mind.dodge, nextZ, pedPlayerObb, 0.45) &&
              !pointHitsObb2D(preX, agent.zPos, pedPlayerObb, 0.45);
            if (blocked) agent.dirZ = agent.dirZ === 1 ? -1 : 1;
            else agent.zPos = nextZ;
            if (agent.zPos < 28) {
              agent.zPos = 28;
              agent.dirZ = 1;
            } else if (agent.zPos > routeLength - 28) {
              agent.zPos = routeLength - 28;
              agent.dirZ = -1;
            }
            const swerve = step > 0 ? THREE.MathUtils.clamp(Math.atan2(agent.mind.dodge - before, step), -0.5, 0.5) : 0;
            agent.group.rotation.y = (agent.dirZ > 0 ? 0 : Math.PI) + swerve * agent.dirZ;
            agent.phase += step * (agent.kind === 'vendor' ? 4 : 2.7);
            animatePersonWalk(agent.rig, agent.phase, agent.kind === 'vendor' ? 0.45 : 0.7);
            posePedestrian(agent.mind, agent.rig);
          }
          const agentX = road.getRoadX(agent.zPos) + walkX + agent.mind.dodge;
          const groundY = ragdollWorld.groundY(agentX, agent.zPos);
          agent.group.position.set(agentX, groundY, agent.zPos);

          // Impact si le taxibe monte sur le trottoir (seuil anti-frôlement)
          if (
            !uTurnActive &&
            pointHitsObb2D(agentX, agent.zPos, pedPlayerObb, 0.25) &&
            applyPedestrianImpact(
              now,
              agent.ragdoll,
              pedPlayerObb,
              agentX,
              agent.zPos,
              groundY,
              agent.kind === 'vendor' ? 'VENDEUR' : 'PASSANT'
            )
          ) {
            agent.hit = true;
          }
        }

        policeCheckpoints.forEach((checkpoint) => {
          // gyrophare bleu : les deux optiques alternent
          const lightBar = checkpoint.group.children[3];
          const blink = Math.sin(now * 0.012) > 0;
          lightBar.children[0].visible = blink;
          lightBar.children[1].visible = !blink;
          const dz = Math.abs(phys.z - checkpoint.zPos);
          checkpoint.group.visible = dz < 420;
          if (dz < PERSON_ANIM_RADIUS) {
            // l'agent suit le taxibe du regard et lève la main : « ralentissez »
            const look = THREE.MathUtils.clamp((phys.z - checkpoint.zPos) * 0.03, -1, 1);
            animatePersonHail(checkpoint.officer, now / 1000, look);
          }
        });

        // A high blood-alcohol level triggers a forced roadside sobriety check.
        if (!activePoliceCheckpoint && intoxication >= 55) {
          activePoliceCheckpoint = policeCheckpoints.find(
            (checkpoint) => Math.abs(phys.z - checkpoint.zPos) < 68 && now - checkpoint.lastControlAt > 45000
          ) ?? null;
          if (activePoliceCheckpoint) {
            activePoliceCheckpoint.lastControlAt = now;
            policeHoldTimer = 0;
            receveurMessage = 'Polisy ! Contrôle d’alcoolémie : arrête-toi sur le bas-côté.';
            receveurMood = 'warn';
          }
        }
        if (activePoliceCheckpoint) {
          // Le contrôle de police coupe les gaz et force le frein.
          throttlePedal = 0;
          brakePedal = Math.max(brakePedal, Math.abs(phys.vForward) > 0.7 ? 0.9 : 0);
          if (Math.abs(phys.vForward) <= 0.7) {
            phys.vForward = 0;
            phys.vLateral = 0;
            policeHoldTimer += dt;
            if (policeHoldTimer >= 4.5) {
              const fine = 1200;
              ariaryEarned = Math.max(0, ariaryEarned - fine);
              intoxication = Math.min(intoxication, 10);
              stress = Math.min(100, stress + 14);
              receveurMessage = `Contrôle terminé, amende ${fine.toLocaleString('fr-FR')} Ar. Mandeha !`;
              receveurMood = 'go';
              activePoliceCheckpoint = null;
              policeHoldTimer = 0;
            }
          }
        }

        let totalYaw = 0;
        let activeRoadYaw = 0;
        let activeRoadPitch = 0;
        // Dans une ruelle, la physique et le demi-tour roulent dans son repère (z = s, voie = l) ;
        // phys reprend la projection sur la ligne à la fin de la section, pour tout le reste du jeu.
        const curSt = curStreet > 0 ? sideStreets[curStreet - 1] : null;
        if (curSt) toStreetFrame(net, curSt, phys);
        const sroad = curSt ? curSt.query : road;
        const slen = curSt ? STREET.turnLen : routeLength;

        if (!uTurnActive) {
          // Normal 4-wheel vehicle physics
          // l'état des pièces (usées, démontées) modifie la chaîne cinématique de ce pas
          phys.drivetrain.fx = effectsOf(maint, { lights: headlightMode, charge: phys.drivetrain.battery });
          const stepRes = stepVehiclePhysics(
            phys,
            {
              throttle: wantThrottle,
              brake: wantBrake,
              left: isLeft,
              right: isRight,
              handbrake: isHandbrake,
              throttleAmount: assistActive ? (wantThrottle ? 1 : 0) : throttlePedal,
              brakeAmount: assistActive ? (wantBrake ? 1 : 0) : brakePedal,
              clutch: clutchPedal,
              choke: chokePull,
              starter: wantStarter,
              shiftUp: wantShiftUp,
              shiftDown: wantShiftDown,
              assist: assistActive,
              ...weather.getPhysicsInputs()
            },
            vehicle,
            line,
            sroad,
            curSt ? [] : potholes,
            passengersOnBoard,
            taxibe.wheelBase,
            taxibe.trackWidth,
            taxibe.wheelRadius,
            dt,
            now
          );
          // butées de la ruelle : le fond de la placette, et l'autre bord de la ligne si on la traverse tout droit
          if (curSt && (phys.z > STREET.sMax || phys.z < STREET.sMin)) {
            phys.z = THREE.MathUtils.clamp(phys.z, STREET.sMin, STREET.sMax);
            phys.vForward *= 0.3;
            stepRes.hitCurb = true;
          }

          handleDriveFeedback(now, stepRes);
          {
            const dtn = phys.drivetrain;
            const wearMsgs = tickWear(maint, {
              dt,
              engineOn: dtn.engineState === 'running',
              rpmNorm: dtn.rpm / drivetrainSpec.limiterRpm,
              coolantTemp: dtn.coolantTemp,
              dusty: phys.surfaceType === 'laterite',
              charge: dtn.battery,
              clutchWear: dtn.clutchWear
            });
            if (wearMsgs.length) cockpitMessage = wearMsgs.join(' ');
            if (prevEngineState === 'cranking' && dtn.engineState === 'running') startedEvent(maint, dtn.coolantTemp < 50);
            prevEngineState = dtn.engineState;
          }

          soundEngine.updateEngineHum(phys.rpm, isThrottle ? throttlePedal : 0, false, {
            running: phys.drivetrain.engineState !== 'off' && phys.drivetrain.engineState !== 'stalled',
            cranking: stepRes.drive.cranking,
            limiter: stepRes.drive.limiterCut,
            load: THREE.MathUtils.clamp(Math.abs(stepRes.engineTorqueNm) / 260, 0, 1)
          });
          soundEngine.setCranking(stepRes.drive.cranking);

          if (stepRes.drive.stalled) {
            receveurMessage =
              'Adinô ! Ny motera no maty — appuie sur X (embrayage) puis I pour relancer !';
            receveurMood = 'warn';
          } else if (stepRes.drive.needsChoke) {
            receveurMessage = 'Mangatsiaka ny motera : tire le starter (C) pour démarrer !';
            receveurMood = 'warn';
          } else if (stepRes.drive.lurch) {
            receveurMessage = 'Démarrage en prise : débraye (X) avant de tourner la clé !';
            receveurMood = 'warn';
          } else if (stepRes.drive.grind) {
            receveurMessage = 'Bruit de pignons ! Débraye (X) avant de changer de rapport.';
            receveurMood = 'warn';
          } else if (stepRes.drive.noFuel) {
            receveurMessage = 'Panne sèche ! Il n’y a plus de gasoil dans le réservoir.';
            receveurMood = 'warn';
          } else if (stepRes.drive.flatBattery) {
            receveurMessage = 'Batterie à plat : le démarreur ne tourne plus.';
            receveurMood = 'warn';
          } else if (stepRes.drive.flooded) {
            receveurMessage = 'Moteur noyé : débraye et mets les gaz en grand en relançant.';
            receveurMood = 'warn';
          } else if (stepRes.drive.overRev) {
            receveurMessage = 'Zone rouge ! Ny motera dia ho potika raha toy izao !';
            receveurMood = 'warn';
          }

          const lavakaHit = stepRes.lavakaImpact;
          if (lavakaHit) {
            // son proportionnel à la vitesse d'impact ; « clong » si la suspension talonne
            soundEngine.playLavakaImpact(
              lavakaHit.severity,
              lavakaHit.bottomed,
              lavakaHit.speedKmh,
              passengersOnBoard
            );
            // la tête / caméra suivent l'inertie réelle (phys.head*) : ici seulement le coup sec
            camShakeAmp = Math.max(camShakeAmp, 0.3 + lavakaHit.severity * 0.55);
            receveurMessage = lavakaHit.bottomed
              ? 'Ça a talonné ! Ralentis avant les lavaka, Ra-Chauffeur !'
              : 'Tandremo ny Lavaka Ra-Chauffeur ! Doucement sur les amortisseurs !';
            receveurMood = 'warn';
          } else if (stepRes.hitCurb) {
            soundEngine.playLavakaHit();
            camShakeAmp = Math.max(camShakeAmp, 0.85);
          }

          // Trigger smooth Terminus U-Turn instead of teleporting across the map
          // (dans une ruelle : au fond, sur la placette, chauffeur au volant ; jamais à l'embouchure)
          if (phys.routeDir === 1 && phys.z >= slen - 12 && (!curSt || driving)) {
            uTurnActive = true;
            uTurnProgress = 0;
            uTurnStartDir = 1;
            uTurnAnchorZ = Math.min(slen - 8, phys.z);
            uTurnStartLane = phys.laneOffset;
            // la ruelle est étroite : on se range plus près de l'axe
            uTurnTargetLane = curSt ? 1.7 : 2.6;
            if (!curSt) activeStopIdForCycle = '';
          } else if (!curSt && phys.routeDir === -1 && phys.z <= 12) {
            uTurnActive = true;
            uTurnProgress = 0;
            uTurnStartDir = -1;
            uTurnAnchorZ = Math.max(8, phys.z);
            uTurnStartLane = phys.laneOffset;
            uTurnTargetLane = -2.6;
            activeStopIdForCycle = '';
          }

          activeRoadYaw = stepRes.roadYaw;
          activeRoadPitch = stepRes.roadPitch;
          totalYaw = stepRes.roadYaw + phys.headingRel;
        } else {
          // Smooth semicircular 180-degree turnaround at the terminus
          uTurnProgress = Math.min(1, uTurnProgress + dt * 0.58);
          const ease = uTurnProgress * uTurnProgress * (3 - 2 * uTurnProgress);
          const theta = ease * Math.PI;

          phys.laneOffset = THREE.MathUtils.lerp(
            uTurnStartLane,
            uTurnTargetLane,
            (1 - Math.cos(theta)) * 0.5
          );
          phys.z = THREE.MathUtils.clamp(
            uTurnAnchorZ + uTurnStartDir * Math.sin(theta) * 5.2,
            2,
            slen - 2
          );
          phys.vForward = 3.4;
          phys.vLateral = 0;
          phys.steerAngle = 0.42;
          // la physique n'est pas appelée pendant le demi-tour : on laisse retomber les réactions de choc
          const settle = Math.exp(-dt * 9);
          phys.steerKick *= settle;
          phys.steerKickVel *= settle;
          phys.headOffset *= settle;
          phys.headVel *= settle;
          phys.headPitch *= settle;
          phys.headPitchVel *= settle;
          phys.shake *= settle;
          // Le demi-tour automatique garde le moteur en marche, en première.
          phys.drivetrain.engineState = 'running';
          phys.drivetrain.gearIndex = 1;
          phys.drivetrain.clutchPedal = 0;
          phys.drivetrain.rpm = THREE.MathUtils.lerp(phys.drivetrain.rpm, 1550, dt * 6);
          phys.rpm = phys.drivetrain.rpm;
          phys.gearIndex = 1;
          phys.gear = '1';
          limiterActive = false;
          phys.wheelSpin += (3.4 / taxibe.wheelRadius) * dt;
          phys.chassisPitch = THREE.MathUtils.lerp(phys.chassisPitch, 0, dt * 8);
          phys.chassisRoll = THREE.MathUtils.lerp(phys.chassisRoll, -0.04, dt * 8);

          soundEngine.updateEngineHum(phys.rpm, 0.4, false, { running: true, load: 0.3 });
          soundEngine.setCranking(false);

          const slopeX = sroad.getRoadSlopeX(phys.z);
          const startRoadYaw =
            uTurnStartDir === 1 ? Math.atan2(slopeX, 1) : Math.atan2(-slopeX, -1);
          activeRoadYaw = startRoadYaw + theta;
          totalYaw = activeRoadYaw;

          const yBack = sroad.getRoadY(phys.z - 1.5 * uTurnStartDir);
          const yFront = sroad.getRoadY(phys.z + 1.5 * uTurnStartDir);
          activeRoadPitch = -Math.atan2(((yFront - yBack) / 3.0) * Math.cos(theta), 1);

          if (uTurnProgress >= 1) {
            uTurnActive = false;
            const nextDir: 1 | -1 = uTurnStartDir === 1 ? -1 : 1;
            phys.routeDir = nextDir;
            phys.laneOffset = uTurnTargetLane;
            phys.headingRel = 0;
            phys.yawRate = 0;
            phys.vLateral = 0;
            phys.vForward = 2.8;

            if (curSt) {
              receveurMessage = `Demi-tour sur la placette de ${curSt.name}, on redescend !`;
            } else {
              resetStopsForDirection(nextDir);

              if (nextDir === 1) {
                lapCount += 1;
                receveurMessage = `Tour ${lapCount} — Demi-tour effectué ! Direction ${line.stops[line.stops.length - 1]?.name ?? 'Terminus'
                  } !`;
              } else {
                const terminusName = line.stops[line.stops.length - 1]?.name ?? 'Terminus';
                const originName = line.stops[0]?.name ?? 'Départ';
                receveurMessage = `Terminus ${terminusName} ! Demi-tour terminé, cap sur ${originName} !`;
              }
            }
            receveurMood = 'go';
            soundEngine.playKapokaRoa();
          }
        }

        // retour à la projection sur la ligne, puis changement de rue au carrefour
        const busGroundY = sroad.getRoadY(phys.z);
        if (curSt) {
          activeRoadYaw += curSt.yaw;
          totalYaw += curSt.yaw;
          toLineFrame(net, curSt, phys, totalYaw);
        }
        if (!uTurnActive && sideStreets.length) {
          const next = pickStreet(net, curStreet, road.getRoadX(phys.z) + phys.laneOffset, phys.z, totalYaw);
          if (next !== curStreet) {
            // le suivi de caméra (axe + 85 % de l'écart de cap) sauterait de 15 % du changement d'axe : le biais l'absorbe
            const nextRoadYaw = roadYawOf(net, next, phys.z, alignTo(net, next, phys.z, totalYaw).dir);
            camYawBias += 0.15 * wrapAngle(activeRoadYaw - nextRoadYaw);
            activeRoadYaw = nextRoadYaw;
            curStreet = next;
            // ressortir dans l'autre sens vaut un demi-tour : les arrêts repartent pour ce sens, comme au terminus
            if (next === 0 && curSt && phys.routeDir !== lineDir) {
              resetStopsForDirection(phys.routeDir);
              activeStopIdForCycle = '';
              const toward = phys.routeDir === 1 ? line.stops[line.stops.length - 1]?.name ?? 'Terminus' : line.stops[0]?.name ?? 'Départ';
              receveurMessage = `Demi-tour par ${curSt.name}, cap sur ${toward} !`;
              receveurMood = 'go';
            }
          }
        }
        if (curStreet === 0) {
          lineZ = phys.z;
          lineDir = phys.routeDir;
        }

        // Besoins façon My Summer Car : tout s'achète, tout se consomme, 100 % de faim ou de soif tue.
        needs.thirst = thirst;
        needs.stress = stress;
        needs.intoxication = intoxication;
        if (!dead) tickNeeds(needs, dt, { fast: !onFoot && phys.vForward > 12, walking: onFoot && walkerMoving });
        // Horloge (1 h de jeu = 5 min) et fatigue : bâillements, vue floue, micro-sommeils au volant
        if (!dead) {
          const gameHours = advanceClock(clock, dt);
          tickFatigue(needs, gameHours, { driving: !onFoot && Math.abs(phys.vForward) > 0.5, night: isNight(clock.hour) });
          const tiredEvent = drowsyStep(drowsy, needs.fatigue, dt, Math.random);
          if (tiredEvent === 'yawn') cockpitMessage = 'Tu bâilles… il serait temps de rentrer dormir.';
          else if (tiredEvent === 'microsleep') cockpitMessage = onFoot ? 'Tes yeux se ferment tout seuls…' : 'Micro-sommeil : tes yeux se sont fermés au volant !';
          else if (tiredEvent === 'asleep') cockpitMessage = onFoot ? 'Tu tiens à peine debout.' : 'Tu t’endors au volant ! Arrête-toi et rentre dormir.';
          // à bout de forces, arrêté ou à pied : on s'effondre deux heures (au volant lancé, on lutte encore)
          if (needs.fatigue >= 100 && (onFoot || Math.abs(phys.vForward) < 0.5)) {
            addHours(clock, faint(needs));
            drowsy.lids = 1;
            drowsy.closedLeft = 3;
            cockpitMessage = `Effondré de fatigue… réveil ${formatClock(clock)}.`;
          }
          // le lit : E maintenu, on dort jusqu'à être reposé et la partie est sauvegardée
          if (onFoot && nearBed && keys['KeyE']) {
            bedHold += dt;
            if (bedHold >= 1.2) {
              bedHold = -Infinity; // relâcher E avant de se recoucher
              const hours = sleepHours(needs);
              if (needs.fatigue < FATIGUE.minToSleep) cockpitMessage = 'Pas sommeil pour l’instant.';
              else if (hours < 0.5) cockpitMessage = 'Trop faim ou trop soif pour dormir : mange et bois d’abord.';
              else {
                sleepNeeds(needs, hours);
                addHours(clock, hours);
                drowsy.lids = 1;
                drowsy.closedLeft = 1;
                const clamp = THREE.MathUtils.clamp;
                const saved = writeSave(localStorage, {
                  v: 1,
                  lineId: line.id,
                  vehicleId: vehicle.id,
                  day: clock.day,
                  hour: clock.hour,
                  money: ariaryEarned,
                  needs: { ...needs },
                  inventory: { ...inventory },
                  maint,
                  // bornes de validSave : un arrondi (gasoil à -0,0001 %) ne doit pas rendre la sauvegarde illisible
                  bus: {
                    z: Math.max(0, phys.z),
                    laneOffset: clamp(phys.laneOffset, -400, 400),
                    routeDir: phys.routeDir,
                    street: curStreet,
                    yaw: wrapAngle(taxibe.root.rotation.y),
                    fuel: clamp(phys.fuelPercent, 0, 100),
                    battery: clamp(phys.drivetrain.battery, 0, 100),
                    engineHealth: clamp(phys.drivetrain.engineHealth, 0, 100),
                    clutchWear: clamp(phys.drivetrain.clutchWear, 0, 1),
                    suspension: clamp(phys.suspensionHealth, 0, 100),
                    odometerKm: Math.max(0, totalOdometerKm)
                  },
                  savedAt: new Date().toISOString()
                });
                cockpitMessage = `${formatClock(clock)} — dormi ${hours.toFixed(1).replace('.', ',')} h. ${saved ? 'Partie sauvegardée.' : 'Sauvegarde impossible (navigateur).'}`;
              }
            }
          } else bedHold = 0;
        }
        // paupières et vue floue (le DOM n'est touché que quand ils changent)
        const lidHeight = `${Math.round(drowsy.lids * 50)}%`;
        if (lids[0].style.height !== lidHeight) for (const lid of lids) lid.style.height = lidHeight;
        const blur = Math.round(blurPx(needs.fatigue, drowsy) * 10) / 10;
        if (blur !== lastBlur) {
          lastBlur = blur;
          renderer.domElement.style.filter = blur > 0 ? `blur(${blur}px)` : '';
        }
        const wetMsg = dead ? null : wetSelf(needs);
        if (wetMsg) cockpitMessage = wetMsg;
        const prevGesture = gesture;
        gesture = dead ? 'none' : keys['KeyG'] ? 'finger' : keys['KeyU'] && onFoot && needs.bladder > 0 ? 'pee' : 'none';
        if (gesture === 'finger' && prevGesture !== 'finger' && now >= fingerReadyAt) {
          middleFinger(needs);
          fingerReadyAt = now + GESTURES.fingerCooldown * 1000;
        }
        if (gesture === 'pee') {
          if (!peeStep(needs, dt)) cockpitMessage = 'Ahh… ça va mieux.';
          else if (prevGesture !== 'pee') cockpitMessage = 'Pipi au bord de la route…';
        } else if (keys['KeyU'] && !dead && !onFoot) {
          cockpitMessage = 'Sors du taxi-be (Entrée) pour faire pipi.';
        } else if (keys['KeyU'] && !dead && prevGesture !== 'pee' && needs.bladder <= 0) {
          cockpitMessage = 'Pas envie pour l’instant.';
        }
        const requestedAction = pendingCockpitActionRef.current;
        pendingCockpitActionRef.current = null;
        if (requestedAction && !dead) {
          if (requestedAction === 'jerrycan') {
            if (inventory.jerrycan <= 0) cockpitMessage = 'Pas de bidon : il s’achète dans une épicerie.';
            else if (!onFoot) cockpitMessage = 'Sors du taxi-be (Entrée) pour verser le bidon dans le réservoir.';
            else if (doorDist > WALK.jerrycanReach) cockpitMessage = 'Approche-toi du taxi-be pour verser le bidon.';
            else if (phys.fuelPercent >= 99.5) cockpitMessage = 'Le réservoir est déjà plein.';
            else {
              inventory.jerrycan -= 1;
              phys.fuelPercent = Math.min(100, phys.fuelPercent + JERRYCAN_PERCENT);
              cockpitMessage = `Bidon versé : réservoir à ${Math.round(phys.fuelPercent)} %.`;
            }
          } else {
            const item = ACTION_ITEM[requestedAction];
            const msg = consume(item, inventory, needs);
            if (!msg) {
              cockpitMessage = `Plus de ${SHOP_ITEMS[item].label.toLowerCase()} : il faut en acheter dans une épicerie.`;
            } else {
              cockpitMessage = msg;
              if (!onFoot) {
                if (cameraModeRef.current !== 'cockpit') {
                  cameraModeRef.current = 'cockpit';
                  onRequestCockpitRef.current?.();
                }
                activeCockpitItem = requestedAction;
                actionDuration = COCKPIT_ACTION_TIME;
              }
            }
          }
        }
        const shopItem = pendingShopRef.current;
        pendingShopRef.current = null;
        if (shopItem && !dead) {
          if (!nearShop) cockpitMessage = 'Il faut être au comptoir de l’épicerie pour acheter.';
          else {
            const r = buy(shopItem, ariaryEarned, inventory, needs);
            ariaryEarned = r.money;
            cockpitMessage = r.message;
            soundEngine.playAriaryCollect();
          }
        }
        const garageReq = pendingGarageRef.current;
        pendingGarageRef.current = null;
        if (garageReq && !dead) {
          if (!nearGarage) cockpitMessage = 'Il faut être au comptoir du garage pour acheter des pièces.';
          else if (garageReq === 'recharge') {
            if (!maint.parts.battery.installed) cockpitMessage = 'Aucune batterie montée à recharger.';
            else if (phys.drivetrain.battery > 95) cockpitMessage = 'La batterie est déjà pleine.';
            else if (ariaryEarned < RECHARGE_PRICE) cockpitMessage = `Recharge de la batterie : ${RECHARGE_PRICE.toLocaleString('fr-FR')} Ar, il t’en manque.`;
            else {
              ariaryEarned -= RECHARGE_PRICE;
              phys.drivetrain.battery = 100;
              cockpitMessage = 'Batterie rechargée.';
              soundEngine.playAriaryCollect();
            }
          } else {
            const r = buyPart(maint, garageReq, ariaryEarned);
            ariaryEarned = r.money;
            cockpitMessage = r.message;
            soundEngine.playAriaryCollect();
          }
        }
        thirst = needs.thirst;
        stress = needs.stress;
        intoxication = needs.intoxication;
        const starved = deathCause(needs);
        if (starved && !dead) dead = starved;
        actionDuration = Math.max(0, actionDuration - dt);
        if (actionDuration === 0) activeCockpitItem = null;
        const drinking = activeCockpitItem === 'beer' || activeCockpitItem === 'toka' || activeCockpitItem === 'water';
        const smoking = activeCockpitItem === 'cigarette';
        taxibe.heldBeer.visible = activeCockpitItem === 'beer';
        taxibe.heldToka.visible = activeCockpitItem === 'toka' || activeCockpitItem === 'water';
        taxibe.heldCigarette.visible = smoking;

        // Animation du bras droit façon My Summer Car : montée fluide avec maintien devant la bouche.
        const progress =
          activeCockpitItem !== null && actionDuration > 0
            ? 1 - actionDuration / COCKPIT_ACTION_TIME
            : 0;
        const raise =
          activeCockpitItem !== null ? Math.min(1, Math.sin(progress * Math.PI) * 1.45) : 0;
        const gulpPhase =
          progress > 0.22 && progress < 0.78 ? (progress - 0.22) / 0.56 : 0;
        const gulpTilt =
          drinking && gulpPhase > 0
            ? Math.sin(gulpPhase * Math.PI) * 0.26 + Math.sin(progress * Math.PI * 6) * 0.05
            : 0;
        headDrinkTilt = gulpTilt;

        const cockpitView = cameraModeRef.current === 'cockpit';
        if (cockpitView && activeCockpitItem !== null) {
          const eyeInRigZ = taxibe.driverEyeLocal.z - taxibe.driverRigPosLocal.z;
          taxibe.driverRightArm.position.set(
            -0.22,
            0.9 + raise * 0.1,
            eyeInRigZ - 0.12 + raise * 0.2
          );
          const restX = -0.55;
          const targetX = drinking ? -1.45 : -1.25;
          const targetZ = smoking ? 0.42 : 0.48;
          taxibe.driverRightArm.rotation.x =
            restX + (targetX - restX) * raise - gulpTilt;
          taxibe.driverRightArm.rotation.y = (smoking ? 0.15 : 0.12) * raise;
          taxibe.driverRightArm.rotation.z = -0.04 + (targetZ + 0.04) * raise;
        } else {
          taxibe.driverRightArm.position.set(-0.22, 0.9, 0);
          const restX = -0.62;
          const targetX = drinking ? -1.55 : smoking ? -1.35 : restX;
          const targetZ = drinking || smoking ? 0.35 : -0.04;
          taxibe.driverRightArm.rotation.x = restX + (targetX - restX) * raise;
          taxibe.driverRightArm.rotation.y = 0;
          taxibe.driverRightArm.rotation.z = -0.04 + (targetZ + 0.04) * raise;
        }

        // La tête se renverse pour boire, hoche légèrement pour fumer.
        taxibe.driverHead.rotation.x = drinking
          ? -raise * 0.42 - gulpTilt * 0.6
          : smoking
            ? Math.sin(progress * Math.PI * 4) * 0.06 * raise
            : 0;

        // Braise rougeoyante + bouffées de fumée pour la cigarette gasy.
        if (smoking) {
          const dragGlow =
            progress > 0.2 && progress < 0.65
              ? Math.sin(((progress - 0.2) / 0.45) * Math.PI)
              : 0;
          const pulse = 0.55 + 0.45 * Math.sin(now * 0.014);
          taxibe.cigaretteEmber.scale.setScalar(0.9 + (pulse + dragGlow) * 0.45);
          (taxibe.cigaretteEmber.material as THREE.MeshBasicMaterial).color.setRGB(
            1,
            0.2 + (pulse * 0.2 + dragGlow * 0.35),
            0.06
          );
        }
        const exhalingSmoke = smoking && progress > 0.24;
        for (let pi = 0; pi < taxibe.smokePuffs.length; pi++) {
          const puff = taxibe.smokePuffs[pi];
          const puffMat = puff.material as THREE.MeshBasicMaterial;
          if (exhalingSmoke) {
            const cycle = (now * 0.00075 + pi / taxibe.smokePuffs.length) % 1;
            puff.visible = true;
            const rise = cycle * 0.42;
            puff.position.set(
              taxibe.driverMouthLocal.x + Math.sin(now * 0.0018 + pi * 1.7) * 0.045,
              taxibe.driverMouthLocal.y + rise,
              taxibe.driverMouthLocal.z + 0.12 + cycle * 0.22
            );
            puff.scale.setScalar(0.65 + cycle * 2.1);
            puffMat.opacity = 0.52 * (1 - cycle);
          } else if (puff.visible) {
            puffMat.opacity = Math.max(0, puffMat.opacity - dt * 0.55);
            puff.position.y += dt * 0.28;
            puff.position.z += dt * 0.14;
            puff.scale.multiplyScalar(1 + dt * 0.65);
            if (puffMat.opacity < 0.02) puff.visible = false;
          }
        }

        // Position & orient Player Taxibe rig
        const rX = road.getRoadX(phys.z);
        const rY = busGroundY;

        // L’ivresse fait légèrement tanguer et zigzaguer le véhicule.
        const drunkK = intoxication / 100;
        const drunkLateral = Math.sin(now * 0.0011) * drunkK * 0.22;
        const drunkYaw = Math.sin(now * 0.00087 + 0.5) * drunkK * 0.045;
        taxibe.root.position.set(rX + phys.laneOffset + drunkLateral, rY + 0.04, phys.z);
        taxibe.root.rotation.order = 'YXZ';
        taxibe.root.rotation.y = totalYaw + drunkYaw;
        taxibe.root.rotation.x = activeRoadPitch;

        // --- CHAUFFEUR À PIED (Entrée : sortir / remonter), façon My Summer Car ---
        taxibe.root.updateMatrixWorld();
        const eyeL = taxibe.driverEyeLocal;
        _door.set(eyeL.x + (eyeL.x < 0 ? -1.35 : 1.35), 0, eyeL.z);
        taxibe.chassis.localToWorld(_door);
        doorDist = onFoot ? Math.hypot(walker.x - _door.x, walker.z - _door.z) : 0;
        if (pendingToggleFoot) {
          pendingToggleFoot = false;
          if (engineMode.view) {
            cockpitMessage = 'Referme le capot (E) avant de remonter dans le taxi-be.';
          } else if (dead) {
            // rien : l'écran de fin attend « Recommencer »
          } else if (!onFoot) {
            if (Math.abs(phys.vForward) * 3.6 > WALK.maxExitKmh) {
              cockpitMessage = 'Arrête le taxi-be avant d’en descendre.';
            } else {
              onFoot = true;
              walker.x = _door.x;
              walker.z = _door.z;
              walker.yaw = taxibe.root.rotation.y;
              walker.pitch = 0;
              doorDist = 0;
              activeCockpitItem = null;
              cockpitMessage = 'Dehors. Frein à main serré. Clic : regarder à la souris, Z/Q/S/D : marcher, Maj : courir, U : pipi, G : doigt d’honneur, Entrée près de la portière : remonter.';
            }
          } else if (doorDist <= WALK.doorReach) {
            onFoot = false;
            lookDrag = null;
            if (document.pointerLockElement === renderer.domElement) document.exitPointerLock();
            cockpitMessage = 'De retour au volant.';
          } else {
            cockpitMessage = 'Approche-toi de la portière du chauffeur pour remonter.';
          }
        }
        footPrompt = '';
        nearShop = false;
        nearGarage = false;
        nearBed = false;
        walkerMoving = false;
        if (pendingDoor) {
          pendingDoor = false;
          home.toggleDoor();
        }
        home.update(dt, Math.max(0, lightsOn));
        if (onFoot) {
          // mort, penché sur le moteur ou les yeux fermés : on ne marche plus
          const frozen = dead || engineMode.view || drowsy.closedLeft > 0;
          const fk = frozen ? NO_KEYS : keys;
          const fwd =
            (fk['KeyW'] || fk['KeyZ'] || fk['ArrowUp'] || (!frozen && tcRaw.throttle) ? 1 : 0) -
            (fk['KeyS'] || fk['ArrowDown'] || (!frozen && tcRaw.brake) ? 1 : 0);
          const strafe = (fk['KeyD'] ? 1 : 0) - (fk['KeyA'] || fk['KeyQ'] ? 1 : 0);
          const turn =
            (fk['ArrowLeft'] || (!frozen && tcRaw.left) ? 1 : 0) - (fk['ArrowRight'] || (!frozen && tcRaw.right) ? 1 : 0);
          walkerMoving = fwd !== 0 || strafe !== 0;
          walkStep(
            walker,
            { forward: fwd, strafe, turn, run: Boolean(fk['ShiftLeft'] || fk['ShiftRight']) },
            dt,
            road,
            {
              zMin: 4,
              zMax: routeLength - 4,
              tunnel: tunnelEnd > tunnelStart ? [tunnelStart, tunnelEnd] : null,
              zones: walkZones,
              walls: home.walls()
            },
            {
              x: taxibe.root.position.x + Math.sin(taxibe.root.rotation.y) * busBoxOff,
              z: taxibe.root.position.z + Math.cos(taxibe.root.rotation.y) * busBoxOff,
              yaw: taxibe.root.rotation.y,
              halfLen: busBoxHalfLen,
              halfWid: 1.05
            }
          );
          doorDist = Math.hypot(walker.x - _door.x, walker.z - _door.z);

          const pump = pumps.find((p) => Math.hypot(walker.x - p.frontX, walker.z - p.frontZ) < WALK.pumpReach);
          const shop = shops.find((s) => Math.hypot(walker.x - s.frontX, walker.z - s.frontZ) < WALK.shopReach);
          const garage = garages.find((s) => Math.hypot(walker.x - s.frontX, walker.z - s.frontZ) < WALK.shopReach);
          nearBed = home.nearBed(walker.x, walker.z);
          if (nearBed) {
            footPrompt = needs.fatigue < FATIGUE.minToSleep ? 'Pas sommeil pour l’instant' : 'Maintiens E : dormir (la partie est sauvegardée)';
          } else if (home.nearDoor(walker.x, walker.z)) {
            footPrompt = home.doorOpen ? 'E : fermer la porte' : 'E : ouvrir la porte';
          } else if (pump) {
            const busNear = Math.hypot(taxibe.root.position.x - pump.x, taxibe.root.position.z - pump.z) < WALK.pumpHose;
            if (!busNear) footPrompt = 'Gare le taxi-be près de la pompe pour faire le plein';
            else if (phys.fuelPercent >= 99.5) footPrompt = 'Réservoir plein';
            else {
              footPrompt = `Maintiens F : faire le plein (${FUEL_PRICE_PER_PERCENT} Ar le %)`;
              if (keys['KeyF'] && !dead) {
                const r = pumpFuel(phys.fuelPercent, ariaryEarned, dt);
                phys.fuelPercent = r.fuelPercent;
                ariaryEarned = r.money;
                if (r.stop === 'argent') cockpitMessage = 'Plus assez d’argent pour le gasoil.';
                else if (r.stop === 'plein') cockpitMessage = 'Le plein est fait.';
                else if (now - pumpingMsgAt > 1500) {
                  pumpingMsgAt = now;
                  cockpitMessage = `Plein en cours : ${Math.round(phys.fuelPercent)} %.`;
                }
              }
            }
          } else if (shop) {
            nearShop = true;
            footPrompt = 'F : acheter à l’épicerie';
          } else if (garage) {
            nearGarage = true;
            footPrompt = 'F : acheter des pièces au garage';
          } else if (engineMode.reach(walker.x, walker.z)) {
            footPrompt = 'E : ouvrir le capot';
          } else if (doorDist <= WALK.doorReach) {
            footPrompt = 'Entrée : remonter dans le taxi-be';
          } else if (inventory.jerrycan > 0 && doorDist <= WALK.jerrycanReach) {
            footPrompt = '6 : verser le bidon de gasoil';
          }

          // les voitures ne s'arrêtent pas pour un piéton distrait
          if (!dead) {
            for (const car of trafficCars) {
              if (
                carHitsWalker(walker.x, walker.z, road.getRoadX(car.zPos) + car.laneX, car.zPos, car.dir,
                  car.frontExtent, car.backExtent, car.halfWidth, car.currentSpeed)
              ) {
                dead = 'renverse';
                soundEngine.playKlaxon();
                break;
              }
            }
          }
        }
        if (dead && document.pointerLockElement === renderer.domElement) document.exitPointerLock();
        if (engineMode.view && (dead || !onFoot || Math.abs(phys.vForward) > 0.6)) engineMode.close();
        const focusZ = onFoot ? walker.z : phys.z;

        // Le taxibe qui continue pousse les corps restés devant lui
        for (const rd of activeRagdolls) {
          rd.push(pedPlayerObb, pedPlayerObb.fwdX * phys.vForward, pedPlayerObb.fwdZ * phys.vForward);
        }

        // Sprung chassis pitch, roll, heave
        taxibe.chassis.position.y = phys.chassisHeave;
        taxibe.chassis.rotation.x = phys.chassisPitch;
        taxibe.chassis.rotation.z =
          phys.chassisRoll + Math.sin(now * 0.0012) * (intoxication / 100) * 0.055;

        // Pavés : la caisse trépide à chaque pavé, plus fort avec la vitesse, rien à l'arrêt
        const cobbleTarget = phys.surfaceType === 'cobble' ? Math.min(1, Math.abs(phys.vForward) / 11) : 0;
        cobbleRumble += (cobbleTarget - cobbleRumble) * (1 - Math.exp(-8 * dt));
        const cobbleD = phys.z * 7;
        if (cobbleRumble > 0.01) {
          taxibe.chassis.position.y += cobbleNoise(cobbleD, 1) * cobbleRumble * 0.011;
          taxibe.chassis.rotation.z += cobbleNoise(cobbleD, 2) * cobbleRumble * 0.005;
          taxibe.chassis.rotation.x += cobbleNoise(cobbleD, 3) * cobbleRumble * 0.003;
        }

        // Rotate 3D Steering Wheel inside cockpit
        taxibe.steeringWheel.rotation.z =
          -(phys.steerAngle + phys.steerKick) * 3.8 + cobbleNoise(cobbleD, 4) * cobbleRumble * 0.025;

        // Aiguilles du combiné & compteur kilométrique réel
        const needleAngle = (fraction: number) =>
          (135 - THREE.MathUtils.clamp(fraction, 0, 1) * 270) * (Math.PI / 180);
        taxibe.instrumentNeedles.speed.rotation.z = needleAngle((Math.abs(phys.vForward) * 3.6) / 140);
        taxibe.instrumentNeedles.tach.rotation.z = needleAngle(phys.rpm / 6000);
        taxibe.instrumentNeedles.fuel.rotation.z = needleAngle(phys.fuelPercent / 100);
        taxibe.instrumentNeedles.temp.rotation.z = needleAngle(
          (phys.drivetrain.coolantTemp - 40) / 80
        );
        if (!uTurnActive) {
          totalOdometerKm += (Math.abs(phys.vForward) * dt) / 1000;
        }
        taxibe.updateOdometer(totalOdometerKm);

        // Bascule phares (L, bouton HUD ou clic commodo gauche) & essuie-glaces (K ou clic commodo droit)
        if (pendingToggleHeadlights || pendingToggleHeadlightsRef.current) {
          pendingToggleHeadlights = false;
          pendingToggleHeadlightsRef.current = false;
          headlightMode = ((headlightMode + 1) % 3) as 0 | 1 | 2;
          leftHandTask = 'headlights';
          leftHandTaskTimer = 0.38;
          cockpitMessage =
            headlightMode === 0
              ? 'Phares éteints.'
              : headlightMode === 1
                ? 'Feux de croisement allumés.'
                : 'Pleins phares allumés !';
        }
        if (pendingToggleWipers) {
          pendingToggleWipers = false;
          wiperMode = ((wiperMode + 1) % 3) as 0 | 1 | 2;
          rightHandTask = 'wipers';
          rightHandTaskTimer = 0.38;
          cockpitMessage =
            wiperMode === 0
              ? 'Essuie-glaces arrêtés.'
              : wiperMode === 1
                ? 'Essuie-glaces : vitesse lente.'
                : 'Essuie-glaces : vitesse rapide.';
        }
        if (pendingCycleWeather) {
          pendingCycleWeather = false;
          weather.auto = false;
          const nextWeather = weather.cycle(5);
          onWeatherModeChangeRef.current?.(nextWeather);
          cockpitMessage = `Météo : ${weather.label}`;
        }

        // Animation phares (faisceaux 3D + cônes volumétriques + halos + optiques GLB/procéduraux + témoin bleu)
        // candelas pour une atténuation au carré de la distance (malagasyBusModels). Pleins phares : 1,3 × les codes,
        // cône 30 % plus serré, portée × 1,6 ; à 3,9 × les codes, une camionnette blanche à 25 m devenait une tache aveuglante
        const beamIntensity = headlightMode === 2 ? 884 : headlightMode === 1 ? 680 : 0;
        const beamDistance = headlightMode === 2 ? 112 : 70;
        const beamAngle = headlightMode === 2 ? Math.PI / 6 : Math.PI / 5.2;
        const beamTargetY = headlightMode === 2 ? 0.55 : 0.0;
        const beamTargetZ = taxibe.footprint.halfFront + (headlightMode === 2 ? 46 : 24);
        for (let bi = 0; bi < taxibe.headlightBeams.length; bi++) {
          const beam = taxibe.headlightBeams[bi];
          beam.intensity = beamIntensity;
          beam.distance = beamDistance;
          beam.angle = beamAngle;
          beam.target.position.y = beamTargetY;
          beam.target.position.z = beamTargetZ;
        }
        const lensEmissive = headlightMode === 2 ? 4.2 : headlightMode === 1 ? 2.2 : 0.15;
        taxibe.headlightMat.emissiveIntensity = lensEmissive;
        for (let gi = 0; gi < glbHeadlightMats.length; gi++) {
          glbHeadlightMats[gi].emissiveIntensity = lensEmissive;
        }
        for (let ci = 0; ci < taxibe.headlightCones.length; ci++) {
          const cone = taxibe.headlightCones[ci];
          cone.visible = headlightMode > 0;
          const coneMat = cone.material as THREE.MeshBasicMaterial;
          coneMat.opacity = headlightMode === 2 ? 0.14 : headlightMode === 1 ? 0.07 : 0;
          cone.scale.set(
            headlightMode === 2 ? 1.25 : 0.95,
            headlightMode === 2 ? 1.1 : 0.9,
            headlightMode === 2 ? 1.45 : 0.9
          );
        }
        for (let si = 0; si < taxibe.headlightGlows.length; si++) {
          const glow = taxibe.headlightGlows[si];
          glow.visible = headlightMode > 0;
          (glow.material as THREE.SpriteMaterial).opacity = headlightMode === 2 ? 0.9 : 0.55;
          glow.scale.setScalar(headlightMode === 2 ? 1.55 : 1.05);
        }
        (taxibe.headlightLamp.material as THREE.MeshStandardMaterial).emissiveIntensity =
          headlightMode === 2 ? 1.8 : headlightMode === 1 ? 0.75 : 0.0;

        // Animation du commodo gauche (phares) et droit (essuie-glaces) + balais réels
        taxibe.headlightStalk.rotation.z = THREE.MathUtils.lerp(
          taxibe.headlightStalk.rotation.z,
          headlightMode === 0 ? 0.14 : headlightMode === 1 ? 0 : -0.16,
          Math.min(1, dt * 14)
        );
        taxibe.wiperStalk.rotation.z = THREE.MathUtils.lerp(
          taxibe.wiperStalk.rotation.z,
          wiperMode === 0 ? -0.14 : wiperMode === 1 ? 0 : 0.16,
          Math.min(1, dt * 14)
        );

        let wiperAngle = 0;
        if (wiperMode > 0) {
          wiperPhase += dt * (wiperMode === 2 ? 5.2 : 2.7);
          wiperAngle = 0.5 * (1 - Math.cos(wiperPhase));
        } else {
          wiperPhase = 0;
        }
        for (let wi = 0; wi < taxibe.wipers.length; wi++) {
          const targetZ = -0.05 + wiperAngle * (wi === 0 ? 1.32 : 1.38);
          taxibe.wipers[wi].rotation.z = THREE.MathUtils.lerp(
            taxibe.wipers[wi].rotation.z,
            targetZ,
            Math.min(1, dt * 12)
          );
        }

        // En vue première personne on est dans la tête du chauffeur : on ne dessine
        // ni sa tête ni son corps. Seul le bras droit réapparaît pour boire/fumer.
        const cockpitCam = cameraModeRef.current === 'cockpit';
        const driverRigGroup = taxibe.driverRightArm.parent;
        if (driverRigGroup) {
          driverRigGroup.children.forEach((child) => {
            child.visible = onFoot
              ? false
              : child === taxibe.driverRightArm
                ? !cockpitCam || activeCockpitItem !== null
                : !cockpitCam;
          });
        }

        // Organes de l’habitacle animés : clé, starter, levier de vitesses, frein à main.
        const keyTarget = wantStarter || phys.drivetrain.engineState === 'cranking' ? -1.25 : 0;
        taxibe.keyPivot.rotation.z = THREE.MathUtils.lerp(
          taxibe.keyPivot.rotation.z,
          keyTarget,
          Math.min(1, dt * 14)
        );
        taxibe.chokeKnob.position.z =
          (taxibe.chokeKnob.userData.restZ as number) - phys.drivetrain.choke * 0.06;
        const shifterPose = GEAR_SHIFTER_POSES[phys.gear] ?? GEAR_SHIFTER_POSES.N;
        taxibe.gearLever.rotation.x = THREE.MathUtils.lerp(
          taxibe.gearLever.rotation.x,
          shifterPose[0],
          Math.min(1, dt * 12)
        );
        taxibe.gearLever.rotation.z = THREE.MathUtils.lerp(
          taxibe.gearLever.rotation.z,
          shifterPose[1],
          Math.min(1, dt * 12)
        );
        taxibe.handbrakeArm.rotation.x = THREE.MathUtils.lerp(
          taxibe.handbrakeArm.rotation.x,
          isHandbrake ? -0.62 : -0.12,
          Math.min(1, dt * 9)
        );

        // Détection des actions manuelles du chauffeur
        if (wantStarter || phys.drivetrain.engineState === 'cranking') {
          rightHandTask = 'ignition';
          rightHandTaskTimer = 0.24;
        } else if (phys.gear !== prevGearState || wantShiftUp || wantShiftDown) {
          rightHandTask = 'gear';
          rightHandTaskTimer = 0.52;
        } else if (wantChoke !== prevChokeState) {
          rightHandTask = 'choke';
          rightHandTaskTimer = 0.42;
        } else if (isHandbrake !== prevHandbrakeState) {
          rightHandTask = 'handbrake';
          rightHandTaskTimer = 0.42;
        } else if (rightHandTaskTimer > 0) {
          rightHandTaskTimer = Math.max(0, rightHandTaskTimer - dt);
          if (rightHandTaskTimer === 0) rightHandTask = 'wheel';
        }
        if (leftHandTaskTimer > 0) {
          leftHandTaskTimer = Math.max(0, leftHandTaskTimer - dt);
          if (leftHandTaskTimer === 0) leftHandTask = 'wheel';
        }
        prevGearState = phys.gear;
        prevChokeState = wantChoke;
        prevHandbrakeState = isHandbrake;

        // Mains & bras en vue chauffeur :
        // - Main & bras gauches tiennent le volant (ou basculent brièvement le commodo phares).
        // - Main & bras droits tiennent le volant, déplacent clé/vitesse/starter/frein à main/essuie-glaces,
        //   ou laissent place à l'animation boire/fumer (touches 1/2/3).
        const showLeftCockpit = cockpitCam;
        const showRightCockpit = cockpitCam && activeCockpitItem === null && fpBody.fingerBlend < 0.5;
        taxibe.wheelHands.visible = showLeftCockpit;
        taxibe.cockpitLeftHand.visible = showLeftCockpit;
        taxibe.cockpitArms.left.visible = showLeftCockpit;
        taxibe.cockpitRightHand.visible = showRightCockpit;
        taxibe.cockpitArms.right.visible = showRightCockpit;

        if (cockpitCam) {
          taxibe.cockpitGroup.updateWorldMatrix(true, true);
          rhCockpitWorldInv.copy(taxibe.cockpitGroup.matrixWorld).invert();

          // Main gauche : volant <-> commodo phares
          rhWorldMat.multiplyMatrices(rhCockpitWorldInv, taxibe.cockpitLeftWheelAnchor.matrixWorld);
          rhWorldMat.decompose(lhAnchorPos, lhAnchorQuat, rhTempScale);
          if (leftHandTask === 'headlights') {
            leftHandBlend = Math.min(1, leftHandBlend + dt * 15);
            taxibe.headlightStalk.getWorldPosition(lhTargetPos);
            lhTargetPos.applyMatrix4(rhCockpitWorldInv);
            lhTargetPos.add(_handOffTmp.set(0.11, 0, -0.015));
            lhTargetQuat.copy(lhStalkQuat);
          } else {
            leftHandBlend = Math.max(0, leftHandBlend - dt * 11);
          }
          taxibe.cockpitLeftHand.position.lerpVectors(lhAnchorPos, lhTargetPos, leftHandBlend);
          taxibe.cockpitLeftHand.quaternion.slerpQuaternions(
            lhAnchorQuat,
            lhTargetQuat,
            leftHandBlend
          );

          // Main droite : volant <-> clé / vitesses / starter / frein à main / commodo essuie-glaces
          if (showRightCockpit) {
            rhWorldMat.multiplyMatrices(rhCockpitWorldInv, taxibe.cockpitRightWheelAnchor.matrixWorld);
            rhWorldMat.decompose(rhAnchorPos, rhAnchorQuat, rhTempScale);

            if (rightHandTask !== 'wheel') {
              rightHandBlend = Math.min(1, rightHandBlend + dt * 13);
              if (rightHandTask === 'ignition') {
                taxibe.keyPivot.getWorldPosition(rhTargetPos);
                rhTargetPos.applyMatrix4(rhCockpitWorldInv);
                rhTargetPos.add(_handOffTmp.set(-0.015, -0.01, -0.025));
                rhTwistQuat.setFromAxisAngle(rhAxisZ, taxibe.keyPivot.rotation.z * 0.65);
                rhTargetQuat.copy(rhDashControlQuat).multiply(rhTwistQuat);
              } else if (rightHandTask === 'gear') {
                taxibe.gearKnob.getWorldPosition(rhTargetPos);
                rhTargetPos.applyMatrix4(rhCockpitWorldInv);
                rhTargetPos.add(_handOffTmp.set(-0.01, 0.022, -0.018));
                rhTargetQuat.copy(rhGearQuat);
              } else if (rightHandTask === 'choke') {
                taxibe.chokeKnob.getWorldPosition(rhTargetPos);
                rhTargetPos.applyMatrix4(rhCockpitWorldInv);
                rhTargetPos.add(_handOffTmp.set(-0.015, -0.01, -0.08));
                rhTargetQuat.copy(rhDashControlQuat);
              } else if (rightHandTask === 'wipers') {
                taxibe.wiperStalk.getWorldPosition(rhTargetPos);
                rhTargetPos.applyMatrix4(rhCockpitWorldInv);
                rhTargetPos.add(_handOffTmp.set(-0.11, 0, -0.015));
                rhTargetQuat.copy(rhDashControlQuat);
              } else {
                taxibe.handbrakeGrip.getWorldPosition(rhTargetPos);
                rhTargetPos.applyMatrix4(rhCockpitWorldInv);
                rhTargetPos.add(_handOffTmp.set(-0.01, 0.02, -0.015));
                rhTargetQuat.copy(rhGearQuat);
              }
            } else {
              rightHandBlend = Math.max(0, rightHandBlend - dt * 10);
            }

            taxibe.cockpitRightHand.position.lerpVectors(rhAnchorPos, rhTargetPos, rightHandBlend);
            taxibe.cockpitRightHand.quaternion.slerpQuaternions(
              rhAnchorQuat,
              rhTargetQuat,
              rightHandBlend
            );
          } else {
            rightHandBlend = 0;
          }

          updateCockpitArms(
            taxibe.cockpitArms,
            taxibe.steeringWheel,
            taxibe.chassis,
            taxibe.driverEyeLocal.x,
            taxibe.driverEyeLocal.y,
            taxibe.driverEyeLocal.z
          );
        }

        // Show visible 3D passengers seated inside the bus
        for (let sp = 0; sp < taxibe.seatedPassengers.length; sp++) {
          taxibe.seatedPassengers[sp].visible = sp < passengersOnBoard;
        }

        // Brake & Reverse lights
        const brakingActive = isBrake && !phys.isReversing && phys.vForward > 0.3;
        // veilleuses rouges dès que les phares sont allumés (le joueur voit l'arrière toute la nuit), plus vives au freinage
        const tailOn = headlightMode > 0;
        // veilleuse à 1,2 : à 2, la tonalité ACES la poussait vers l'orange
        taxibe.brakeLightMat.emissive.setHex(brakingActive || tailOn ? 0xff1a0c : 0x450a0a);
        taxibe.brakeLightMat.emissiveIntensity = brakingActive ? (tailOn ? 5 : 1.8) : tailOn ? 1.2 : 0.35;
        taxibe.reverseLightMat.emissive.setHex(phys.isReversing ? 0xffffff : 0x000000);
        taxibe.reverseLightMat.emissiveIntensity = phys.isReversing ? 1.5 : 0.0;

        // Ackermann Front Steering & 4-Wheel Rotation + Independent Wheel Travel
        taxibe.frontSteerPivots[0].rotation.y = (phys.steerAngle + phys.steerKick) * 1.04;
        taxibe.frontSteerPivots[1].rotation.y = (phys.steerAngle + phys.steerKick) * 0.96;
        for (let w = 0; w < 4; w++) {
          taxibe.wheelMeshes[w].rotation.x = phys.wheelSpin;
          taxibe.wheelMeshes[w].position.y = phys.wheelTravel[w];
        }

        // Échappement, poussière et sillage du taxibe du joueur
        exhaustWorldPos.copy(taxibe.exhaustLocalPos);
        taxibe.chassis.localToWorld(exhaustWorldPos);
        if (phys.gear !== exhaustGear) shiftPuff = 0.45;
        exhaustGear = phys.gear;
        shiftPuff = Math.max(0, shiftPuff - dt);
        const running = phys.drivetrain.engineState === 'running';
        sample.id = 0;
        sample.x = taxibe.root.position.x;
        sample.y = taxibe.root.position.y;
        sample.z = phys.z;
        sample.yaw = totalYaw;
        sample.speed = Math.abs(phys.vForward);
        sample.load = !isThrottle
          ? 0.06
          : THREE.MathUtils.clamp(
              0.3 + Math.max(0, phys.longAccel) * 0.2 + Math.max(0, gradeAt(phys.z, phys.routeDir)) * 7 + (shiftPuff > 0 ? 0.7 : 0),
              0,
              1
            );
        sample.soot = running ? 0.85 : 0;
        sample.mass = 2600;
        sample.halfLen = taxibe.wheelBase * 0.5 + 1;
        sample.halfWidth = taxibe.trackWidth * 0.5 + 0.1;
        sample.ex = exhaustWorldPos.x;
        sample.ey = exhaustWorldPos.y;
        sample.ez = exhaustWorldPos.z;
        sample.dusty =
          weather.state.wetness < 0.3 &&
          (phys.surfaceType === 'laterite' || phys.wheelHoleH[2] < -0.03 || phys.wheelHoleH[3] < -0.03);
        pollution.vehicle(sample, dt);
        particles.update(dt, taxibe.root.position, line.hasJacarandas);

        clouds.position.x = Math.sin(now * 0.00008) * 18;
        overhaul.update(dt, phys.z, now - accidentAt < 6000 ? accidentPoint : null, pollution.env);
        worldUpdate(focusZ);
        cityUpdate?.(focusZ);

        // --- GORE SIMULATION (blood drops + dismembered limbs ballistics) ---
        for (let gi = goreDebris.length - 1; gi >= 0; gi--) {
          const d = goreDebris[gi];
          d.life -= dt;
          if (d.life <= 0) {
            scene.remove(d.mesh);
            d.mesh.traverse((child) => {
              if (child instanceof THREE.Mesh) {
                child.geometry.dispose();
                (child.material as THREE.Material).dispose();
              }
            });
            goreDebris.splice(gi, 1);
            continue;
          }
          if (!d.onGround) {
            d.vel.y -= 16.5 * dt;
            d.mesh.position.addScaledVector(d.vel, dt);
            d.mesh.rotation.x += d.angVel.x * dt;
            d.mesh.rotation.y += d.angVel.y * dt;
            d.mesh.rotation.z += d.angVel.z * dt;
            const groundY =
              road.getRoadY(d.mesh.position.z) +
              (d.isLimb ? 0.06 : 0.03);
            if (d.mesh.position.y <= groundY) {
              d.mesh.position.y = groundY;
              d.vel.set(0, 0, 0);
              d.angVel.multiplyScalar(0.15);
              d.onGround = true;
              if (!d.isLimb) {
                // Blood droplet splatters into a small stain
                spawnBloodPool(
                  d.mesh.position.x,
                  groundY - 0.02,
                  d.mesh.position.z,
                  0.18 + Math.random() * 0.22
                );
                scene.remove(d.mesh);
                d.mesh.traverse((child) => {
                  if (child instanceof THREE.Mesh) {
                    (child.material as THREE.Material).dispose();
                  }
                });
                goreDebris.splice(gi, 1);
                continue;
              }
            }
          } else if (d.isLimb) {
            d.mesh.rotation.x += d.angVel.x * dt * 0.08;
            d.mesh.rotation.z += d.angVel.z * dt * 0.08;
          }
          if (d.isLimb && d.life < 3) {
            const fade = Math.max(0, d.life / 3);
            d.mesh.traverse((child) => {
              if (child instanceof THREE.Mesh) {
                const mat = child.material as THREE.MeshStandardMaterial;
                if (mat.transparent !== true) {
                  mat.transparent = true;
                }
                mat.opacity = fade;
              }
            });
          }
        }
        for (let bi = bloodPools.length - 1; bi >= 0; bi--) {
          const pool = bloodPools[bi];
          pool.age += dt;
          const grow = Math.min(1, pool.age * 1.8);
          const base = pool.mesh.scale.x;
          if (grow < 1 && base < 1.6) {
            pool.mesh.scale.setScalar(Math.max(base, 0.4 + grow * 1.2));
          }
          if (pool.age > 55) {
            const mat = pool.mesh.material as THREE.MeshBasicMaterial;
            mat.opacity = Math.max(0, 0.88 * (1 - (pool.age - 55) / 8));
            if (pool.age > 63) {
              scene.remove(pool.mesh);
              mat.dispose();
              bloodPools.splice(bi, 1);
            }
          }
        }

        // --- INTELLIGENT TRAFFIC (IDM, DÉPASSEMENTS AVEC CLIGNOTANT, FREINAGE PROGRESSIF, COLLISIONS) ---
        const playerMass = 2350 + passengersOnBoard * 72;
        const playerYawActual = totalYaw + drunkYaw;
        const playerHalfLenAvg = (taxibe.footprint.halfFront + taxibe.footprint.halfBack) * 0.5 || BUS_HALF_LEN;
        let playerObb = makeObb2D(
          rX + phys.laneOffset + drunkLateral,
          phys.z,
          playerYawActual,
          taxibe.footprint.halfWidth,
          taxibe.footprint.halfFront,
          taxibe.footprint.halfBack
        );
        const blinkOn = Math.sin(now * 0.0095) > 0;
        // emprise du taxi-be en travers de la ligne et le long d'elle : en travers (sortie de ruelle), il déborde
        // dans la voie de sa demi-longueur, pas de sa demi-largeur
        const playerRelYaw = playerYawActual - Math.atan2(road.getRoadSlopeX(phys.z), 1);
        const playerHalfX =
          Math.abs(Math.sin(playerRelYaw)) * playerHalfLenAvg + Math.abs(Math.cos(playerRelYaw)) * taxibe.footprint.halfWidth;
        const playerHalfZ =
          Math.abs(Math.cos(playerRelYaw)) * playerHalfLenAvg + Math.abs(Math.sin(playerRelYaw)) * taxibe.footprint.halfWidth;
        // sur la chaussée (pas au fond d'une ruelle ni dans une cour)
        const playerOnRoad = !uTurnActive && Math.abs(phys.laneOffset) < 6 + playerHalfX;
        // pluie : plus d'écart et moins de vitesse (plein effet à partir de la pluie franche)
        const wet = Math.min(1, weather.state.rain / 0.7);

        /** Voie opposée libre sur `dist` m devant `car` (véhicules en face, joueur, autre dépasseur). */
        const oncomingClear = (car: TrafficCar, dist: number) => {
          const oppLane = car.dir === 1 ? 3.05 : -3.05;
          for (const o of trafficCars) {
            if (o === car) continue;
            const rel = (o.zPos - car.zPos) * car.dir;
            if (o.dir !== car.dir) {
              if (rel > -6 && rel < dist) return false;
            } else if (Math.abs(o.laneX - oppLane) < 2 && rel > -12 && rel < 30) {
              return false;
            }
          }
          if (playerOnRoad) {
            const rel = (phys.z - car.zPos) * car.dir;
            if (phys.routeDir !== car.dir && rel > -6 && rel < dist) return false;
            if (Math.abs(phys.laneOffset - oppLane) < 0.9 + playerHalfX && rel > -12 && rel < 30) return false;
          }
          return true;
        };

        for (let i = 0; i < trafficCars.length; i++) {
          const car = trafficCars[i];
          const rig = car.rig;
          const v = car.currentSpeed;
          const distToPlayer = Math.abs(car.zPos - focusZ);
          const nearPlayer = distToPlayer < 290;

          if (!nearPlayer) {
            // Trafic lointain hors champ : croisière simple et recyclage sans coût O(N^2) ni potholes.
            car.zPos += car.dir * car.baseSpeed * dt;
            car.currentSpeed = car.baseSpeed;
            if (car.zPos > routeLength - 18 && phys.z > 300) {
              car.zPos = 35 + ((i * 19) % 120);
            } else if (car.zPos < 18 && phys.z < routeLength - 300) {
              car.zPos = routeLength - 35 - ((i * 19) % 120);
            } else {
              car.zPos = THREE.MathUtils.clamp(car.zPos, 18, routeLength - 18);
            }
            rig.root.visible = false;
            continue;
          }

          // 1. Obstacle devant dans ma voie (même sens → vitesse du meneur ; en face → obstacle fixe)
          let gap = Infinity;
          let leadSpeed = car.baseSpeed;
          let lead: TrafficCar | 'player' | null = null;
          for (let j = 0; j < trafficCars.length; j++) {
            if (i === j) continue;
            const other = trafficCars[j];
            const dzAhead = (other.zPos - car.zPos) * car.dir;
            if (dzAhead <= 0 || dzAhead > 130) continue;
            if (Math.abs(other.laneX - car.laneX) > car.halfWidth + other.halfWidth + 0.25) continue;
            const g = dzAhead - (car.length + other.length) * 0.5;
            if (g < gap) {
              gap = g;
              leadSpeed = other.dir === car.dir ? other.currentSpeed : 0;
              lead = other;
            }
          }
          // le taxibe du joueur (y compris arrêté à un arrêt : la file s'arrête derrière lui)
          if (!uTurnActive && Math.abs(phys.laneOffset - car.laneX) < car.halfWidth + playerHalfX + 0.25) {
            const dzP = (phys.z - car.zPos) * car.dir;
            if (dzP > 0) {
              const g = dzP - (car.length * 0.5 + playerHalfZ);
              if (g < gap) {
                gap = g;
                leadSpeed = phys.routeDir === car.dir ? Math.max(0, phys.vForward) : 0;
                lead = 'player';
              }
            }
          }

          // 2. Dépassement : clignotant gauche → déboîtement si la voie d'en face est libre assez longtemps
          const passNeed = 70 + v * 3.5;
          const leadSameDir = lead === 'player' ? phys.routeDir === car.dir : lead !== null && lead.dir === car.dir;
          if (car.overtake === 'idle') {
            car.blink = 0;
            if (
              rig.type !== 'sarety' &&
              lead !== null &&
              leadSameDir &&
              gap < 16 &&
              leadSpeed < car.baseSpeed * 0.65 &&
              oncomingClear(car, passNeed)
            ) {
              car.overtake = 'signal';
              car.overtakeTimer = 1.1;
              car.overtakeTarget = lead;
              car.blink = 1;
            }
          } else if (car.overtake === 'signal') {
            car.overtakeTimer -= dt;
            if (car.overtakeTimer <= 0) {
              if (oncomingClear(car, passNeed)) {
                car.overtake = 'pass';
                car.overtakeTimer = 14;
              } else {
                car.overtake = 'idle';
                car.blink = 0;
              }
            }
          } else if (car.overtake === 'pass') {
            car.overtakeTimer -= dt;
            const tgt = car.overtakeTarget;
            const tgtZ = tgt === 'player' ? phys.z : tgt ? tgt.zPos : car.zPos;
            const tgtHalf = tgt === 'player' ? playerHalfLenAvg : tgt ? tgt.length * 0.5 : 0;
            // scooters et taxi-be se rabattent sec, 2 m devant ; les autres laissent 5 m
            const passed = (tgtZ - car.zPos) * car.dir < -(tgtHalf + car.length * 0.5 + (nimble(rig.type) ? 2 : 5));
            const inOpp = Math.abs(car.laneX - (car.dir === 1 ? 3.05 : -3.05)) < 0.4;
            car.blink = inOpp ? 0 : 1;
            if (passed || car.overtakeTimer <= 0 || !oncomingClear(car, 28 + v * 1.6)) {
              car.overtake = 'back';
              car.blink = -1;
            }
          } else if (Math.abs(car.laneX - car.baseLaneX) < 0.25) {
            car.overtake = 'idle';
            car.overtakeTarget = null;
            car.blink = 0;
          }

          // rabattement seulement si le taxi-be du joueur n'est pas à côté : un dépassement abandonné (voiture en
          // face) se rabattait sur lui ; on garde l'écart, on finit de le passer s'il est arrêté ou déjà derrière,
          // sinon on lève le pied pour repasser derrière. Entre voitures, la séparation des collisions suffit
          // (attendre aussi derrière elles bloquait toute la file dans les deux sens).
          const blockRel = (car.zPos - phys.z) * car.dir;
          const blockSpeed = Math.max(0, phys.vForward);
          const mergeBlocked =
            car.overtake === 'back' &&
            !uTurnActive &&
            !curStreet &&
            phys.routeDir === car.dir &&
            Math.abs(phys.laneOffset - car.baseLaneX) < 2 &&
            Math.abs(blockRel) < car.length * 0.5 + 3 + playerHalfLenAvg;

          // une voiture à hauteur dans la voie où l'on se rabat (dépassement abandonné) : on attend sur l'axe et on
          // finit de la passer ou on se cale derrière elle (même règle que pour le taxi-be ci-dessus). Se rabattre
          // quand même la percutait de flanc ; attendre dans la voie d'en face bloquait les deux files.
          let mergeBeside: TrafficCar | null = null;
          let mergeBesideRel = 0;
          if (car.overtake === 'back' && !mergeBlocked) {
            for (const o of trafficCars) {
              if (o === car || o.dir !== car.dir || Math.abs(o.laneX - car.baseLaneX) > 1.2) continue;
              const rel = (car.zPos - o.zPos) * car.dir;
              const half = (car.length + o.length) * 0.5;
              // derrière elle, on voit plus loin quand on la rattrape vite
              if (rel > -(half + 1 + Math.max(0, v - o.currentSpeed) * 1.2) && rel < half + 2) {
                mergeBeside = o;
                mergeBesideRel = rel;
                break;
              }
            }
          }

          let desiredLane = car.baseLaneX;
          if (car.overtake === 'pass') {
            desiredLane = car.dir === 1 ? 3.05 : -3.05;
          } else if (mergeBlocked) {
            desiredLane = car.laneX;
          } else if (mergeBeside) {
            desiredLane = 0;
          } else if (
            car.overtake === 'idle' &&
            honkScatterRef.current > 0 &&
            Math.abs(car.zPos - phys.z) < 28 &&
            car.dir === phys.routeDir
          ) {
            // se range vers le trottoir quand le joueur klaxonne
            desiredLane = car.baseLaneX - car.dir * 0.65;
          }
          car.targetLaneX = desiredLane;

          // 3. Vitesse : modèle IDM (distance de sécurité dynamique, freinage progressif jusqu'à l'arrêt)
          const aMax = (rig.type === 'sarety' ? 0.35 : rig.type === 'scooter' ? 2.2 : rig.mass > 1500 ? 1.15 : 1.6) * car.accelMul;
          let v0 = car.baseSpeed * (car.overtake === 'pass' ? 1.3 : 1) * (1 - 0.15 * wet);
          // déjà devant, ou à côté d'un véhicule presque arrêté : on finit de le passer ; sinon on repasse derrière
          if (mergeBlocked) v0 = blockRel > 0 || blockSpeed < 2 ? Math.max(v0, car.baseSpeed) : Math.min(v0, Math.max(0, blockSpeed - 2));
          if (mergeBeside) {
            const sb = mergeBeside.currentSpeed;
            v0 = mergeBesideRel > 0 || sb < 2 ? Math.max(v0, car.baseSpeed) : Math.min(v0, Math.max(0, sb - 2));
          }
          for (const ph of potholes) {
            const rel = (ph.zPos - car.zPos) * car.dir;
            if (rel > 0 && rel < 26 && Math.abs(ph.xPos - car.laneX) < ph.radius + car.halfWidth) {
              v0 = Math.min(v0, 3.2); // ralentit devant un gros lavaka
              break;
            }
          }
          for (const sv of stopVisuals) {
            if (!sv.boardedThisLap && sv.waitingRigs.length >= 3 && Math.abs(sv.zPos - car.zPos) < 32) {
              v0 = Math.min(v0, 5); // arrêt bondé : piétons au bord de la chaussée
              break;
            }
          }
          let acc = aMax * (1 - Math.pow(v / Math.max(0.5, v0), 4));
          if (gap < 140) {
            const dv = v - leadSpeed;
            const sStar = 2.2 + Math.max(0, v * car.headway * (1 + 0.3 * wet) + (v * dv) / (2 * Math.sqrt(aMax * 2.8)));
            acc -= aMax * Math.pow(sStar / Math.max(0.3, gap), 2);
          }
          acc = THREE.MathUtils.clamp(acc, -9, aMax);
          car.accel = THREE.MathUtils.lerp(car.accel, acc, Math.min(1, dt * 8));
          car.currentSpeed = Math.max(0, v + acc * dt);
          if (gap < 0.5) car.currentSpeed = Math.min(car.currentSpeed, leadSpeed * 0.5);

          // arrêté juste derrière le taxi-be depuis plus de 3 s : coup de klaxon bref (un toutes les 8 s au plus, tous
          // véhicules confondus), plus fort de près
          car.stuck = lead === 'player' && car.currentSpeed < 0.5 && gap < 6 ? car.stuck + dt : 0;
          if (car.stuck > 3 && now - lastTrafficHonkAt > 8000) {
            lastTrafficHonkAt = now;
            car.stuck = 0;
            soundEngine.playKlaxon(0.06 + 0.06 * Math.max(0, 1 - distToPlayer / 40), 1.08 + (i % 4) * 0.05);
          }

          // 4. Déplacement latéral (vitesse latérale bornée) + cap de braquage associé
          const prevLane = car.laneX;
          const maxLat = (rig.type === 'sarety' ? 0.5 : nimble(rig.type) ? 2.6 : 1.8) * dt;
          car.laneX += THREE.MathUtils.clamp((car.targetLaneX - car.laneX) * Math.min(1, dt * 3), -maxLat, maxLat);
          const latV = (car.laneX - prevLane) / Math.max(dt, 1e-4);
          car.steer = THREE.MathUtils.lerp(car.steer, Math.atan2(latV, Math.max(1.5, car.currentSpeed)), Math.min(1, dt * 6));

          car.zPos += car.dir * car.currentSpeed * dt;

          // Recycle traffic seamlessly ONLY when well outside camera range (> 260m away)
          if (car.zPos > routeLength - 18) {
            if (Math.abs(phys.z - car.zPos) > 260 && phys.z > 300) {
              car.zPos = 35 + ((i * 19) % 120);
              car.currentSpeed = car.baseSpeed;
            } else {
              car.zPos = routeLength - 18;
              car.currentSpeed = 0;
            }
          } else if (car.zPos < 18) {
            if (Math.abs(phys.z - car.zPos) > 260 && phys.z < routeLength - 300) {
              car.zPos = routeLength - 35 - ((i * 19) % 120);
              car.currentSpeed = car.baseSpeed;
            } else {
              car.zPos = 18;
              car.currentSpeed = 0;
            }
          }

          const distNow = Math.abs(car.zPos - focusZ);
          rig.root.visible = distNow < 250;
          if (!rig.root.visible) continue;

          // 5. Pose : route (lacet / tangage), caisse suspendue (plongée au freinage, roulis, bosses)
          const cX = road.getRoadX(car.zPos);
          const cY = road.getRoadY(car.zPos);
          const cYaw = Math.atan2(road.getRoadSlopeX(car.zPos), 1);
          const cPitch = -Math.atan2(
            (road.getRoadY(car.zPos + 1.5) - road.getRoadY(car.zPos - 1.5)) / 3,
            1
          );
          rig.root.position.set(cX + car.laneX, cY + 0.04, car.zPos);
          rig.root.rotation.order = 'YXZ';
          rig.root.rotation.y = (car.dir === 1 ? cYaw : cYaw + Math.PI) + car.dir * car.steer;
          rig.root.rotation.x = car.dir === 1 ? cPitch : -cPitch;

          const vs = Math.min(1, car.currentSpeed / 6);
          const bump = Math.sin(car.zPos * 2.3 + i) * Math.sin(car.zPos * 0.71) * vs;
          rig.body.rotation.x = THREE.MathUtils.clamp(-car.accel * 0.012, -0.05, 0.05) + bump * 0.008;
          rig.body.rotation.z = THREE.MathUtils.clamp(
            road.getRoadCurvature(car.zPos) * car.currentSpeed * car.currentSpeed * 0.035 * car.dir,
            -0.05,
            0.05
          ) + bump * 0.01;
          rig.body.position.y = Math.abs(bump) * 0.015;

          // Roues : rotation selon la vitesse, braquage des roues avant
          car.wheelPhase += (car.currentSpeed / rig.wheelRadius) * dt;
          for (const s of rig.spinners) s.rotation.x = car.wheelPhase;
          const wheelSteer = THREE.MathUtils.clamp(car.steer * 3.5, -0.45, 0.45);
          for (const p of rig.steerPivots) p.rotation.y = wheelSteer;
          for (let k = 0; k < rig.legs.length; k++) {
            rig.legs[k].rotation.x = Math.sin(car.wheelPhase * 2.2 + (k % 2) * Math.PI + (k >> 1) * 1.6) * 0.42 * Math.min(1, car.currentSpeed);
          }

          // Fumée, poussière, éclaboussures et sachets soulevés au passage
          if (distNow < 120) {
            const grade = gradeAt(car.zPos, car.dir);
            sample.id = i + 1;
            sample.x = rig.root.position.x;
            sample.y = rig.root.position.y;
            sample.z = car.zPos;
            sample.yaw = rig.root.rotation.y;
            sample.speed = car.currentSpeed;
            // bouffée noire aux « passages de rapport » : tous les 4,5 m/s en accélération
            sample.load =
              car.accel > 0.5 && car.currentSpeed % 4.5 < 0.45
                ? 1
                : THREE.MathUtils.clamp(0.07 + Math.max(0, car.accel) * 0.4 + Math.max(0, grade) * 7, 0, 1);
            sample.soot = distNow < 80 ? SOOT[rig.type] : 0;
            sample.mass = car.mass;
            sample.halfLen = (car.frontExtent + car.backExtent) * 0.5;
            sample.halfWidth = car.halfWidth;
            if (sample.soot > 0) {
              rig.body.localToWorld(exhaustOut.set(car.halfWidth * 0.55, 0.34, -car.backExtent));
              sample.ex = exhaustOut.x;
              sample.ey = exhaustOut.y;
              sample.ez = exhaustOut.z;
            }
            sample.dusty =
              weather.state.wetness < 0.3 && (Math.abs(car.laneX) > 5.45 || overDryHole(car.zPos, car.laneX));
            pollution.vehicle(sample, dt);
          }

          // Feux stop (freinage progressif ou arrêt en file) et clignotants
          const braking = car.accel < -0.6 || (car.currentSpeed < 0.25 && gap < 14);
          rig.brakeMat.emissiveIntensity = braking ? 2.6 : 0.1 + 0.8 * Math.max(0, lightsOn);
          rig.blinkLeft.emissiveIntensity = car.blink === 1 && blinkOn ? 2.4 : 0;
          rig.blinkRight.emissiveIntensity = car.blink === -1 && blinkOn ? 2.4 : 0;

          // True 2D Oriented Bounding Box (SAT) collision check in world XZ
          if (!uTurnActive && Math.abs(phys.z - car.zPos) < 12) {
            const carWorldX = cX + car.laneX;
            const carYaw = rig.root.rotation.y;
            const carObb = makeObb2D(
              carWorldX,
              car.zPos,
              carYaw,
              car.halfWidth,
              car.frontExtent,
              car.backExtent
            );
            const hit = testObbOverlap(playerObb, carObb);
            if (hit) {
              const { pen, nx, nz } = hit;
              const pVx = playerObb.fwdX * phys.vForward + playerObb.rightX * phys.vLateral;
              const pVz = playerObb.fwdZ * phys.vForward + playerObb.rightZ * phys.vLateral;
              const cVx = carObb.fwdX * car.currentSpeed;
              const cVz = carObb.fwdZ * car.currentSpeed;
              const vRelN = (pVx - cVx) * nx + (pVz - cVz) * nz;
              const approaching = vRelN < -0.25;
              const deepOverlap = pen > 0.35;
              const canHit = now - car.lastHitTime > 750;

              // Depenetrate along the true MTV normal using mass-ratio weighting
              const playerShare = car.mass / (playerMass + car.mass);
              const totalPush = pen + 0.015;
              const pPush = totalPush * playerShare;
              const cPush = totalPush * (1 - playerShare);

              const pDz = pPush * nz;
              const pDx = pPush * nx;
              phys.z = THREE.MathUtils.clamp(phys.z + pDz, 2, routeLength - 2);
              // dans l'embouchure d'une ruelle, l'écart à l'axe de la ligne dépasse la chaussée : la physique de la ruelle le borne
              const pushLaneMax = curStreet ? 400 : 9.5;
              phys.laneOffset = THREE.MathUtils.clamp(
                phys.laneOffset + pDx - road.getRoadSlopeX(phys.z) * pDz,
                -pushLaneMax,
                pushLaneMax
              );

              const cDz = -cPush * nz;
              const cDx = -cPush * nx;
              car.zPos = THREE.MathUtils.clamp(car.zPos + cDz, 18, routeLength - 18);
              car.laneX = THREE.MathUtils.clamp(
                car.laneX + cDx - road.getRoadSlopeX(car.zPos) * cDz,
                -5.2,
                5.2
              );
              rig.root.position.set(
                road.getRoadX(car.zPos) + car.laneX,
                road.getRoadY(car.zPos) + 0.04,
                car.zPos
              );
              playerObb = makeObb2D(
                road.getRoadX(phys.z) + phys.laneOffset + drunkLateral,
                phys.z,
                playerYawActual,
                taxibe.footprint.halfWidth,
                taxibe.footprint.halfFront,
                taxibe.footprint.halfBack
              );

              if ((approaching || deepOverlap) && canHit) {
                car.lastHitTime = now;
                const closingSpeed = Math.max(0, -vRelN);
                const restitution = 0.28;
                const impulseMag =
                  ((1 + restitution) * closingSpeed) / (1 / playerMass + 1 / car.mass);

                const dvPlayer = impulseMag / playerMass;
                const dvPx = dvPlayer * nx;
                const dvPz = dvPlayer * nz;
                phys.vForward += dvPx * playerObb.fwdX + dvPz * playerObb.fwdZ;
                const latKick = dvPx * playerObb.rightX + dvPz * playerObb.rightZ;
                phys.vLateral += latKick;
                phys.yawRate += THREE.MathUtils.clamp(latKick * 0.16, -0.48, 0.48);

                const dvCar = impulseMag / car.mass;
                const dvCarForward = dvCar * (nx * carObb.fwdX + nz * carObb.fwdZ);
                car.currentSpeed = Math.max(0, car.currentSpeed - dvCarForward);
                car.currentSpeed *= 0.65;

                phys.cornerVel[0] += 1.8;
                phys.cornerVel[1] += 1.8;
                const impactKmh = closingSpeed * 3.6;
                if (impactKmh >= 4) {
                  phys.suspensionHealth = Math.max(
                    0,
                    phys.suspensionHealth - Math.min(28, 7 + impactKmh * 0.22)
                  );
                  phys.fuelPercent = Math.max(
                    0,
                    phys.fuelPercent - Math.min(3, 0.5 + impactKmh * 0.02)
                  );
                  soundEngine.playLavakaHit();
                  camShakeAmp = Math.max(
                    camShakeAmp,
                    0.9 + Math.min(1.8, impactKmh * 0.035)
                  );
                  if (now - lastAccidentAt > 1800) {
                    lastAccidentAt = now;
                    const repairCost = Math.min(2200, Math.round(350 + impactKmh * 32));
                    ariaryEarned = Math.max(0, ariaryEarned - repairCost);
                    phys.vForward *= impactKmh > 25 ? 0.35 : 0.68;
                    stress = Math.min(100, stress + 18);
                    worldEventMessage = `ACCIDENT · ${Math.round(impactKmh)} km/h · −${repairCost.toLocaleString('fr-FR')} Ar`;
                    worldEventType = 'accident';
                    worldEventTimer = 3.5;
                    receveurMessage = 'Loza e! Accident ! Ralentis et garde tes distances !';
                  }
                  receveurMood = 'warn';
                }
              }
            }
          }
        }

        // --- AI vs AI hard collisions (2D OBB overlap resolution so traffic never interpenetrates) ---
        for (let i = 0; i < trafficCars.length; i++) {
          const a = trafficCars[i];
          if (!a.rig.root.visible) continue;
          const aObb = makeObb2D(
            road.getRoadX(a.zPos) + a.laneX,
            a.zPos,
            a.rig.root.rotation.y,
            a.halfWidth,
            a.frontExtent,
            a.backExtent
          );
          for (let j = i + 1; j < trafficCars.length; j++) {
            const b = trafficCars[j];
            if (!b.rig.root.visible || Math.abs(a.zPos - b.zPos) > 12) continue;
            const bObb = makeObb2D(
              road.getRoadX(b.zPos) + b.laneX,
              b.zPos,
              b.rig.root.rotation.y,
              b.halfWidth,
              b.frontExtent,
              b.backExtent
            );
            const hitAB = testObbOverlap(aObb, bObb);
            if (!hitAB) continue;

            const push = (hitAB.pen * 0.5 + 0.015);
            const aDz = push * hitAB.nz;
            const aDx = push * hitAB.nx;
            a.zPos = THREE.MathUtils.clamp(a.zPos + aDz, 18, routeLength - 18);
            a.laneX = THREE.MathUtils.clamp(a.laneX + aDx - road.getRoadSlopeX(a.zPos) * aDz, -5.2, 5.2);
            b.zPos = THREE.MathUtils.clamp(b.zPos - aDz, 18, routeLength - 18);
            b.laneX = THREE.MathUtils.clamp(b.laneX - aDx + road.getRoadSlopeX(b.zPos) * aDz, -5.2, 5.2);
            a.currentSpeed *= 0.82;
            b.currentSpeed *= 0.82;
            a.rig.root.position.x = road.getRoadX(a.zPos) + a.laneX;
            a.rig.root.position.z = a.zPos;
            b.rig.root.position.x = road.getRoadX(b.zPos) + b.laneX;
            b.rig.root.position.z = b.zPos;
          }
        }

        // --- BUS STOPS & ANIMATED ALIGHTING / BOARDING (CURBSIDE FOR CURRENT DIRECTION) ---
        let activeStop: StopVisual | null = null;
        let nextStop = stopVisuals[0];
        let minAheadDist = Infinity;

        const tSec = now / 1000;
        for (let s = 0; s < stopVisuals.length; s++) {
          const sv = stopVisuals[s];
          const dzStop = Math.abs(sv.zPos - lineZ);
          stopCrowds[s].visible = dzStop < 190;
          if (!sv.boardedThisLap && activeStopIdForCycle !== sv.stopId && dzStop < PERSON_ANIM_RADIUS) {
            // attente : transfert de poids, tête tournée vers le taxibe ; main levée quand il arrive (< 45 m)
            const approaching = (sv.zPos - lineZ) * lineDir > -4 && dzStop < 45 && !uTurnActive;
            sv.waitingRigs.forEach((rig, idx) => {
              if (!rig.group.visible) return;
              const toBus = Math.atan2(taxibe.root.position.x - rig.group.position.x, taxibe.root.position.z - rig.group.position.z);
              const look = THREE.MathUtils.euclideanModulo(toBus - rig.group.rotation.y + Math.PI, Math.PI * 2) - Math.PI;
              if (approaching && idx % 3 !== 2) animatePersonHail(rig, tSec + idx * 0.37, look);
              else animatePersonIdle(rig, tSec + idx * 1.7, look);
            });
          }

          // Directional distance ahead along current leg
          let distAhead = (sv.zPos - lineZ) * lineDir;
          if (distAhead < -15) {
            distAhead =
              lineDir === 1
                ? routeLength - lineZ + (routeLength - sv.zPos)
                : lineZ + sv.zPos;
          }
          if (distAhead < minAheadDist) {
            minAheadDist = distAhead;
            nextStop = sv;
          }

          if (
            !uTurnActive &&
            distAhead > 20 &&
            distAhead < 65 &&
            !sv.boardedThisLap &&
            lastWhistleStopId !== sv.stopId
          ) {
            lastWhistleStopId = sv.stopId;
            soundEngine.playReceveurWhistle();
            receveurMessage = `Arrêt proche : ${sv.name} — « ${sv.malagasyCall} »`;
            receveurMood = 'call';
          }

          const onRightCurbside =
            phys.routeDir === 1 ? phys.laneOffset < -0.4 : phys.laneOffset > 0.4;
          if (!uTurnActive && curStreet === 0 && Math.abs(phys.z - sv.zPos) < 12.0 && onRightCurbside) {
            activeStop = sv;
          }
        }

        // Receveur (mpanampy) sur la marche de la porte : grands gestes à l'approche et pendant l'arrêt
        animateReceveur(taxibe.receveur, tSec, Boolean(activeStop) || (minAheadDist > 0 && minAheadDist < 65));

        const currentKmh = Math.abs(phys.vForward) * 3.6;
        const TOTAL_STOP_DURATION = 2.45;
        const ALIGHT_PHASE_END = 1.15;

        if (activeStop && !activeStop.boardedThisLap && currentKmh < 10) {
          doorSlideOffset = THREE.MathUtils.lerp(doorSlideOffset, -1.05, dt * 6);
          taxibe.slidingDoor.position.z = 0.45 + doorSlideOffset;

          busDoorWorld.set(-1.35, 0.12, 0.45);
          taxibe.root.localToWorld(busDoorWorld);

          if (activeStopIdForCycle !== activeStop.stopId) {
            activeStopIdForCycle = activeStop.stopId;
            boardingTimer = 0;
            const isEndTerminus =
              (phys.routeDir === 1 && activeStop.zPos > routeLength - 60) ||
              (phys.routeDir === -1 && activeStop.zPos < 60);
            stopAlightCount =
              activeStop.isTerminus || isEndTerminus
                ? passengersOnBoard
                : passengersOnBoard > 0
                  ? Math.min(passengersOnBoard, 2 + (Math.floor(activeStop.zPos) % 4))
                  : 0;
            const remainingAfterAlight = Math.max(0, passengersOnBoard - stopAlightCount);
            stopBoardCount = Math.min(
              activeStop.waitingRigs.length,
              Math.max(0, vehicle.capacity + 2 - remainingAfterAlight)
            );
          }

          boardingTimer += dt;
          const stopRoadX = road.getRoadX(activeStop.zPos);
          const stopRoadY = road.getRoadY(activeStop.zPos);

          if (boardingTimer < ALIGHT_PHASE_END) {
            const p = THREE.MathUtils.clamp(boardingTimer / ALIGHT_PHASE_END, 0, 1);
            const visibleAlighters = Math.min(activeStop.alightingRigs.length, stopAlightCount);
            for (let i = 0; i < visibleAlighters; i++) {
              const rig = activeStop.alightingRigs[i];
              const localP = THREE.MathUtils.clamp((p - i * 0.1) / 0.65, 0, 1);
              rig.group.visible = localP > 0 && localP < 0.98;
              if (rig.group.visible) {
                const targetX = stopRoadX - phys.routeDir * (6.6 + (i % 2) * 0.6);
                const targetZ = activeStop.zPos - phys.routeDir * (1.8 - i * 0.9);
                rig.group.position.set(
                  THREE.MathUtils.lerp(busDoorWorld.x, targetX, localP),
                  stopRoadY + 0.14,
                  THREE.MathUtils.lerp(busDoorWorld.z, targetZ, localP)
                );
                // orienté dans le sens de la marche, cadence liée à la distance parcourue
                rig.group.rotation.y = Math.atan2(targetX - busDoorWorld.x, targetZ - busDoorWorld.z);
                animatePersonWalk(rig, localP * Math.hypot(targetX - busDoorWorld.x, targetZ - busDoorWorld.z) * 2.6 + i);
              }
            }
            receveurMessage = `Descente (${stopAlightCount} passagers) à ${activeStop.name}... Miala eto ve !`;
            receveurMood = 'board';
          } else {
            if (!activeStop.alightedThisLap) {
              activeStop.alightedThisLap = true;
              passengersOnBoard = Math.max(0, passengersOnBoard - stopAlightCount);
              activeStop.alightingRigs.forEach((rig) => {
                rig.group.visible = false;
                resetPersonPose(rig);
              });
            }

            const pBoard = THREE.MathUtils.clamp(
              (boardingTimer - ALIGHT_PHASE_END) / (TOTAL_STOP_DURATION - ALIGHT_PHASE_END),
              0,
              1
            );
            for (let i = 0; i < stopBoardCount; i++) {
              const rig = activeStop.waitingRigs[i];
              const home = activeStop.waitingHomePos[i];
              const localP = THREE.MathUtils.clamp((pBoard - i * 0.08) / 0.62, 0, 1);
              if (localP >= 0.95) {
                rig.group.visible = false;
              } else if (localP > 0) {
                rig.group.visible = true;
                rig.group.position.set(
                  THREE.MathUtils.lerp(home.x, busDoorWorld.x, localP),
                  stopRoadY + 0.14,
                  THREE.MathUtils.lerp(home.z, busDoorWorld.z, localP)
                );
                rig.group.rotation.y = Math.atan2(busDoorWorld.x - home.x, busDoorWorld.z - home.z);
                animatePersonWalk(rig, localP * Math.hypot(busDoorWorld.x - home.x, busDoorWorld.z - home.z) * 2.6 + i);
              }
            }
            receveurMessage = `Montée (${stopBoardCount} passagers) à ${activeStop.name}... (+${line.fareAriary} Ar/pers)`;
            receveurMood = 'board';
          }

          if (boardingTimer >= TOTAL_STOP_DURATION) {
            boardingTimer = 0;
            activeStopIdForCycle = '';
            activeStop.boardedThisLap = true;

            for (let i = 0; i < stopBoardCount; i++) {
              activeStop.waitingRigs[i].group.visible = false;
              resetPersonPose(activeStop.waitingRigs[i]);
            }

            passengersOnBoard = Math.min(
              vehicle.capacity + 2,
              passengersOnBoard + stopBoardCount
            );
            const fareGain = stopBoardCount * line.fareAriary;
            ariaryEarned += fareGain;

            soundEngine.playAriaryCollect();
            setTimeout(() => {
              soundEngine.playKapokaRoa();
            }, 260);

            receveurMessage = `Kapoka roa : ${stopAlightCount} descendus, ${stopBoardCount} montés (+${fareGain.toLocaleString(
              'fr-FR'
            )} Ar) ! Mandeha Ra-Chauffeur !`;
            receveurMood = 'go';
          }
        } else {
          if (!activeStop) {
            activeStopIdForCycle = '';
          }
          boardingTimer = Math.max(0, boardingTimer - dt * 2);
          doorSlideOffset = THREE.MathUtils.lerp(doorSlideOffset, 0, dt * 6);
          taxibe.slidingDoor.position.z = 0.45 + doorSlideOffset;
        }

        // --- DYNAMIC CAMERA TRACKING ---
        const mode = cameraModeRef.current;
        const pPos = taxibe.root.position;
        orbitIdle += dt;
        if (mode !== 'chase') orbitYaw = 0;
        else if (orbitDragX === null && orbitIdle > 1.6) orbitYaw *= Math.exp(-2.5 * dt);
        // l'écart de cap pris sur totalYaw : phys.headingRel est la projection sur la ligne, fausse dans une ruelle
        camYawBias *= Math.exp(-2.5 * dt);
        const roadFollowYaw = uTurnActive ? totalYaw : activeRoadYaw + wrapAngle(totalYaw - activeRoadYaw) * 0.85 + camYawBias;
        const followYaw = mode === 'chase' ? roadFollowYaw + orbitYaw : roadFollowYaw;

        const targetNear = mode === 'cockpit' || onFoot ? 0.05 : 0.35;
        const targetFov = onFoot ? (engineMode.view ? 52 : 72) : mode === 'cockpit' ? 68 : 58 + Math.min(8, (currentKmh / 90) * 8);
        if (Math.abs(camera.fov - targetFov) > 0.1 || Math.abs(camera.near - targetNear) > 0.001) {
          camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, dt * 5);
          camera.near = targetNear;
          camera.updateProjectionMatrix();
        }

        // Initialisation immédiate si la caméra vient de spawner à (0,0,0) ou change de mode
        const camMode = onFoot ? 'foot' : mode;
        const camNeedSnap =
          camera.position.lengthSq() < 1 || camera.userData.lastMode !== camMode;
        camera.userData.lastMode = camMode;
        // le regard à pied pose ses angles en YXZ ; les autres vues repartent d'un lookAt
        if (!onFoot) camera.rotation.order = 'XYZ';

        if (onFoot) {
          const camDrunk = intoxication / 100;
          // la tête se penche en avant quand on baisse les yeux : on voit son ventre, ses jambes et ses pieds
          const lean = Math.max(0, -walker.pitch) * 0.17;
          camera.position.set(
            walker.x + Math.sin(walker.yaw) * lean,
            groundY(walker.x, walker.z) + WALK.eyeHeight - lean * 0.35 + (walkerMoving ? Math.sin(walker.bob) * 0.035 : 0),
            walker.z + Math.cos(walker.yaw) * lean
          );
          camera.rotation.set(
            walker.pitch + Math.sin(now * 0.0007 + 0.6) * camDrunk * 0.04,
            walker.yaw + Math.PI,
            Math.sin(now * 0.0011) * camDrunk * 0.12,
            'YXZ'
          );
        } else if (mode === 'chase') {
          const camDist = 10.6;
          // Suivi de la pente de la route pour toujours voir au-dessus de la galerie et des vélos
          const slopeOffsetY = Math.sin(activeRoadPitch) * 3.2;
          _camTargetPos.set(
            pPos.x - Math.sin(followYaw) * camDist,
            pPos.y + 4.75 + slopeOffsetY + phys.chassisHeave * 0.3 + phys.headOffset * 0.8,
            pPos.z - Math.cos(followYaw) * camDist
          );

          if (camNeedSnap) {
            camera.position.copy(_camTargetPos);
          } else {
            const smoothFactor = 1 - Math.exp(-11 * dt);
            camera.position.lerp(_camTargetPos, smoothFactor);
          }

          camera.lookAt(
            pPos.x + Math.sin(followYaw) * 15,
            pPos.y + 2.15 - Math.sin(activeRoadPitch) * 12,
            pPos.z + Math.cos(followYaw) * 15
          );
        } else if (mode === 'cockpit') {
          // Œil du chauffeur, légèrement en retrait pour cadrer le volant, le
          // tableau de bord et les commandes du plancher.
          // Œil du conducteur : assis derrière le volant, cadrage quasi horizontal.
          _eyeLocal.copy(taxibe.driverEyeLocal);
          // L'œil doit passer juste au-dessus de la jante du volant : on le
          // rehausse un peu pour dégager la route sans survoler le capot.
          _eyeLocal.y += 0.16;
          // inertie de la tête : le châssis chute → la tête « flotte » ; choc → elle s'enfonce
          _eyeLocal.y += phys.headOffset;
          taxibe.chassis.localToWorld(_eyeLocal);
          camera.position.copy(_eyeLocal);
          const camDrunk = intoxication / 100;
          if (intoxication > 3) {
            // Flottement de la caméra (vision qui tangue) dès les premières gorgées.
            camera.position.x += Math.sin(now * 0.0016) * camDrunk * 0.14;
            camera.position.y += Math.cos(now * 0.0011) * camDrunk * 0.1;
            camera.position.z += Math.sin(now * 0.0009 + 1.3) * camDrunk * 0.06;
          }

          // Cadrage fidèle au poste de conduite Mercedes T1 : volant + combiné + chauffage/radio/capot moteur visibles.
          _camLookTarget.set(
            taxibe.driverEyeLocal.x -
              0.03 +
              phys.steerAngle * 2.2 +
              Math.sin(now * 0.0019) * camDrunk * 0.3,
            taxibe.driverEyeLocal.y -
              0.5 +
              headDrinkTilt * 1.4 +
              Math.cos(now * 0.0014) * camDrunk * 0.22,
            taxibe.driverEyeLocal.z + 9
          );
          taxibe.chassis.localToWorld(_camLookTarget);
          camera.lookAt(_camLookTarget);
          // Roulis & tangage appliqués APRÈS le lookAt (sinon ils sont écrasés).
          camera.rotation.z += Math.sin(now * 0.0011) * camDrunk * 0.15;
          camera.rotation.x += Math.sin(now * 0.0007 + 0.6) * camDrunk * 0.04;
          // la tête plonge vers l'avant quand le véhicule « butte » contre le trou
          camera.rotation.x -= phys.headPitch;

        } else {
          // Vue drone orientée selon la courbe de la route
          _dronePos.set(
            pPos.x - Math.sin(followYaw) * 19,
            pPos.y + 21,
            pPos.z - Math.cos(followYaw) * 19
          );
          if (camNeedSnap) {
            camera.position.copy(_dronePos);
          } else {
            camera.position.lerp(_dronePos, 1 - Math.exp(-6 * dt));
          }
          camera.lookAt(
            pPos.x + Math.sin(followYaw) * 14,
            pPos.y + 1.4,
            pPos.z + Math.cos(followYaw) * 14
          );
        }

        // --- VIBRATION SÈCHE DU PNEU (haute fréquence, issue de la physique) ---
        if (phys.shake > 0.02) {
          const hT = now * 0.12;
          camera.position.y += Math.sin(hT * 1.9) * phys.shake * 0.028;
          camera.position.x += Math.sin(hT * 1.3 + 1.7) * phys.shake * 0.013;
          camera.rotation.z += Math.sin(hT * 2.4 + 0.5) * phys.shake * 0.006;
        }

        // --- TRÉPIDATION DES PAVÉS (la tête du chauffeur encaisse plus que la vue extérieure) ---
        if (cobbleRumble > 0.01) {
          const k = cobbleRumble * (mode === 'cockpit' ? 1 : 0.45);
          camera.position.y += cobbleNoise(cobbleD, 5) * k * 0.014;
          camera.position.x += cobbleNoise(cobbleD, 6) * k * 0.006;
          camera.rotation.z += cobbleNoise(cobbleD, 7) * k * 0.004;
          camera.rotation.x += cobbleNoise(cobbleD, 8) * k * 0.003;
        }

        // --- SECOUSSE CAMÉRA (choc lavaka / trottoir / collision) ---
        if (camShakeAmp > 0.001) {
          const sT = now * 0.055;
          camera.position.x += Math.sin(sT * 1.7) * camShakeAmp * 0.11;
          camera.position.y += Math.sin(sT * 2.3 + 1.1) * camShakeAmp * 0.075;
          camera.position.z += Math.cos(sT * 1.9 + 0.4) * camShakeAmp * 0.05;
          camera.rotation.z += Math.sin(sT * 2.9) * camShakeAmp * 0.012;
          camShakeAmp *= Math.exp(-7.5 * dt);
        } else {
          camShakeAmp = 0;
        }

        // vue moteur : caméra orbitale autour du moteur (fondu depuis la vue à pied), capot animé, survol des pièces
        engineMode.applyCamera(dt);
        engineMode.update(dt, renderer.domElement);

        updateFirstPersonBody(fpBody, {
          camera,
          onFoot: onFoot && !engineMode.active,
          cockpitCam: !onFoot && mode === 'cockpit',
          x: walker.x,
          z: walker.z,
          yaw: walker.yaw,
          bob: walker.bob,
          moving: walkerMoving,
          gesture,
          dt,
          time: now * 0.001,
          groundAt: (z) => groundY(walker.x, z)
        });

        pollution.update(dt, focusZ, phys.routeDir, weather.state.wind, renderer.domElement.height * 0.5);
        weather.setLocalHaze(hazeAt(focusZ), dt);

        // --- MÉTÉO (pluie 3D, ciel couvert, éclairs, ambiance sonore, gouttes pare-brise) ---
        weather.setNearFade(mode === 'cockpit' ? 1.05 : 2.5);
        weather.setWindBias(
          Math.sin(totalYaw) * phys.vForward,
          Math.cos(totalYaw) * phys.vForward
        );
        applyDaylight(); // lumière de l'heure, que la météo assombrit ensuite
        weather.update(dt, camera);

        const skyUniforms = (skyDome.material as THREE.ShaderMaterial).uniforms;
        if (skyUniforms.uOvercast) skyUniforms.uOvercast.value = weather.state.overcast;
        if (skyUniforms.uFlash) skyUniforms.uFlash.value = weather.state.flash;
        if (skyUniforms.uTime) skyUniforms.uTime.value = now * 0.001;
        // les montagnes se fondent dans la brume du temps qu'il fait au lieu de rester nettes
        const fogK = THREE.MathUtils.clamp((weather.state.fogMul - 1) / 3, 0, 1);
        if (scene.fog) {
          (mountainsFar.material as THREE.MeshBasicMaterial).color.copy(mountainBase[0]).lerp(scene.fog.color, fogK);
          (mountainsNear.material as THREE.MeshBasicMaterial).color.copy(mountainBase[1]).lerp(scene.fog.color, fogK);
        }
        // disque caché quand l'astre est trop faible : soleil sous l'horizon, lune pas encore levée
        sunMesh.visible = weather.state.overcast < 0.72 && daylight.sunI >= 0.4;
        scene.environmentIntensity =
          daylight.env * (0.45 + 0.55 * weather.state.sunMul) +
          weather.state.flash * 0.55;

        const wsWorldZ = phys.z + 2.1 * phys.routeDir;
        const busInTunnel =
          tunnelEnd > tunnelStart && wsWorldZ >= tunnelStart && wsWorldZ <= tunnelEnd;

        taxibe.windshieldRain.update(
          dt,
          weather.state.rain,
          phys.vForward,
          Math.max(0, (taxibe.wipers[0]?.rotation.z ?? 0) + 0.05),
          Math.max(0, (taxibe.wipers[1]?.rotation.z ?? 0) + 0.05),
          weather.getSkyColor(weatherSkyColor),
          busInTunnel
        );
        soundEngine.updateRainAmbience(
          busInTunnel ? weather.state.rain * 0.15 : weather.state.rain,
          mode === 'cockpit' && !onFoot,
          false
        );

        // Keep SkyDome, Sun & Shadow Frustum centered on player (le chauffeur, au volant ou à pied)
        const fPos = onFoot ? _focus.set(walker.x, groundY(walker.x, walker.z), walker.z) : pPos;
        skyDome.position.copy(fPos);
        mountainsFar.position.set(fPos.x, fPos.y * 0.6, fPos.z);
        mountainsNear.position.set(fPos.x, fPos.y * 0.6, fPos.z);
        // Frustum d'ombre dynamique : centré un peu devant le joueur, texels alignés (pas de scintillement)
        // ombres centrées un peu devant le taxi-be, dans le sens de sa caisse (perpendiculaire à la ligne dans une ruelle)
        const shadowAhead = onFoot ? 0 : 16;
        shadowCenter.set(fPos.x + Math.sin(totalYaw) * shadowAhead, fPos.y, fPos.z + Math.cos(totalYaw) * shadowAhead);
        const texel = (2 * d) / dirLight.shadow.mapSize.width;
        shadowCenter.x = Math.round(shadowCenter.x / texel) * texel;
        shadowCenter.z = Math.round(shadowCenter.z / texel) * texel;
        dirLight.position.copy(shadowCenter).add(sunOffset);
        dirLight.target.position.copy(shadowCenter);
        dirLight.target.updateMatrixWorld();
        rimLight.position.copy(fPos).addScaledVector(sunOffset, -1).setY(fPos.y + 40);
        rimLight.target.position.copy(fPos);
        rimLight.target.updateMatrixWorld();
        // disque solaire dans la direction réelle de la lumière
        sunMesh.position.copy(fPos).addScaledVector(sunDir, 420);

        // --- ITINÉRAIRE (N) ET MINI-CARTE ---
        // à pied, on part d'où l'on marche (ruelle si l'on est dans sa zone, sinon la ligne)
        const navX = onFoot ? walker.x : road.getRoadX(phys.z) + phys.laneOffset;
        const navZ = onFoot ? walker.z : phys.z;
        const navYaw = onFoot ? walker.yaw : totalYaw;
        navTimer -= dt;
        if (navDoneT > 0) {
          // arrivé : « Tu es arrivé » reste 3 s, puis l'itinéraire s'efface (sinon il renverrait vers le point dépassé)
          navDoneT -= dt;
          if (navDoneT <= 0) {
            navIndex = -1;
            nav = null;
          }
        } else if (navIndex >= 0 && navTimer <= 0) {
          navTimer = 0.25;
          const street = onFoot ? sideDecor.findIndex((d) => inZone(walker, d.zone)) + 1 : curStreet;
          const here = whereOnNet(net, street, navX, navZ, navYaw);
          const target = navTargets[navIndex];
          nav = null;
          for (const p of target.points) {
            const r = planRoute(net, here, p);
            if (r && (!nav || r.total < nav.total)) nav = { ...r, target: target.name, dest: netToWorld(net, p.street, p.s) };
          }
          if (nav?.kind === 'arrive' && nav.dist < 15) navDoneT = 3;
        }
        const mapCv = minimapPropRef.current?.current;
        if (draw && mapCv) {
          drawMinimap(mapCv, minimap, { x: navX, z: navZ, yaw: navYaw }, nav?.path ?? null, nav?.dest ?? null);
        }

        // --- DISPATCH TELEMETRY TO REACT HUD ---
        hudAccumulator += dt;
        if (hudAccumulator >= 0.1) {
          hudAccumulator = 0;
          const legDistance = lineDir === 1 ? Math.round(lineZ) : Math.round(routeLength - lineZ);
          onTelemetryRef.current({
            speedKmh: Math.round(currentKmh),
            distanceMeters: Math.max(0, legDistance),
            lapCount,
            passengersOnBoard,
            maxCapacity: vehicle.capacity,
            ariaryEarned: Math.floor(ariaryEarned),
            suspensionHealth: Math.round(phys.suspensionHealth),
            fuelPercent: Math.round(phys.fuelPercent),
            inStopZone: Boolean(activeStop && !activeStop.boardedThisLap),
            activeStopName: activeStop ? activeStop.name : null,
            boardingProgress: Math.min(100, Math.round((boardingTimer / TOTAL_STOP_DURATION) * 100)),
            nextStopName: nextStop.name,
            nextStopDistance: Math.max(0, Math.round(minAheadDist)),
            receveurMessage,
            receveurMood,
            currentGps: nextStop.gpsCoords,
            gear: phys.gear,
            rpm: Math.round(phys.rpm),
            engineState: phys.drivetrain.engineState,
            engineHealth: Math.round(phys.drivetrain.engineHealth),
            engineTorqueNm: Math.round(phys.drivetrain.torqueNm),
            coolantTemp: Math.round(phys.drivetrain.coolantTemp),
            clutchWear: Math.round(phys.drivetrain.clutchWear * 100),
            clutchPercent: Math.round(phys.drivetrain.clutchPedal * 100),
            clutchSlip: Math.round(phys.drivetrain.clutchSlip * 100),
            wheelSlip: Math.round(phys.drivetrain.wheelSlip * 100),
            chokePercent: Math.round(phys.drivetrain.choke * 100),
            limiterActive,
            redlineRpm: drivetrainSpec.redlineRpm,
            limiterRpm: drivetrainSpec.limiterRpm,
            assist: assistActive,
            roadGradePercent: phys.roadGradePercent,
            surfaceType: phys.surfaceType,
            isDrifting: phys.isDrifting,
            routeLengthMeters: Math.round(routeLength),
            thirst: Math.round(thirst),
            stress: Math.round(stress),
            intoxication: Math.round(intoxication),
            cigaretteCount: inventory.cigarettes,
            hunger: Math.round(needs.hunger),
            bladder: Math.round(needs.bladder),
            inventory: {
              mofo: inventory.mofo,
              rano: inventory.rano,
              beer: inventory.beer,
              toka: inventory.toka,
              jerrycan: inventory.jerrycan
            },
            onFoot,
            footPrompt,
            nearShop,
            nearestPumpMeters: Math.round(pumps.reduce((m, p) => Math.min(m, Math.abs(p.z - focusZ)), Infinity)),
            nearestShopMeters: Math.round(shops.reduce((m, p) => Math.min(m, Math.abs(p.z - focusZ)), Infinity)),
            deathCause: dead,
            cockpitMessage,
            cockpitHint,
            worldEventMessage,
            worldEventType,
            weatherKind: weather.state.kind,
            weatherRain: weather.state.rain,
            headlightMode,
            engine: engineMode.telemetry(),
            nearGarage,
            clock: formatClock(clock),
            fatigue: Math.round(needs.fatigue),
            homeMeters: Math.round(Math.abs(home.frame.z - focusZ)),
            nav: nav && { target: nav.target, text: navText(nav), meters: Math.round(nav.dist), kind: nav.kind }
          });
        }
      } else {
        soundEngine.stopEngineHum();
        soundEngine.updateRainAmbience(0, false, true);
      }

      ps2Pass.enabled = ps2FilterRef.current;
      // le joueur la recoche : on lui redonne sa chance après un repli
      if (ambientOcclusionRef.current && !aoWanted) {
        aoOn = true;
        aoWarmMs = aoSlowMs = 0;
      }
      aoWanted = ambientOcclusionRef.current;
      // filtre PS2 : rendu nu et crénelé voulu ; sinon l'AO (si le joueur la garde et que le GPU suit) et le SMAA
      aoPass.enabled = aoOn && aoWanted && !ps2Pass.enabled;
      renderPass.enabled = !aoPass.enabled;
      smaaPass.enabled = !ps2Pass.enabled;
      if (draw && aoPass.enabled && !isPausedRef.current) {
        // repli : sous 40 i/s en moyenne pendant 3 s (après 5 s de jeu, le temps de compiler les shaders),
        // l'occlusion ambiante est coupée jusqu'à ce que le joueur la recoche
        frameMsAvg += (frameMs - frameMsAvg) * 0.05;
        aoWarmMs += frameMs;
        aoSlowMs = aoWarmMs > 5000 && frameMsAvg > 25 ? aoSlowMs + frameMs : 0;
        if (aoSlowMs > 3000) {
          aoOn = false;
          console.info(`Occlusion ambiante coupée : ${Math.round(1000 / frameMsAvg)} images/s en moyenne`);
        }
      }
      if (draw) composer.render();
      while (pressed.length) sendKey(pressed.pop()!, false);
    };
    const animate = (now: number) => {
      animFrameId = requestAnimationFrame(animate);
      frame(now);
    };

    if (!manual) animFrameId = requestAnimationFrame(animate);

    // Accès des essais automatiques (voir src/hook.ts)
    const uninstallHook = install({
      get scene() {
        return isPausedRef.current ? 'paused' : 'driving';
      },
      get state() {
        return {
          z: phys.z,
          laneOffset: phys.laneOffset,
          speedKmh: phys.vForward * 3.6,
          gear: phys.gear,
          rpm: phys.rpm,
          engineState: phys.drivetrain.engineState,
          routeDir: phys.routeDir,
          lap: lapCount,
          passengers: passengersOnBoard,
          ariary: ariaryEarned,
          fuel: phys.fuelPercent,
          hunger: needs.hunger,
          thirst: needs.thirst,
          stress: needs.stress,
          bladder: needs.bladder,
          gesture,
          dead,
          onFoot,
          walker: { x: walker.x, z: walker.z, yaw: walker.yaw },
          nearShop,
          footPrompt,
          inventory: { ...inventory },
          shops: shops.map((sp) => ({ x: sp.frontX, z: sp.frontZ })),
          pumps: pumps.map((sp) => ({ x: sp.frontX, z: sp.frontZ })),
          garages: garages.map((sp) => ({ x: sp.frontX, z: sp.frontZ })),
          nearGarage,
          engineView: engineMode.view,
          partNdc: engineMode.view ? engineMode.partNdc() : null,
          hover: engineMode.telemetry().hover,
          selected: engineMode.telemetry().selected,
          maint: JSON.parse(JSON.stringify(maint)),
          battery: phys.drivetrain.battery,
          engineHealth: phys.drivetrain.engineHealth,
          coolant: phys.drivetrain.coolantTemp,
          // id : rang dans le trafic, pour suivre une voiture d'une image à l'autre
          traffic: trafficCars.flatMap((c, id) =>
            c.rig.root.visible
              ? [{
                  id, z: c.zPos, lane: c.laneX, dir: c.dir, v: c.currentSpeed, overtake: c.overtake, type: c.rig.type, blink: c.blink,
                  // boîte orientée réelle (mesure des frôlements) : centre monde, cap, demi-largeur, avant et arrière
                  x: c.rig.root.position.x, yaw: c.rig.root.rotation.y, hw: c.halfWidth, fe: c.frontExtent, be: c.backExtent
                }]
              : []
          ),
          // occlusion ambiante active (coupée par le filtre PS2 ou le repli sous 40 i/s)
          ao: aoPass.enabled,
          money: ariaryEarned,
          roadX: road.getRoadX(onFoot ? walker.z : phys.z),
          // phase 3 : rue courante (0 = la ligne), ruelles, itinéraire
          street: curStreet,
          line: { z: lineZ, dir: lineDir },
          yaw: taxibe.root.rotation.y,
          // boîte orientée du taxi-be (mêmes champs que le trafic)
          busBox: { x: taxibe.root.position.x, z: taxibe.root.position.z, yaw: taxibe.root.rotation.y, hw: taxibe.footprint.halfWidth, fe: taxibe.footprint.halfFront, be: taxibe.footprint.halfBack },
          // passants debout visibles (trottoir et passages), pour vérifier qu'ils ne traversent pas le taxi-be
          peds: [...sidewalkAgents, ...pedestrianCrossings]
            .filter((a) => a.group.visible && !a.hit)
            .map((a) => ({ x: a.group.position.x, z: a.group.position.z })),
          streets: sideStreets.map((st) => ({ id: st.id, name: st.name, zJ: st.zJ, side: st.side, x0: st.x0, z0: st.z0, yaw: st.yaw, py: st.py })),
          nav: nav && { target: nav.target, kind: nav.kind, dist: nav.dist, total: nav.total, street: nav.street, text: navText(nav) },
          day: clock.day,
          hour: clock.hour,
          fatigue: needs.fatigue,
          lids: drowsy.lids,
          home: {
            ...home.frame,
            door: toWorld(home.frame, HOME.front, 0),
            doorOpen: home.doorOpen,
            nearBed,
            wake: home.wakeSpot()
          }
        };
      },
      press(code) {
        sendKey(code, true);
        pressed.push(code);
      },
      hold: sendKey,
      step(n = 1, draw = true) {
        for (let i = 0; i < n; i++) frame(lastTime + 1000 / 60, draw && i === n - 1);
        if (n === 0 && draw) composer.render();
        // en temps réel, la boucle reprend à l'heure de la page
        if (!manual) lastTime = performance.now();
      }
    });

    const handleResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / Math.max(1, container.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
      composer.setSize(container.clientWidth, container.clientHeight);
      bloomPass.resolution.set(
        Math.max(1, container.clientWidth >> 1),
        Math.max(1, container.clientHeight >> 1)
      );
    };
    window.addEventListener('resize', handleResize);

    return () => {
      effectDisposed = true;
      cancelAnimationFrame(animFrameId);
      uninstallHook();
      soundEngine.stopEngineHum();
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('pointermove', handleCockpitPointerMove);
      renderer.domElement.removeEventListener('pointerdown', handleCockpitPointerDown);
      renderer.domElement.removeEventListener('contextmenu', handleCockpitContextMenu);
      renderer.domElement.removeEventListener('wheel', handleEngineWheel);
      window.removeEventListener('pointerup', handleCockpitPointerUp);
      window.removeEventListener('pointercancel', handleCockpitPointerUp);
      for (const d of goreDebris) {
        scene.remove(d.mesh);
        d.mesh.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.geometry.dispose();
            (child.material as THREE.Material).dispose();
          }
        });
      }
      goreDebris.length = 0;
      for (const rd of activeRagdolls) rd.release();
      activeRagdolls.length = 0;
      for (const p of bloodPools) {
        scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
      }
      bloodPools.length = 0;
      bloodPoolGeo.dispose();
      bloodPoolMat.dispose();
      bloodDropGeo.dispose();
      pollution.dispose();
      for (const lid of lids) lid.remove();
      weather.dispose();
      weatherSystemRef.current = null;
      taxibe.windshieldRain.dispose();
      envRT.dispose();
      scene.environment = null;
      clearLitWindows();
      composer.dispose();
      bloomPass.dispose();
      outputPass.dispose();
      ps2Pass.dispose();
      renderPass.dispose();
      renderer.dispose();
    };
  }, [line, vehicle, timeOfDay]);

  return (
    <div
      ref={mountRef}
      className="relative w-full h-full overflow-hidden cursor-grab active:cursor-grabbing"
      aria-label="Simulation 3D Taxibe Madagascar"
    />
  );
};
