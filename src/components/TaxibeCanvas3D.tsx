import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { TaxibeLine, TaxibeVehicleSpec } from '../data/madagascarData';
import { soundEngine } from '../utils/soundEffects';
import { createSkyDome } from '../engine/proceduralTextures';
import { buildMalagasyTaxibe } from '../engine/malagasyBusModels';
import {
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
import { applyTimeOfDay, matCarGlass, matCarPaint, matLamp, matPlain } from '../engine/pbrMaterials';
import {
  createInitialPhysicsState,
  GearLabel,
  RoadQuery,
  stepVehiclePhysics
} from '../engine/vehiclePhysics';
import { buildMalagasyWorld, StopVisual } from '../engine/malagasyWorld';
import { getRouteFrame } from '../engine/tanaGeo';
import { buildTanaCity } from '../engine/tanaCity';
import { shapeRoad, clearRoadsideObjects, buildRoadOverhaul } from '../engine/roadOverhaul';

export type CameraMode = 'chase' | 'cockpit' | 'drone';
export type CockpitAction = 'beer' | 'toka' | 'cigarette';

/** Durée de l’animation boire / fumer (s) */
const COCKPIT_ACTION_TIME = 2.8;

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
  roadGradePercent: number;
  surfaceType: 'asphalt' | 'cobble' | 'laterite';
  isDrifting: boolean;
  routeLengthMeters: number;
  thirst: number;
  stress: number;
  intoxication: number;
  cigaretteCount: number;
  cockpitMessage: string;
  worldEventMessage: string;
  worldEventType: 'accident' | 'pedestrian' | 'police' | null;
}

interface TaxibeCanvas3DProps {
  line: TaxibeLine;
  vehicle: TaxibeVehicleSpec;
  cameraMode: CameraMode;
  timeOfDay: 'golden' | 'midday';
  isPaused: boolean;
  touchControls: {
    throttle: boolean;
    brake: boolean;
    left: boolean;
    right: boolean;
  };
  hornTrigger: number;
  cockpitAction: { id: number; action: CockpitAction } | null;
  onRequestCockpitMode?: () => void;
  onTelemetryUpdate: (telemetry: TelemetryState) => void;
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
}

/** Longueur / demi-largeur du taxibe joueur pour les interactions avec le trafic */
const BUS_HALF_LEN = 2.7;
const BUS_HALF_WIDTH = 1.15;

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
  isPaused,
  touchControls,
  hornTrigger,
  cockpitAction,
  onRequestCockpitMode,
  onTelemetryUpdate
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);

  const cameraModeRef = useRef<CameraMode>(cameraMode);
  cameraModeRef.current = cameraMode;

  const isPausedRef = useRef<boolean>(isPaused);
  isPausedRef.current = isPaused;

  const touchControlsRef = useRef(touchControls);
  touchControlsRef.current = touchControls;

  const onTelemetryRef = useRef(onTelemetryUpdate);
  onTelemetryRef.current = onTelemetryUpdate;

  const onRequestCockpitRef = useRef(onRequestCockpitMode);
  onRequestCockpitRef.current = onRequestCockpitMode;

  const honkScatterRef = useRef<number>(0);
  const pendingCockpitActionRef = useRef<CockpitAction | null>(null);
  const lastCockpitActionIdRef = useRef(0);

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

    // --- 1. SCENE, SKY DOME & RENDERER ---
    const scene = new THREE.Scene();
    const isGolden = timeOfDay === 'golden';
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
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = isGolden ? 1.15 : 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const skyDome = createSkyDome(line.skyTopHex, line.skyHorizonHex, isGolden);
    scene.add(skyDome);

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

    // --- 2. HIGHLAND LIGHTING & SUN ---
    // Ciel d'altitude (bleu clair / or chaud) et rebond de la latérite rouge
    const hemiLight = new THREE.HemisphereLight(
      isGolden ? 0xfde68a : 0x7dd3fc,
      0x9a3b26,
      isGolden ? 0.55 : 0.75
    );
    scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight(
      isGolden ? 0xff9436 : 0xfff3df,
      isGolden ? 2.6 : 2.9
    );
    // Soleil bas et rasant en Golden Hour → ombres longues
    const sunOffset = isGolden ? new THREE.Vector3(115, 34, 70) : new THREE.Vector3(60, 105, -40);
    dirLight.position.copy(sunOffset);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = 2048;
    dirLight.shadow.mapSize.height = 2048;
    dirLight.shadow.camera.near = 5;
    dirLight.shadow.camera.far = 320;
    dirLight.shadow.bias = -0.0004;
    dirLight.shadow.normalBias = 0.035;
    dirLight.shadow.radius = 3;
    const d = 70;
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
    const routeLength = routeFrame ? routeFrame.totalLength : ROUTE_LENGTH;

    // --- 4. BUILD MADAGASCAR SCENERY, LANDMARKS, STOPS & POTHOLES ---
    const { stopVisuals, potholes, particles, clouds, update: worldUpdate } = buildMalagasyWorld(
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
      routeFrame ? routeFrame.sectors : undefined
    );

    // --- 5. BUILD DENSE, INTELLIGENT MALAGASY TRAFFIC ---
    const trafficCars: TrafficCar[] = [];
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
      const dir: 1 | -1 = t % 2 === 0 ? -1 : 1;
      const carType = trafficTypes[t % trafficTypes.length];
      const rig = buildTrafficVehicle(carType, t + 1, isGolden);
      scene.add(rig.root);
      // Conduite à droite : dir 1 → voie -x, dir -1 → voie +x ; deux-roues et charrettes serrent le trottoir
      const laneMag = carType === 'sarety' ? 4.3 : carType === 'scooter' ? 4.5 : 3.05;
      const baseLaneX = dir === 1 ? -laneMag : laneMag;

      trafficCars.push({
        zPos,
        dir,
        laneX: baseLaneX,
        baseLaneX,
        targetLaneX: baseLaneX,
        baseSpeed: rig.baseSpeed,
        currentSpeed: rig.baseSpeed,
        mass: rig.mass,
        rig,
        length: rig.length,
        halfWidth: rig.halfWidth,
        lastHitTime: 0,
        overtake: 'idle',
        overtakeTimer: 0,
        overtakeTarget: null,
        blink: 0,
        accel: 0,
        steer: 0,
        wheelPhase: 0
      });
    }

    // --- 6. BUILD PLAYER TAXIBE MODEL RIG ---
    const taxibe = buildMalagasyTaxibe(vehicle, line);
    scene.add(taxibe.root);

    // Animated pedestrians wait beside and cross at three marked road crossings.
    const pedestrianCrossings: PedestrianCrossing[] = [0.22, 0.49, 0.76].map((ratio, index) => {
      const zPos = routeLength * ratio;
      const direction: 1 | -1 = index % 2 === 0 ? 1 : -1;
      const rig = createArticulatedPerson(31 + index, false);
      const group = rig.group;
      group.visible = false;
      group.position.set(road.getRoadX(zPos) + direction * 8, road.getRoadY(zPos), zPos);
      group.rotation.y = direction * Math.PI * 0.5;
      scene.add(group);
      return { zPos, group, rig, direction, startedAt: null, completed: false };
    });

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
      const lightBar = new THREE.Group();
      const redLight = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.2), matLamp(0xdc2626, 2.4));
      const blueLight = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.2), matLamp(0x2563eb, 2.4));
      redLight.position.x = -0.22;
      blueLight.position.x = 0.22;
      lightBar.add(redLight, blueLight);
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
      const coneMat = matPlain(0xe0621c, 0.75);
      [-4.0, -1.8, 1.8, 4.0].forEach((zOffset) => {
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.58, 8), coneMat);
        cone.position.set(3.8, 0.29, zOffset);
        group.add(cone);
      });
      const side = -1;
      group.position.set(road.getRoadX(zPos) + side * 8.2, road.getRoadY(zPos), zPos);
      group.rotation.y = Math.atan2(road.getRoadSlopeX(zPos), 1);
      scene.add(group);
      return { zPos, group, officer, lastControlAt: -Infinity };
    });

    // Foules d'arrêt regroupées par arrêt : masquées en bloc au-delà de 190 m (draw calls)
    const stopCrowds = stopVisuals.map((sv) => {
      const g = new THREE.Group();
      scene.add(g);
      sv.waitingRigs.forEach((r) => g.add(r.group));
      sv.alightingRigs.forEach((r) => g.add(r.group));
      return g;
    });

    // Éclairage selon l'heure : vitrines/fenêtres chaudes, lampadaires et phares allumés en Golden Hour
    applyTimeOfDay(isGolden);
    worldUpdate(40);
    cityUpdate?.(40);

    // --- 7. KEYBOARD INPUT LISTENERS ---
    const keys: Record<string, boolean> = {};
    const handleKeyDown = (e: KeyboardEvent) => {
      keys[e.code] = true;
      if (['Digit1', 'Digit2', 'Digit3', 'Numpad1', 'Numpad2', 'Numpad3'].includes(e.code)) {
        e.preventDefault();
        const action: CockpitAction =
          e.code === 'Digit1' || e.code === 'Numpad1'
            ? 'beer'
            : e.code === 'Digit2' || e.code === 'Numpad2'
              ? 'toka'
              : 'cigarette';
        if (cameraModeRef.current !== 'cockpit') {
          cameraModeRef.current = 'cockpit';
          onRequestCockpitRef.current?.();
        }
        pendingCockpitActionRef.current = action;
      }
      if (e.code === 'KeyH' || e.code === 'Space') {
        if (e.code === 'Space') e.preventDefault();
        soundEngine.playKlaxon();
        honkScatterRef.current = 1.4;
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      keys[e.code] = false;
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    // --- 8. SIMULATION, TERMINUS U-TURN & PHYSICS STATE ---
    const phys = createInitialPhysicsState(40, -2.6);
    const exhaustWorldPos = new THREE.Vector3();

    let lapCount = 1;
    let passengersOnBoard = 6;
    let ariaryEarned = 3600;
    let boardingTimer = 0;
    let activeStopIdForCycle = '';
    let stopAlightCount = 0;
    let stopBoardCount = 0;
    let doorSlideOffset = 0;
    let receveurMessage = `Ligne ${line.number} prête ! Direction ${line.stops[line.stops.length - 1]?.name ?? line.stops[0].name
      } — Mandrosoa tompoko ô !`;
    let receveurMood: 'call' | 'board' | 'go' | 'warn' = 'call';
    let lastWhistleStopId = '';
    let thirst = 38;
    let stress = 32;
    let intoxication = 0;
    let cigaretteCount = 5;
    let cockpitMessage = 'Touches 1 / 2 / 3 : boire ou fumer, même en roulant.';
    let worldEventMessage = '';
    let worldEventType: TelemetryState['worldEventType'] = null;
    let worldEventTimer = 0;
    let lastAccidentAt = -Infinity;
    let activePoliceCheckpoint: PoliceCheckpoint | null = null;
    let policeHoldTimer = 0;
    let actionDuration = 0;
    let activeCockpitItem: CockpitAction | null = null;
    let headDrinkTilt = 0;
    const busDoorWorld = new THREE.Vector3();

    // Smooth Terminus U-turn state (prevents cross-map teleportation)
    let uTurnActive = false;
    let uTurnProgress = 0;
    let uTurnStartDir: 1 | -1 = 1;
    let uTurnAnchorZ = 0;
    let uTurnStartLane = -2.6;
    let uTurnTargetLane = 2.6;

    const resetStopsForDirection = (newDir: 1 | -1) => {
      stopVisuals.forEach((sv, idx) => {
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
        if (idx === 0 || idx === stopVisuals.length - 1) {
          phys.fuelPercent = Math.min(100, phys.fuelPercent + 35);
        }
      });
    };

    let lastTime = performance.now();
    let hudAccumulator = 0;
    let animFrameId = 0;

    // --- 9. MAIN GAME LOOP ---
    const animate = (now: number) => {
      animFrameId = requestAnimationFrame(animate);
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      if (!isPausedRef.current) {
        if (honkScatterRef.current > 0) {
          honkScatterRef.current = Math.max(0, honkScatterRef.current - dt);
        }

        const tc = touchControlsRef.current;
        let isThrottle = Boolean(
          keys['ArrowUp'] || keys['KeyW'] || keys['KeyZ'] || tc.throttle
        );
        let isBrake = Boolean(keys['ArrowDown'] || keys['KeyS'] || tc.brake);
        const isLeft = Boolean(
          keys['ArrowLeft'] || keys['KeyA'] || keys['KeyQ'] || tc.left
        );
        const isRight = Boolean(keys['ArrowRight'] || keys['KeyD'] || keys['KeyRight'] || tc.right);
        const isHandbrake = Boolean(keys['ShiftLeft'] || keys['ShiftRight'] || keys['KeyB']);

        if (worldEventTimer > 0) {
          worldEventTimer = Math.max(0, worldEventTimer - dt);
          if (worldEventTimer === 0) {
            worldEventMessage = '';
            worldEventType = null;
          }
        }

        // Pedestrians enter a marked crossing as the taxibe approaches; slow down to let them pass.
        let pedestrianInRoad = false;
        for (const crossing of pedestrianCrossings) {
          const distance = Math.abs(phys.z - crossing.zPos);
          if (crossing.completed && distance > 105) crossing.completed = false;
          if (!crossing.completed && crossing.startedAt === null && distance < 82) {
            crossing.startedAt = now;
            crossing.group.visible = true;
            worldEventMessage = 'Passants sur le passage : ralentissez.';
            worldEventType = 'pedestrian';
            worldEventTimer = 3;
          }
          if (crossing.startedAt === null) continue;
          const progress = THREE.MathUtils.clamp((now - crossing.startedAt) / 5200, 0, 1);
          const startX = crossing.direction * 8;
          const endX = -crossing.direction * 8;
          const pedestrianX = THREE.MathUtils.lerp(startX, endX, progress);
          crossing.group.position.set(
            road.getRoadX(crossing.zPos) + pedestrianX,
            road.getRoadY(crossing.zPos) + 0.04,
            crossing.zPos
          );
          crossing.group.rotation.y = crossing.direction * Math.PI * 0.5;
          animatePersonWalk(crossing.rig, progress * Math.PI * 8, 0.72);
          pedestrianInRoad ||= progress > 0.12 && progress < 0.9 && distance < 19;
          if (progress >= 1) {
            crossing.group.visible = false;
            crossing.startedAt = null;
            crossing.completed = true;
            resetPersonPose(crossing.rig);
          }
        }
        policeCheckpoints.forEach((checkpoint) => {
          const lightBar = checkpoint.group.children[3];
          if (lightBar) lightBar.visible = Math.sin(now * 0.012) > -0.2;
          const dz = Math.abs(phys.z - checkpoint.zPos);
          checkpoint.group.visible = dz < 420;
          if (dz < PERSON_ANIM_RADIUS) {
            // l'agent suit le taxibe du regard, et lève la main pendant un contrôle
            const look = THREE.MathUtils.clamp((phys.z - checkpoint.zPos) * 0.03, -1, 1);
            if (activePoliceCheckpoint === checkpoint) animatePersonHail(checkpoint.officer, now / 1000, look);
            else animatePersonIdle(checkpoint.officer, now / 1000, look);
          }
        });
        if (pedestrianInRoad) {
          isThrottle = false;
          isBrake = Math.abs(phys.vForward) > 0.65;
        }

        // A high blood-alcohol level triggers a forced roadside sobriety check.
        if (!activePoliceCheckpoint && intoxication >= 55) {
          activePoliceCheckpoint = policeCheckpoints.find(
            (checkpoint) => Math.abs(phys.z - checkpoint.zPos) < 68 && now - checkpoint.lastControlAt > 45000
          ) ?? null;
          if (activePoliceCheckpoint) {
            activePoliceCheckpoint.lastControlAt = now;
            policeHoldTimer = 0;
            worldEventMessage = 'Contrôle de police : garez-vous, ne repartez pas.';
            worldEventType = 'police';
            worldEventTimer = 8;
          }
        }
        if (activePoliceCheckpoint) {
          isThrottle = false;
          isBrake = Math.abs(phys.vForward) > 0.7;
          worldEventMessage = 'Contrôle de police : immobilisez le taxibe.';
          worldEventType = 'police';
          worldEventTimer = 1.1;
          if (Math.abs(phys.vForward) <= 0.7) {
            phys.vForward = 0;
            phys.vLateral = 0;
            policeHoldTimer += dt;
            if (policeHoldTimer >= 4.5) {
              const fine = 1200;
              ariaryEarned = Math.max(0, ariaryEarned - fine);
              intoxication = Math.min(intoxication, 10);
              stress = Math.min(100, stress + 14);
              worldEventMessage = `Contrôle terminé : vous êtes sobre. Amende ${fine.toLocaleString('fr-FR')} Ar.`;
              worldEventType = 'police';
              worldEventTimer = 6;
              activePoliceCheckpoint = null;
              policeHoldTimer = 0;
            } else {
              worldEventMessage = `Contrôle d’alcoolémie en cours… ${Math.ceil(4.5 - policeHoldTimer)} s`;
              worldEventType = 'police';
              worldEventTimer = 1;
            }
          }
        }

        let totalYaw = 0;
        let activeRoadYaw = 0;
        let activeRoadPitch = 0;

        if (!uTurnActive) {
          // Normal 4-wheel vehicle physics
          const stepRes = stepVehiclePhysics(
            phys,
            {
              throttle: isThrottle,
              brake: isBrake,
              left: isLeft,
              right: isRight,
              handbrake: isHandbrake
            },
            vehicle,
            line,
            road,
            potholes,
            passengersOnBoard,
            taxibe.wheelBase,
            taxibe.trackWidth,
            taxibe.wheelRadius,
            dt,
            now
          );

          soundEngine.updateEngineHum(phys.rpm, isThrottle, false);

          if (stepRes.hitLavakaSeverity > 0) {
            soundEngine.playLavakaHit();
            receveurMessage =
              'Tandremo ny Lavaka Ra-Chauffeur ! Doucement sur les amortisseurs !';
            receveurMood = 'warn';
          } else if (stepRes.hitCurb) {
            soundEngine.playLavakaHit();
          }

          // Trigger smooth Terminus U-Turn instead of teleporting across the map
          if (phys.routeDir === 1 && phys.z >= routeLength - 12) {
            uTurnActive = true;
            uTurnProgress = 0;
            uTurnStartDir = 1;
            uTurnAnchorZ = Math.min(routeLength - 8, phys.z);
            uTurnStartLane = phys.laneOffset;
            uTurnTargetLane = 2.6;
            activeStopIdForCycle = '';
          } else if (phys.routeDir === -1 && phys.z <= 12) {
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
            routeLength - 2
          );
          phys.vForward = 3.4;
          phys.vLateral = 0;
          phys.steerAngle = 0.42;
          phys.rpm = THREE.MathUtils.lerp(phys.rpm, 1550, dt * 6);
          phys.wheelSpin += (3.4 / taxibe.wheelRadius) * dt;
          phys.chassisPitch = THREE.MathUtils.lerp(phys.chassisPitch, 0, dt * 8);
          phys.chassisRoll = THREE.MathUtils.lerp(phys.chassisRoll, -0.04, dt * 8);

          soundEngine.updateEngineHum(phys.rpm, true, false);

          const slopeX = road.getRoadSlopeX(phys.z);
          const startRoadYaw =
            uTurnStartDir === 1 ? Math.atan2(slopeX, 1) : Math.atan2(-slopeX, -1);
          activeRoadYaw = startRoadYaw + theta;
          totalYaw = activeRoadYaw;

          const yBack = road.getRoadY(phys.z - 1.5 * uTurnStartDir);
          const yFront = road.getRoadY(phys.z + 1.5 * uTurnStartDir);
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
            receveurMood = 'go';
            soundEngine.playKapokaRoa();
          }
        }

        // Besoins et interactions cockpit : actions disponibles même pendant la conduite.
        thirst = Math.min(100, thirst + dt * 0.12);
        stress = Math.min(100, stress + dt * (phys.vForward > 12 ? 0.16 : 0.035));
        intoxication = Math.max(0, intoxication - dt * 0.22);
        const requestedAction = pendingCockpitActionRef.current;
        pendingCockpitActionRef.current = null;
        if (requestedAction) {
          if (cameraModeRef.current !== 'cockpit') {
            cameraModeRef.current = 'cockpit';
            onRequestCockpitRef.current?.();
          }
          if (requestedAction === 'beer' || requestedAction === 'toka') {
            const isToka = requestedAction === 'toka';
            thirst = Math.max(0, thirst - (isToka ? 23 : 34));
            stress = Math.max(0, stress - (isToka ? 13 : 8));
            intoxication = Math.min(100, intoxication + (isToka ? 48 : 19));
            activeCockpitItem = requestedAction;
            actionDuration = COCKPIT_ACTION_TIME;
            cockpitMessage = isToka
              ? 'Toka gasy : gorgée prise. L’ivresse monte plus vite.'
              : 'Bière : gorgée prise. La soif diminue.';
          } else if (cigaretteCount <= 0) {
            cockpitMessage = 'Paquet vide : il ne reste plus de cigarettes gasy.';
          } else {
            cigaretteCount -= 1;
            stress = Math.max(0, stress - 17);
            activeCockpitItem = 'cigarette';
            actionDuration = COCKPIT_ACTION_TIME;
            cockpitMessage = `Cigarette gasy allumée • ${cigaretteCount} restante(s).`;
          }
        }
        actionDuration = Math.max(0, actionDuration - dt);
        if (actionDuration === 0) activeCockpitItem = null;
        const drinking = activeCockpitItem === 'beer' || activeCockpitItem === 'toka';
        const smoking = activeCockpitItem === 'cigarette';
        taxibe.heldBeer.visible = activeCockpitItem === 'beer';
        taxibe.heldToka.visible = activeCockpitItem === 'toka';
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
        const rY = road.getRoadY(phys.z);

        // L’ivresse fait légèrement tanguer et zigzaguer le véhicule.
        const drunkK = intoxication / 100;
        const drunkLateral = Math.sin(now * 0.0011) * drunkK * 0.22;
        const drunkYaw = Math.sin(now * 0.00087 + 0.5) * drunkK * 0.045;
        taxibe.root.position.set(rX + phys.laneOffset + drunkLateral, rY + 0.04, phys.z);
        taxibe.root.rotation.order = 'YXZ';
        taxibe.root.rotation.y = totalYaw + drunkYaw;
        taxibe.root.rotation.x = activeRoadPitch;

        // Sprung chassis pitch, roll, heave
        taxibe.chassis.position.y = phys.chassisHeave;
        taxibe.chassis.rotation.x = phys.chassisPitch;
        taxibe.chassis.rotation.z =
          phys.chassisRoll + Math.sin(now * 0.0012) * (intoxication / 100) * 0.055;

        // Rotate 3D Steering Wheel inside cockpit
        taxibe.steeringWheel.rotation.z = -phys.steerAngle * 3.8;

        // Show visible 3D passengers seated inside the bus
        for (let sp = 0; sp < taxibe.seatedPassengers.length; sp++) {
          taxibe.seatedPassengers[sp].visible = sp < passengersOnBoard;
        }

        // Brake & Reverse lights
        const brakingActive = isBrake && !phys.isReversing && phys.vForward > 0.3;
        taxibe.brakeLightMat.emissive.setHex(brakingActive ? 0xff1e1e : 0x450a0a);
        taxibe.brakeLightMat.emissiveIntensity = brakingActive ? 1.8 : 0.35;
        taxibe.reverseLightMat.emissive.setHex(phys.isReversing ? 0xffffff : 0x000000);
        taxibe.reverseLightMat.emissiveIntensity = phys.isReversing ? 1.5 : 0.0;

        // Ackermann Front Steering & 4-Wheel Rotation + Independent Wheel Travel
        taxibe.frontSteerPivots[0].rotation.y = phys.steerAngle * 1.04;
        taxibe.frontSteerPivots[1].rotation.y = phys.steerAngle * 0.96;
        for (let w = 0; w < 4; w++) {
          taxibe.wheelMeshes[w].rotation.x = phys.wheelSpin;
          taxibe.wheelMeshes[w].position.y = phys.wheelTravel[w];
        }

        // Update particles
        exhaustWorldPos.copy(taxibe.exhaustLocalPos);
        taxibe.chassis.localToWorld(exhaustWorldPos);
        particles.update(
          dt,
          exhaustWorldPos,
          isThrottle || phys.rpm > 2000,
          Math.abs(phys.vForward),
          phys.surfaceType === 'laterite' || phys.isDrifting,
          taxibe.root.position,
          line.hasJacarandas
        );

        clouds.position.x = Math.sin(now * 0.00008) * 18;
        overhaul.update(dt, phys.z);
        worldUpdate(phys.z);
        cityUpdate?.(phys.z);

        // --- INTELLIGENT TRAFFIC (IDM, DÉPASSEMENTS AVEC CLIGNOTANT, FREINAGE PROGRESSIF, COLLISIONS) ---
        const playerMass = 2350 + passengersOnBoard * 72;
        const playerSpeedSigned =
          (uTurnActive ? 0 : phys.vForward) * (phys.routeDir === 1 ? 1 : -1);
        const blinkOn = Math.sin(now * 0.0095) > 0;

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
          if (!uTurnActive) {
            const rel = (phys.z - car.zPos) * car.dir;
            if (phys.routeDir !== car.dir && rel > -6 && rel < dist) return false;
            if (Math.abs(phys.laneOffset - oppLane) < 2 && rel > -12 && rel < 30) return false;
          }
          return true;
        };

        for (let i = 0; i < trafficCars.length; i++) {
          const car = trafficCars[i];
          const rig = car.rig;
          const v = car.currentSpeed;

          // 1. Obstacle devant dans ma voie (même sens → vitesse du meneur ; en face → obstacle fixe)
          let gap = Infinity;
          let leadSpeed = car.baseSpeed;
          let lead: TrafficCar | 'player' | null = null;
          for (let j = 0; j < trafficCars.length; j++) {
            if (i === j) continue;
            const other = trafficCars[j];
            if (Math.abs(other.laneX - car.laneX) > car.halfWidth + other.halfWidth + 0.25) continue;
            const dzAhead = (other.zPos - car.zPos) * car.dir;
            if (dzAhead <= 0) continue;
            const g = dzAhead - (car.length + other.length) * 0.5;
            if (g < gap) {
              gap = g;
              leadSpeed = other.dir === car.dir ? other.currentSpeed : 0;
              lead = other;
            }
          }
          // le taxibe du joueur (y compris arrêté à un arrêt : la file s'arrête derrière lui)
          if (!uTurnActive && Math.abs(phys.laneOffset - car.laneX) < car.halfWidth + BUS_HALF_WIDTH + 0.25) {
            const dzP = (phys.z - car.zPos) * car.dir;
            if (dzP > 0) {
              const g = dzP - (car.length * 0.5 + BUS_HALF_LEN);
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
            const tgtHalf = tgt === 'player' ? BUS_HALF_LEN : tgt ? tgt.length * 0.5 : 0;
            const passed = (tgtZ - car.zPos) * car.dir < -(tgtHalf + car.length * 0.5 + 5);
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

          let desiredLane = car.baseLaneX;
          if (car.overtake === 'pass') {
            desiredLane = car.dir === 1 ? 3.05 : -3.05;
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
          const aMax = rig.type === 'sarety' ? 0.35 : rig.type === 'scooter' ? 2.2 : rig.mass > 1500 ? 1.15 : 1.6;
          let v0 = car.baseSpeed * (car.overtake === 'pass' ? 1.3 : 1);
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
            const sStar = 2.2 + Math.max(0, v * 1.2 + (v * dv) / (2 * Math.sqrt(aMax * 2.8)));
            acc -= aMax * Math.pow(sStar / Math.max(0.3, gap), 2);
          }
          acc = THREE.MathUtils.clamp(acc, -9, aMax);
          car.accel = THREE.MathUtils.lerp(car.accel, acc, Math.min(1, dt * 8));
          car.currentSpeed = Math.max(0, v + acc * dt);
          if (gap < 0.5) car.currentSpeed = Math.min(car.currentSpeed, leadSpeed * 0.5);

          // 4. Déplacement latéral (vitesse latérale bornée) + cap de braquage associé
          const prevLane = car.laneX;
          const maxLat = (rig.type === 'sarety' ? 0.5 : 1.8) * dt;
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

          const distToPlayer = Math.abs(car.zPos - phys.z);
          rig.root.visible = distToPlayer < 430;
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

          // Feux stop (freinage progressif ou arrêt en file) et clignotants
          const braking = car.accel < -0.6 || (car.currentSpeed < 0.25 && gap < 14);
          rig.brakeMat.emissiveIntensity = braking ? 2.6 : isGolden ? 0.9 : 0.1;
          rig.blinkLeft.emissiveIntensity = car.blink === 1 && blinkOn ? 2.4 : 0;
          rig.blinkRight.emissiveIntensity = car.blink === -1 && blinkOn ? 2.4 : 0;

          // Impulse collision check
          const dz = phys.z - car.zPos;
          const dx = phys.laneOffset - car.laneX;
          const halfLenSum = car.length * 0.5 + BUS_HALF_LEN;
          const halfWidthSum = car.halfWidth + BUS_HALF_WIDTH;

          if (
            !uTurnActive &&
            Math.abs(dz) < halfLenSum &&
            Math.abs(dx) < halfWidthSum &&
            now - car.lastHitTime > 1400
          ) {
            car.lastHitTime = now;
            const carVelSigned = car.dir * car.currentSpeed;
            const relV = (playerSpeedSigned - carVelSigned) * phys.routeDir;
            const restitution = 0.35;
            const impulseFactor = ((1 + restitution) * car.mass) / (playerMass + car.mass);

            phys.vForward -= relV * impulseFactor * 0.85;
            const pushSide = Math.sign(dx || 1) * phys.routeDir;
            phys.vLateral += pushSide * 3.2;
            phys.yawRate += pushSide * 0.55;

            phys.cornerVel[0] += 2.6;
            phys.cornerVel[1] += 2.6;
            const impactKmh = Math.abs(relV) * 3.6;
            phys.suspensionHealth = Math.max(0, phys.suspensionHealth - Math.min(28, 9 + impactKmh * 0.24));
            phys.fuelPercent = Math.max(0, phys.fuelPercent - Math.min(3, 0.8 + impactKmh * 0.025));

            car.zPos = THREE.MathUtils.clamp(
              car.zPos - Math.sign(dz || 1) * 5.2,
              18,
              routeLength - 18
            );
            car.currentSpeed *= 0.3;

            soundEngine.playLavakaHit();
            if (now - lastAccidentAt > 1800) {
              lastAccidentAt = now;
              const repairCost = Math.min(2200, Math.round(350 + impactKmh * 32));
              ariaryEarned = Math.max(0, ariaryEarned - repairCost);
              phys.vForward *= impactKmh > 25 ? 0.28 : 0.62;
              stress = Math.min(100, stress + 18);
              worldEventMessage = `ACCIDENT — choc à ${Math.round(impactKmh)} km/h. Dégâts au taxibe, réparation : ${repairCost.toLocaleString('fr-FR')} Ar.`;
              worldEventType = 'accident';
              worldEventTimer = 6;
              receveurMessage = 'Loza e! Accident ! Ralentis et garde tes distances !';
            }
            receveurMood = 'warn';
          }
        }

        // --- BUS STOPS & ANIMATED ALIGHTING / BOARDING (CURBSIDE FOR CURRENT DIRECTION) ---
        let activeStop: StopVisual | null = null;
        let nextStop = stopVisuals[0];
        let minAheadDist = Infinity;

        const tSec = now / 1000;
        for (let s = 0; s < stopVisuals.length; s++) {
          const sv = stopVisuals[s];
          const dzStop = Math.abs(sv.zPos - phys.z);
          stopCrowds[s].visible = dzStop < 190;
          if (!sv.boardedThisLap && activeStopIdForCycle !== sv.stopId && dzStop < PERSON_ANIM_RADIUS) {
            // attente : transfert de poids, tête tournée vers le taxibe ; main levée quand il arrive (< 45 m)
            const approaching = (sv.zPos - phys.z) * phys.routeDir > -4 && dzStop < 45 && !uTurnActive;
            sv.waitingRigs.forEach((rig, idx) => {
              if (!rig.group.visible) return;
              const toBus = Math.atan2(taxibe.root.position.x - rig.group.position.x, taxibe.root.position.z - rig.group.position.z);
              const look = THREE.MathUtils.euclideanModulo(toBus - rig.group.rotation.y + Math.PI, Math.PI * 2) - Math.PI;
              if (approaching && idx % 3 !== 2) animatePersonHail(rig, tSec + idx * 0.37, look);
              else animatePersonIdle(rig, tSec + idx * 1.7, look);
            });
          }

          // Directional distance ahead along current leg
          let distAhead = (sv.zPos - phys.z) * phys.routeDir;
          if (distAhead < -15) {
            distAhead =
              phys.routeDir === 1
                ? routeLength - phys.z + (routeLength - sv.zPos)
                : phys.z + sv.zPos;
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
          if (!uTurnActive && Math.abs(phys.z - sv.zPos) < 12.0 && onRightCurbside) {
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
        const followYaw = uTurnActive ? totalYaw : activeRoadYaw + phys.headingRel * 0.85;

        const targetNear = mode === 'cockpit' ? 0.05 : 0.35;
        const targetFov = mode === 'cockpit' ? 66 : 58 + Math.min(8, (currentKmh / 90) * 8);
        if (Math.abs(camera.fov - targetFov) > 0.1 || Math.abs(camera.near - targetNear) > 0.001) {
          camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, dt * 5);
          camera.near = targetNear;
          camera.updateProjectionMatrix();
        }

        // Initialisation immédiate si la caméra vient de spawner à (0,0,0) ou change de mode
        const camNeedSnap =
          camera.position.lengthSq() < 1 || camera.userData.lastMode !== mode;
        camera.userData.lastMode = mode;

        if (mode === 'chase') {
          const camDist = 10.6;
          // Suivi de la pente de la route pour toujours voir au-dessus de la galerie et des vélos
          const slopeOffsetY = Math.sin(activeRoadPitch) * 3.2;
          const camTargetPos = new THREE.Vector3(
            pPos.x - Math.sin(followYaw) * camDist,
            pPos.y + 4.75 + slopeOffsetY + phys.chassisHeave * 0.3,
            pPos.z - Math.cos(followYaw) * camDist
          );

          if (camNeedSnap) {
            camera.position.copy(camTargetPos);
          } else {
            const smoothFactor = 1 - Math.exp(-11 * dt);
            camera.position.lerp(camTargetPos, smoothFactor);
          }

          camera.lookAt(
            pPos.x + Math.sin(followYaw) * 15,
            pPos.y + 2.15 - Math.sin(activeRoadPitch) * 12,
            pPos.z + Math.cos(followYaw) * 15
          );
        } else if (mode === 'cockpit') {
          // Positionnée au niveau des yeux du chauffeur (devant le mesh du conducteur)
          const driverEyeLocal = taxibe.driverEyeLocal.clone();
          taxibe.chassis.localToWorld(driverEyeLocal);
          camera.position.copy(driverEyeLocal);
          const camDrunk = intoxication / 100;
          if (intoxication > 3) {
            // Flottement de la caméra (vision qui tangue) dès les premières gorgées.
            camera.position.x += Math.sin(now * 0.0016) * camDrunk * 0.16;
            camera.position.y += Math.cos(now * 0.0011) * camDrunk * 0.12;
            camera.position.z += Math.sin(now * 0.0009 + 1.3) * camDrunk * 0.08;
          }

          const lookTarget = new THREE.Vector3(
            0.42 + phys.steerAngle * 6 + Math.sin(now * 0.0019) * camDrunk * 0.35,
            1.82 + phys.chassisPitch * 5 + headDrinkTilt * 2.8 + Math.cos(now * 0.0014) * camDrunk * 0.25,
            28
          );
          taxibe.chassis.localToWorld(lookTarget);
          camera.lookAt(lookTarget);
          // Roulis & tangage appliqués APRÈS le lookAt (sinon ils sont écrasés).
          camera.rotation.z += Math.sin(now * 0.0011) * camDrunk * 0.17;
          camera.rotation.x += Math.sin(now * 0.0007 + 0.6) * camDrunk * 0.05;
        } else {
          // Vue drone orientée selon la courbe de la route
          const dronePos = new THREE.Vector3(
            pPos.x - Math.sin(followYaw) * 19,
            pPos.y + 21,
            pPos.z - Math.cos(followYaw) * 19
          );
          if (camNeedSnap) {
            camera.position.copy(dronePos);
          } else {
            camera.position.lerp(dronePos, 1 - Math.exp(-6 * dt));
          }
          camera.lookAt(
            pPos.x + Math.sin(followYaw) * 14,
            pPos.y + 1.4,
            pPos.z + Math.cos(followYaw) * 14
          );
        }

        // Keep SkyDome, Sun & Shadow Frustum centered on player
        skyDome.position.copy(pPos);
        mountainsFar.position.set(pPos.x, pPos.y * 0.6, pPos.z);
        mountainsNear.position.set(pPos.x, pPos.y * 0.6, pPos.z);
        // Frustum d'ombre dynamique : centré un peu devant le joueur, texels alignés (pas de scintillement)
        shadowCenter.set(pPos.x, pPos.y, pPos.z + 16 * phys.routeDir);
        const texel = (2 * d) / dirLight.shadow.mapSize.width;
        shadowCenter.x = Math.round(shadowCenter.x / texel) * texel;
        shadowCenter.z = Math.round(shadowCenter.z / texel) * texel;
        dirLight.position.copy(shadowCenter).add(sunOffset);
        dirLight.target.position.copy(shadowCenter);
        dirLight.target.updateMatrixWorld();
        rimLight.position.copy(pPos).addScaledVector(sunOffset, -1).setY(pPos.y + 40);
        rimLight.target.position.copy(pPos);
        rimLight.target.updateMatrixWorld();
        // disque solaire dans la direction réelle de la lumière
        sunMesh.position.copy(pPos).addScaledVector(sunDir, 420);

        // --- DISPATCH TELEMETRY TO REACT HUD ---
        hudAccumulator += dt;
        if (hudAccumulator >= 0.065) {
          hudAccumulator = 0;
          const legDistance =
            phys.routeDir === 1 ? Math.round(phys.z) : Math.round(routeLength - phys.z);
          onTelemetryRef.current({
            speedKmh: Math.round(currentKmh),
            distanceMeters: Math.max(0, legDistance),
            lapCount,
            passengersOnBoard,
            maxCapacity: vehicle.capacity,
            ariaryEarned,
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
            roadGradePercent: phys.roadGradePercent,
            surfaceType: phys.surfaceType,
            isDrifting: phys.isDrifting,
            routeLengthMeters: Math.round(routeLength),
            thirst: Math.round(thirst),
            stress: Math.round(stress),
            intoxication: Math.round(intoxication),
            cigaretteCount,
            cockpitMessage,
            worldEventMessage,
            worldEventType
          });
        }
      } else {
        soundEngine.stopEngineHum();
      }

      renderer.render(scene, camera);
    };

    animFrameId = requestAnimationFrame(animate);

    const handleResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / Math.max(1, container.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      cancelAnimationFrame(animFrameId);
      soundEngine.stopEngineHum();
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('resize', handleResize);
      envRT.dispose();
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
