import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { TaxibeLine, TaxibeVehicleSpec } from '../data/madagascarData';
import { soundEngine } from '../utils/soundEffects';
import {
  buildMalagasyTaxibe,
  buildMalagasyTrafficVehicle,
  setGauges,
  type TaxibeModelRig
} from '../engine/malagasyBusModels';
import {
  animatePersonWalk,
  animateZebuWalk,
  createArticulatedPerson,
  createZebu,
  resetPersonPose
} from '../engine/malagasyCharacters';
import { ALIGHT_SECONDS, STOP_SECONDS, closeExchange, openExchange, showExchange, type Exchange } from '../engine/boarding';
import { shiftGear } from '../engine/drivetrain';
import { buildFuelStation } from '../engine/fuelStation';
import { padReader } from '../engine/gamepad';
import { newPerson, settle, type Person } from '../engine/people';
import {
  DRUNK,
  FUEL_PRICE,
  atFault,
  bill,
  fine,
  impact,
  knockDown,
  leads,
  nearest,
  newChase,
  stepChase,
  type Chase
} from '../engine/roadEvents';
import { carRow, driveCar, followCar, hearCar, newCar, placeCar, type Bus, type Street, type TrafficCar } from '../engine/traffic';
import {
  createInitialPhysicsState,
  GearLabel,
  RoadQuery,
  stepVehiclePhysics
} from '../engine/vehiclePhysics';
import { buildMalagasyWorld, StopVisual } from '../engine/malagasyWorld';
import { getRouteFrame, isOpenLand } from '../engine/tanaGeo';
import { buildTanaCity, tanaCrossStreets, tanaLandmarkObstacles, tanaSkylineHills } from '../engine/tanaCity';
import { createCityStreamer, primeCityStreamer, type Obstacle } from '../engine/city/cityStreamer';
import { shapeRoad, clearRoadsideObjects, buildRoadOverhaul, crossingZs, fuelZs, policeZs } from '../engine/roadOverhaul';
import { buildGhostTaxibe, moveGhost, shortestAngle, type GhostTaxibe } from '../engine/ghostTaxibe';
import { MAX_PLAYERS, type LocalSnapshot, type PlayerSnapshot } from '../net/protocol';
import { readGraphicsQuality } from '../engine/graphicsQuality';
import { Atmosphere, createAtmosphereSettings, setGlow, sunDirection } from '../engine/render/atmosphere';
import { PostPipeline } from '../engine/render/postPipeline';
import { enhanceSurfaces } from '../engine/render/surfaceDetail';
import { PotholeFx } from '../engine/road/potholes';
import { CameraShake } from '../engine/road/cameraShake';
import {
  LANE_LIMIT,
  makeTermini,
  ringTrafficPath,
  roadTermini,
  terminusZoneAt,
  terminusZoneStart,
  withTermini,
  type RingPath,
  type Terminus
} from '../engine/terminus';
import { buildTerminusStations, shortName } from '../engine/terminusStation';
import { buildHillTown } from '../engine/city/hillTown';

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
  worldEventType: 'accident' | 'pedestrian' | 'police' | 'fuel' | null;
}

/** Minimal shape passed in from the multiplayer store. Key = player id. */
export interface RemotePlayer {
  id: string;
  name: string;
  color: string;
  snapshot: PlayerSnapshot;
}

interface TaxibeCanvas3DProps {
  line: TaxibeLine;
  vehicle: TaxibeVehicleSpec;
  cameraMode: CameraMode;
  timeOfDay: 'golden' | 'midday';
  isPaused: boolean;
  /** Menu ou garage ouvert : la caméra tourne autour du taxibe à l'arrêt */
  showroom: boolean;
  /** Compteur de réparations payées au garage */
  repairs: number;
  /** Départ (nouvel objet à chaque course) : place dans la file, et notre identifiant à plusieurs ('' en solo) */
  race: { slot: number; me: string };
  /** Heure commune à tous les joueurs (ms) */
  clock: () => number;
  /** Recette (montant positif), amende ou frais d'accident (négatif) */
  onEarn: (ariary: number) => void;
  /** Demi-tour fait au bout de la ligne */
  onTerminus: () => void;
  /** Klaxon demandé au clavier ou à la manette */
  onHorn: () => void;
  onCycleCamera: () => void;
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
  /** Remote players to render as ghost taxibes. Optional — undefined = solo. */
  remotePlayers?: RemotePlayer[];
  /** Pulse (ms timestamp) used to flash a remote player's horn feedback. */
  remoteHornPulse?: { id: string; at: number } | null;
  /** Called at ~10Hz with the local vehicle state, for the network layer. */
  onLocalSnapshot?: (snap: LocalSnapshot) => void;
}

interface PedestrianCrossing {
  zPos: number;
  /** Le piéton ; sur la RN7, le berger et ses bêtes. (x, z) : place dans le groupe, face au trottoir d'en face */
  walkers: (Person & { x: number; z: number })[];
  direction: 1 | -1;
  /** 0 : ils attendent ; 1 : ils sont sur l'autre trottoir */
  progress: number;
  walking: boolean;
}

interface PoliceCheckpoint {
  zPos: number;
  car: THREE.Group;
  lightBar: THREE.Group;
  officer: Person;
  lastControlAt: number;
}

/** Obstacle fixe du trottoir ; post : c'est la voiture de police garée, absente quand elle poursuit quelqu'un */
type Solid = Obstacle & { post?: PoliceCheckpoint };

const ROUTE_LENGTH = 2400;
/** Position du taxibe au début du trajet (m) */
const START_Z = 40;
/** Écart entre deux taxibe au départ d'une course à plusieurs (m) */
const GRID_GAP = 10;
/** Demi-largeur et demi-longueur d'un taxibe (m) */
const HALF_W = 1.05;
const HALF_L = 2.85;

export const TaxibeCanvas3D: React.FC<TaxibeCanvas3DProps> = ({
  line,
  vehicle,
  cameraMode,
  timeOfDay,
  isPaused,
  showroom,
  repairs,
  race,
  clock,
  onEarn,
  onTerminus,
  onHorn,
  onCycleCamera,
  touchControls,
  hornTrigger,
  cockpitAction,
  onRequestCockpitMode,
  onTelemetryUpdate,
  remotePlayers,
  remoteHornPulse,
  onLocalSnapshot
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);

  const cameraModeRef = useRef<CameraMode>(cameraMode);
  cameraModeRef.current = cameraMode;

  const isPausedRef = useRef<boolean>(isPaused);
  isPausedRef.current = isPaused;

  const showroomRef = useRef(showroom);
  showroomRef.current = showroom;

  const onEarnRef = useRef(onEarn);
  onEarnRef.current = onEarn;
  const onTerminusRef = useRef(onTerminus);
  onTerminusRef.current = onTerminus;
  const onHornRef = useRef(onHorn);
  onHornRef.current = onHorn;
  const onCycleCameraRef = useRef(onCycleCamera);
  onCycleCameraRef.current = onCycleCamera;

  // Lumière, véhicule et réparations changent en route, sans reconstruire le monde ni perdre le trajet
  const vehicleRef = useRef(vehicle);
  vehicleRef.current = vehicle;
  const timeOfDayRef = useRef(timeOfDay);
  timeOfDayRef.current = timeOfDay;
  const liveRef = useRef<{ setVehicle(): void; setLight(): void; repair(): void; start(race: TaxibeCanvas3DProps['race']): void } | null>(null);

  const touchControlsRef = useRef(touchControls);
  touchControlsRef.current = touchControls;

  const onTelemetryRef = useRef(onTelemetryUpdate);
  onTelemetryRef.current = onTelemetryUpdate;

  const onRequestCockpitRef = useRef(onRequestCockpitMode);
  onRequestCockpitRef.current = onRequestCockpitMode;

  // Multiplayer refs — kept out of the effect's deps so remote data can
  // change frame-to-frame without tearing down the Three.js scene.
  const remotePlayersRef = useRef<RemotePlayer[]>(remotePlayers ?? []);
  remotePlayersRef.current = remotePlayers ?? [];
  const onLocalSnapshotRef = useRef(onLocalSnapshot);
  onLocalSnapshotRef.current = onLocalSnapshot;
  const remoteHornPulseRef = useRef(remoteHornPulse ?? null);
  remoteHornPulseRef.current = remoteHornPulse ?? null;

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

    // --- 1. SCENE, ATMOSPHERE & RENDERER ---
    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(
      62,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.35,
      650
    );

    // --- Graphics quality profile (read once at mount) ---
    const quality = readGraphicsQuality();
    const dprCap = quality.tier === 'ultra' ? 2 : quality.tier === 'high' ? 1.75 : quality.tier === 'medium' ? 1.35 : 1;
    const shadowMapSize = quality.tier === 'ultra' ? 4096 : quality.tier === 'high' ? 2048 : quality.tier === 'medium' ? 1024 : 512;
    const shadowsOn = quality.tier !== 'low';
    const shadowCamSide = quality.tier === 'ultra' ? 110 : quality.tier === 'high' ? 90 : 70;
    camera.far = quality.drawDistance;
    camera.updateProjectionMatrix();

    // L'anticrénelage (MSAA ×4) est fait dans la PostPipeline, pas sur le canvas
    const renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false
    });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, dprCap));
    renderer.shadowMap.enabled = shadowsOn;
    // Ombres PCF : douces depuis r182 (PCFSoftShadowMap n'est plus qu'un alias déprécié)
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // CRITICAL: PBR correct output. Without this, all colors render dark/gamma-wrong in r152+.
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // Post-traitement HDR (AO, bloom, brume, ACES, étalonnage) ; null en « low » → rendu direct
    const post = PostPipeline.create(renderer, scene, camera, { tier: quality.tier });

    // --- 2. HIGHLAND LIGHTING, SKY & SUN ---
    const sunDir = new THREE.Vector3();

    // Plus de lumière ambiante uniforme : le remplissage vient du ciel (IBL) + rebond du sol
    const ambientLight = new THREE.AmbientLight(0xffffff, 0);
    scene.add(ambientLight);
    const hemiLight = new THREE.HemisphereLight();
    scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight();
    dirLight.castShadow = shadowsOn;
    dirLight.shadow.mapSize.width = shadowMapSize;
    dirLight.shadow.mapSize.height = shadowMapSize;
    dirLight.shadow.camera.near = 10;
    dirLight.shadow.camera.far = 330;
    dirLight.shadow.bias = -0.0004;
    dirLight.shadow.normalBias = 0.03;
    const d = shadowCamSide;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    scene.add(dirLight);

    // Ciel physique + IBL généré depuis ce ciel + brume/étalonnage cohérents
    const atmosphere = new Atmosphere(renderer, scene, {
      tier: quality.tier,
      sceneFog: !post,
      exposureBoost: quality.postExposureBoost
    });
    const setLight = () => {
      const isGolden = timeOfDayRef.current === 'golden';
      // Soleil haut l'après-midi ; au couchant, bas et de trois-quarts face (ombres longues, contre-jour)
      sunDir.copy(isGolden ? sunDirection(38, 13) : new THREE.Vector3(60, 90, -40).normalize());
      atmosphere.apply(
        createAtmosphereSettings(isGolden ? 'golden' : 'day', sunDir, {
          fogDensity: isGolden ? 0.0023 : 0.0022,
          fogFalloff: 0.01
        }),
        { sun: dirLight, hemi: hemiLight, ambient: ambientLight }
      );
      setGlow(scene, isGolden);
    };
    post?.setAtmosphere(atmosphere, quality.postExposureBoost);
    const skyDome = atmosphere.sky;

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
    // Au bout de la ligne, la route file tout droit jusqu'au rond-point de la gare routière
    if (routeFrame && shapedFlag && !shapedFlag.shaped) {
      routeFrame.road = withTermini(
        shapeRoad(routeFrame.road, line, routeFrame.totalLength),
        routeFrame.totalLength
      );
      shapedFlag.shaped = true;
    }
    const road: RoadQuery = routeFrame ? routeFrame.road : withTermini(legacyRoad, ROUTE_LENGTH);
    const routeLength = routeFrame ? routeFrame.totalLength : ROUTE_LENGTH;
    const termini = roadTermini(road) ?? makeTermini(road, routeLength);
    // Trajet des voitures au rond-point de chaque gare ([départ, arrivée] comme termini)
    const ringPaths: RingPath[] = termini.map((t) => ringTrafficPath(t));
    // Tunnel d'Ambohijatovo (ligne 119) : 1 sous la voûte, 0 à 40 m des portails — la vue
    // drone y descend au niveau d'une caméra de poursuite (sinon la colline cache le taxibe)
    const tunnelSpan: readonly [number, number] | null =
      line.id !== 'ligne-119'
        ? null
        : routeFrame
          ? routeFrame.sectors.tunnelEnd > routeFrame.sectors.tunnelStart
            ? [routeFrame.sectors.tunnelStart, routeFrame.sectors.tunnelEnd]
            : null
          : [760, 825];
    const tunnelCover = (z: number) =>
      tunnelSpan
        ? THREE.MathUtils.smoothstep(z, tunnelSpan[0] - 46, tunnelSpan[0] - 6) *
          (1 - THREE.MathUtils.smoothstep(z, tunnelSpan[1] + 6, tunnelSpan[1] + 46))
        : 0;
    // On peut monter sur le trottoir, jusqu'aux façades, sauf sous le tunnel et à l'entrée des gares
    const laneLimit = (z: number) => {
      const station = Math.min(...termini.map((t) => Math.abs(z - terminusZoneStart(t))));
      return LANE_LIMIT + 2.3 * Math.min(1 - tunnelCover(z), station / 25, 1);
    };

    // --- 4. BUILD MADAGASCAR SCENERY, LANDMARKS, STOPS & POTHOLES ---
    const world = buildMalagasyWorld(
      scene,
      line,
      road,
      routeLength,
      routeFrame ? { sectors: routeFrame.sectors, stopZ: routeFrame.stopZ } : undefined
    );
    const { stopVisuals, potholeField, particles } = world;
    const solids: Solid[] = world.solids;

    const cityObstacles: Obstacle[] = [];
    if (routeFrame) {
      const city = buildTanaCity(scene, line, routeFrame);
      clearRoadsideObjects(city, road);
      // Jacarandas (après dégagement de la chaussée) : les maisons laissent la place aux arbres
      const m4 = new THREE.Matrix4();
      city.traverse((o) => {
        const im = o as THREE.InstancedMesh;
        if (!im.isInstancedMesh || im.name !== 'jacarandaTrunk') return;
        for (let i = 0; i < im.count; i++) {
          im.getMatrixAt(i, m4);
          cityObstacles.push({ x: m4.elements[12], z: m4.elements[14], r: 3.6 });
        }
      });
      cityObstacles.push(...tanaLandmarkObstacles(line, routeFrame));
    }
    const crossStreets = routeFrame ? tanaCrossStreets(line, routeFrame) : [];
    const stopZs = stopVisuals.map((s) => s.zPos);
    const fuelStations = fuelZs(line, routeLength, stopZs, crossStreets, routeFrame?.sectors);
    for (const z of fuelStations) {
      const yaw = Math.atan2(road.getRoadSlopeX(z), 1);
      const pitch = Math.atan2(road.getRoadY(z + 4) - road.getRoadY(z - 4), 8);
      for (const side of [-1, 1]) {
        const station = buildFuelStation();
        station.position.set(road.getRoadX(z) + side * 8.2 * Math.cos(yaw), road.getRoadY(z), z - side * 8.2 * Math.sin(yaw));
        station.rotation.set(-side * pitch, side > 0 ? yaw : yaw + Math.PI, 0, 'YXZ');
        scene.add(station);
        cityObstacles.push({ x: road.getRoadX(z) + side * 13, z, r: 6 });
        // Pompes et poteaux de l'auvent
        for (const [lx, lz, r] of [[-0.3, 1.8, 0.5], [-0.3, -1.8, 0.5], [0.6, 3.6, 0.2], [0.6, -3.6, 0.2]]) {
          const p = station.localToWorld(new THREE.Vector3(lx, 0, lz));
          solids.push({ x: p.x, z: p.z, r });
        }
      }
    }
    const overhaul = buildRoadOverhaul(
      scene,
      line,
      road,
      routeLength,
      [...stopZs, ...fuelStations],
      routeFrame ? routeFrame.sectors : undefined,
      (x, z, r) => potholeField.isNear(x, z, r),
      crossStreets
    );
    for (const t of overhaul.trees) cityObstacles.push({ x: t.x, z: t.z, r: 2.4 });
    solids.push(...overhaul.solids);

    // Gares routières des deux terminus : rond-point de demi-tour, quai, gare, parking
    buildTerminusStations(scene, line, termini, { shadows: shadowsOn });

    // Maisons de Tana générées en flux autour du bus (rangées de rue + collines)
    const skylineHills = routeFrame ? tanaSkylineHills(routeFrame) : [];
    const cityStreamer = createCityStreamer(scene, line, road, routeLength, {
      frame: routeFrame ?? undefined,
      stopZs,
      maxAnisotropy: renderer.capabilities.getMaxAnisotropy(),
      shadows: shadowsOn,
      obstacles: cityObstacles,
      hills: skylineHills,
      crossStreets
    });
    // Au-delà des rangées de rue : les mille collines couvertes de maisons jusqu'à l'horizon
    if (routeFrame) {
      buildHillTown(scene, line, routeFrame, { hills: skylineHills, obstacles: cityObstacles, tier: quality.tier });
    }

    // --- 5. BUILD DENSE, INTELLIGENT MALAGASY TRAFFIC ---
    const trafficCars: TrafficCar[] = [];
    const trafficGroup = new THREE.Group();
    scene.add(trafficGroup);
    /** Voitures de la ligne : leur rang les désigne à plusieurs. Après elles viennent les voitures de police lancées. */
    let lineCars = 0;
    const spawnTraffic = (shared: boolean) => {
      trafficGroup.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      trafficGroup.clear();
      trafficCars.length = 0;
      // Densité modulée par le profil graphique (Low divise par deux le trafic), la même pour tous à plusieurs
      const densityBoost = Math.max(0.85, line.trafficDensity * 1.65) * (shared ? 0.7 : quality.trafficDensity);
      const numTraffic = Math.max(
        quality.tier === 'low' && !shared ? 10 : 18,
        Math.floor((routeLength / 2400) * 28 * densityBoost)
      );
      const trafficTypes: TrafficCar['type'][] = ['2cv', 'brousse', '4l', 'brousse', '2cv'];

      for (let t = 0; t < numTraffic; t++) {
        // Spread cars organically with slight clusters to simulate Tana congestion pockets
        const clusterOffset = Math.sin(t * 2.3) * 18;
        const zPos =
          (((t * (routeLength / numTraffic) + 95 + clusterOffset) % routeLength) + routeLength) %
          routeLength;
        const dir: 1 | -1 = t % 2 === 0 ? -1 : 1;
        // Voie libre sur toute la file de départ
        if (dir === 1 && zPos < START_Z + (MAX_PLAYERS + 1) * GRID_GAP) continue;
        const carType = trafficTypes[t % trafficTypes.length];
        // 31 à 51 km/h en ville, 36 à 59 vers l'aéroport, 42 à 68 sur la route nationale
        const flow = line.id === 'kofmad-rn7' ? 1.6 : line.id === 'ligne-d' ? 1.4 : 1.2;
        const baseSpeed =
          flow *
          (carType === 'brousse'
            ? 7.2 + (t % 3) * 1.1
            : carType === '4l'
              ? 8.5 + (t % 4) * 1.1
              : 7.8 + (t % 3) * 1.2);
        const mesh = buildMalagasyTrafficVehicle(carType, t + 1);
        trafficGroup.add(mesh);
        trafficCars.push(newCar(mesh, carType, zPos, dir, baseSpeed));
      }
      lineCars = trafficCars.length;
      enhanceSurfaces(trafficGroup, renderer, { tier: quality.tier });
    };

    // --- 6. BUILD PLAYER TAXIBE MODEL RIG ---
    let passengersOnBoard = 6;
    let spec = vehicleRef.current;
    let taxibe: TaxibeModelRig;
    // Position réelle des roues (repère du véhicule) pour le contact avec les nids-de-poule
    let wheelLocal: (readonly [number, number])[];
    const seatPassengers = () => taxibe.seatedPassengers.forEach((p, i) => (p.visible = i < passengersOnBoard));
    const mountTaxibe = () => {
      taxibe = buildMalagasyTaxibe(spec, line);
      scene.add(taxibe.root);
      wheelLocal = taxibe.wheelMeshes.map((wm) => {
        const pivot = wm.parent ?? wm;
        return [pivot.position.x, pivot.position.z] as const;
      });
    };
    mountTaxibe();
    const setVehicle = () => {
      const old = spec;
      spec = vehicleRef.current;
      if (spec.id === old.id && spec.stripeHex === old.stripeHex) return;
      const { root } = taxibe;
      scene.remove(root);
      root.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      mountTaxibe();
      taxibe.root.position.copy(root.position);
      taxibe.root.rotation.copy(root.rotation);
      enhanceSurfaces(taxibe.root, renderer, { tier: quality.tier });
      passengersOnBoard = Math.min(passengersOnBoard, spec.capacity + 2);
      seatPassengers();
    };
    // Gerbes de gravillons / d'eau boueuse et secousse de caméra au passage des trous
    const potholeFx = new PotholeFx();
    scene.add(potholeFx.group);
    const camShake = new CameraShake();
    const chaseCamBase = new THREE.Vector3();
    const impactPos = new THREE.Vector3();
    const impactFwd = new THREE.Vector3();
    let lastBigHitAt = -Infinity;

    // Animated pedestrians wait beside and cross at the marked road crossings.
    const pedestrianCrossings: PedestrianCrossing[] = crossingZs(routeLength).map((zPos, index) => {
      const walkers = [{ ...newPerson(createArticulatedPerson(31 + index, false)), x: 0, z: 0 }];
      if (line.id === 'kofmad-rn7' || isOpenLand(routeFrame?.sectors, zPos)) {
        [0x6f3a20, 0xb3a591].forEach((coat, i) =>
          walkers.push({ ...newPerson(createZebu(coat)), x: i ? 1.5 : -1.5, z: i ? -0.5 : 0.6 })
        );
      }
      for (const w of walkers) scene.add(w.obj);
      return { zPos, walkers, direction: index % 2 === 0 ? 1 : -1, progress: 0, walking: false };
    });

    const buildPoliceCar = () => {
      const car = new THREE.Group();
      const body = buildMalagasyTrafficVehicle('police', 0);
      const lightBar = new THREE.Group();
      const redLight = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 0.2), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
      const blueLight = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 0.2), new THREE.MeshBasicMaterial({ color: 0x3b82f6 }));
      redLight.position.x = -0.22;
      blueLight.position.x = 0.22;
      lightBar.add(redLight, blueLight);
      lightBar.position.set(0, 1.54, 0);
      car.add(body, lightBar);
      return { car, lightBar };
    };

    // Contrôles au bord de la route
    const policeCheckpoints: PoliceCheckpoint[] = policeZs(routeLength).map((zPos) => {
      const group = new THREE.Group();
      const { car, lightBar } = buildPoliceCar();
      car.position.y = 0.16;
      group.add(car);
      const coneMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.8 });
      [-4.0, -1.8, 1.8, 4.0].forEach((zOffset) => {
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.58, 8), coneMat);
        cone.position.set(3.8, 0.29, zOffset);
        group.add(cone);
      });
      const side = -1;
      group.position.set(road.getRoadX(zPos) + side * 8.2, road.getRoadY(zPos), zPos);
      group.rotation.set(
        -Math.atan2(road.getRoadY(zPos + 1) - road.getRoadY(zPos - 1), 2),
        Math.atan2(road.getRoadSlopeX(zPos), 1),
        0,
        'YXZ'
      );
      scene.add(group);
      const officer = newPerson(createArticulatedPerson(42, false, true), group.localToWorld(new THREE.Vector3(2.3, 0, 0.4)));
      scene.add(officer.obj);
      const post = { zPos, car, lightBar, officer, lastControlAt: -Infinity };
      for (const along of [-1.4, 0, 1.4]) {
        const p = group.localToWorld(new THREE.Vector3(0, 0, along));
        solids.push({ x: p.x, z: p.z, r: 0.85, post });
      }
      return post;
    });

    // Tous ceux qu'un taxibe peut renverser ; leur rang les désigne à plusieurs
    const people: Person[] = [
      ...pedestrianCrossings.flatMap((c) => c.walkers),
      ...policeCheckpoints.map((c) => c.officer),
      ...stopVisuals.flatMap((s) => [...s.waiting[1], ...s.waiting[-1]]),
      ...overhaul.crowd
    ];

    // --- 7. KEYBOARD INPUT LISTENERS ---
    const keys: Record<string, boolean> = {};
    const readGamepad = padReader();
    let lastHornAt = -Infinity;
    // Touche tenue : un coup de klaxon enchaîne l'autre, sans les empiler
    const honk = (at: number) => {
      if (at - lastHornAt <= 300) return;
      lastHornAt = at;
      onHornRef.current();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      // On écrit dans le chat : ce ne sont pas des commandes
      if (e.target instanceof HTMLInputElement) return;
      keys[e.code] = true;
      if (['Digit1', 'Digit2', 'Digit3', 'Numpad1', 'Numpad2', 'Numpad3'].includes(e.code)) {
        e.preventDefault();
        pendingCockpitActionRef.current =
          e.code === 'Digit1' || e.code === 'Numpad1'
            ? 'beer'
            : e.code === 'Digit2' || e.code === 'Numpad2'
              ? 'toka'
              : 'cigarette';
      }
      if (e.code === 'KeyH' || e.code === 'Space') {
        if (e.code === 'Space') e.preventDefault();
        honk(e.timeStamp);
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      keys[e.code] = false;
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    // --- 8. SIMULATION & PHYSICS STATE (demi-tour au rond-point des gares routières) ---
    const phys = createInitialPhysicsState(START_Z, -2.6);
    // Le nôtre d'abord, puis ceux des autres joueurs
    const me: Bus = { id: '', z: phys.z, lane: phys.laneOffset, x: 0, yaw: 0, v: 0, dir: 1 };
    const street: Street = { road, termini, ringPaths, cars: trafficCars, buses: [me], people: [] };
    const ghosts = new Map<string, GhostTaxibe>();
    // Outil de mise au point (dev uniquement, retiré du build) : téléporter le taxibe,
    // poser une caméra libre
    const debugCam = { on: false, pos: [0, 0, 0], look: [0, 0, 0] };
    if (import.meta.env.DEV) {
      (window as unknown as { __taxibeDebug?: unknown }).__taxibeDebug = {
        phys,
        routeLength,
        potholeField,
        road,
        get wheelLocal() {
          return wheelLocal;
        },
        camShake,
        potholeFx,
        debugCam,
        scene,
        THREE,
        stopZs,
        fuelStations,
        pedestrianCrossings,
        policeCheckpoints,
        sectors: routeFrame ? routeFrame.sectors : undefined,
        termini,
        trafficCars,
        people,
        solids,
        stopVisuals,
        ghosts,
        me
      };
    }
    const exhaustWorldPos = new THREE.Vector3();

    /** Place (côté, avant) d'un point dans le repère d'un taxibe, s'il est sous sa caisse élargie de r */
    const under = (b: Bus, x: number, z: number, r: number) => {
      const dx = x - b.x;
      const dz = z - b.z;
      const side = dx * Math.cos(b.yaw) - dz * Math.sin(b.yaw);
      const front = dx * Math.sin(b.yaw) + dz * Math.cos(b.yaw);
      return Math.abs(side) < HALF_W + r && Math.abs(front) < HALF_L + r ? { side, front } : null;
    };
    const reach = (p: Person) => (p.zebu ? 0.6 : 0.25);
    /** Remet `me` à la position de la physique */
    const locate = () => {
      me.z = phys.z;
      me.lane = phys.laneOffset;
      me.x = road.getRoadX(phys.z) + phys.laneOffset;
      me.v = phys.vForward;
      me.dir = phys.routeDir;
    };
    const massOf = (passengers: number) => 2350 + passengers * 72;

    let lapCount = 1;
    let exchange: Exchange | null = null;
    let doorSlideOffset = 0;
    let receveurMessage = `Vonona ny zotra ${line.number}! Mankany ${line.stops[line.stops.length - 1]?.name ?? line.stops[0].name
      } — Mandrosoa tompoko ô!`;
    let receveurMood: 'call' | 'board' | 'go' | 'warn' = 'call';
    let lastWhistleStopId = '';
    let thirst = 38;
    let stress = 32;
    let intoxication = 0;
    let cigaretteCount = 5;
    let cockpitMessage = 'Bokotra 1 / 2 / 3: misotro na mifoka, na dia mandeha aza ny fiara.';
    let worldEventMessage = '';
    let worldEventType: TelemetryState['worldEventType'] = null;
    let worldEventTimer = 0;
    let lastAccidentAt = -Infinity;
    let activePoliceCheckpoint: PoliceCheckpoint | null = null;
    let policeHoldTimer = 0;
    /** On roulait trop vite en arrivant au contrôle */
    let speeding = false;
    /** Accident grave ou personne renversée : le prochain contrôle nous arrête */
    let wanted = false;
    let chase: Chase | null = null;
    let sirenTimer = 0;
    /** Renversés coup sur coup : une seule facture affichée */
    let toll = { at: -Infinity, people: 0, zebus: 0, cost: 0 };
    let hitCount = 0;
    let myHits: { at: number; row: number[] }[] = [];
    /** Horloge des passants en solo : elle s'arrête en pause */
    let streetTime = 0;
    let fuelDue = 0;
    let emptyTimer = 0;
    let lowFuelWarned = false;
    const tell = (type: TelemetryState['worldEventType'], message: string, seconds: number) => {
      worldEventType = type;
      worldEventMessage = message;
      worldEventTimer = seconds;
    };
    const ar = (n: number) => `${n.toLocaleString('fr-FR')} Ar`;
    /** Amende due à la police après une fouille, et ce qu'elle nous reproche ; 0 : rien */
    const judge = (fled: boolean) => {
      const why = [intoxication >= DRUNK && 'mamo ianao', wanted && 'nahavita loza ianao', fled && 'nandositra ianao'];
      const due = fine(intoxication, wanted, fled);
      if (due > 0) {
        onEarnRef.current(-due);
        intoxication = Math.min(intoxication, 10);
        stress = Math.min(100, stress + (fled ? 25 : 14));
      }
      wanted = false;
      return due > 0 ? `Lamandy ${ar(due)}: ${why.filter(Boolean).join(', ')}.` : '';
    };

    /** Voiture de police lancée après chaque joueur qui fuit */
    const cruisers = new Map<string, { car: TrafficCar; from: PoliceCheckpoint; lightBar: THREE.Group; chasing: boolean }>();
    const dismissCruiser = (owner: string) => {
      const c = cruisers.get(owner);
      if (!c) return;
      scene.remove(c.car.mesh);
      trafficCars.splice(trafficCars.indexOf(c.car), 1);
      c.from.car.visible = true;
      cruisers.delete(owner);
    };
    const sendCruiser = (owner: string, from: PoliceCheckpoint, dir: 1 | -1) => {
      dismissCruiser(owner);
      const { car: mesh, lightBar } = buildPoliceCar();
      enhanceSurfaces(mesh, renderer, { tier: quality.tier });
      scene.add(mesh);
      from.car.visible = false;
      const car = newCar(mesh, '4l', from.zPos, dir, 13);
      car.mass = 900;
      car.laneX = -6;
      car.currentSpeed = 8;
      placeCar(car, road);
      trafficCars.push(car);
      const cruiser = { car, from, lightBar, chasing: true };
      cruisers.set(owner, cruiser);
      return cruiser;
    };
    const startChase = (from: PoliceCheckpoint) => {
      sendCruiser(me.id, from, phys.routeDir);
      chase = newChase();
      activePoliceCheckpoint = null;
    };

    // --- CHOCS ---
    /** Tôle froissée à la vitesse v (m/s) en impactPos : bruit, éclats, secousse, dégâts */
    const crash = (v: number, front: boolean) => {
      // Choc devant : le nez plonge ; derrière : il se lève
      for (const w of front ? [0, 1] : [2, 3]) phys.cornerVel[w] -= Math.min(2.8, v * 0.22);
      soundEngine.playCrash(v);
      camShake.kick(v * 0.55);
      for (let k = 0; k < Math.min(4, v / 3); k++) potholeFx.burst(impactPos, v * 0.5, false, impactFwd, v);
      phys.suspensionHealth = Math.max(0, phys.suspensionHealth - Math.min(28, v * 1.26));
      stress = Math.min(100, stress + Math.min(20, v * 1.44));
    };
    /** Contact de notre taxibe avec un véhicule (repère de la route) : chacun garde sa part de vitesse selon sa masse. round : au rond-point, simple distance */
    const collide = (
      o: { z: number; lane: number; vz: number; vx: number; yaw: number; length: number; wide: number; mass: number; round?: number },
      bounce = true
    ) => {
      const dz = phys.z - o.z;
      const dx = phys.laneOffset - o.lane;
      const along = Math.abs(Math.cos(o.yaw));
      const across = Math.abs(Math.sin(o.yaw));
      const penZ = 3.1 + along * o.length * 0.5 + across * o.wide - Math.abs(dz);
      const penX = 0.95 + along * o.wide + across * o.length * 0.5 - Math.abs(dx);
      if (o.round ? Math.hypot(dx, dz) >= o.round : penZ <= 0 || penX <= 0) return null;
      const fromSide = !o.round && penX < penZ;
      const s = Math.sign(fromSide ? dx : dz) || 1;
      const sinH = Math.sin(phys.headingRel);
      const cosH = Math.cos(phys.headingRel);
      const busV = fromSide
        ? phys.routeDir * (phys.vForward * sinH + phys.vLateral * cosH)
        : phys.routeDir * (phys.vForward * cosH - phys.vLateral * sinH);
      const otherV = fromSide ? o.vx : o.vz;
      const closing = (otherV - busV) * s;
      let after = otherV;
      if (closing > 0 && bounce) {
        const [busAfter, otherAfter] = impact(busV, massOf(passengersOnBoard), otherV, o.mass);
        const kick = (busAfter - busV) * phys.routeDir;
        phys.vForward += kick * (fromSide ? sinH : cosH);
        phys.vLateral += kick * (fromSide ? cosH : -sinH);
        after = otherAfter;
      }
      return { fromSide, s, dx, dz, pen: fromSide ? penX : penZ, busV, closing, after };
    };
    /** Suites d'un vrai choc avec un véhicule : dégâts, et réparations de l'autre à payer si c'est notre faute */
    const smash = (o: { lastHitTime: number }, at: THREE.Vector3, c: NonNullable<ReturnType<typeof collide>>, now: number) => {
      if (c.closing <= 1.5 || now - o.lastHitTime <= 350) return;
      o.lastHitTime = now;
      phys.yawRate += (c.fromSide ? -c.s * Math.sign(c.dz || 1) : c.dx * c.s) * Math.min(1, c.closing * 0.05);
      impactPos.set((at.x + me.x) / 2, at.y + 0.5, THREE.MathUtils.lerp(me.z, at.z, 0.58));
      impactFwd.set(0, 0, Math.sign(c.busV) || 1);
      crash(c.closing, c.dz * phys.routeDir < 0);
      const kmh = c.closing * 3.6;
      const fault = atFault(-c.busV * c.s, c.closing, phys.laneOffset * phys.routeDir > 0.6);
      if (fault && kmh > 30) wanted = true;
      if (now - lastAccidentAt <= 1800) return;
      lastAccidentAt = now;
      receveurMood = 'warn';
      if (fault) {
        const cost = bill('car', kmh);
        onEarnRef.current(-cost);
        tell('accident', `LOZA — nifandona tamin'ny ${Math.round(kmh)} km/h. Saran'ny fanamboarana: ${ar(cost)}.`, 5);
        receveurMessage = 'Loza e! Nifandona isika! Miadana ary aza manakaiky loatra ny fiara eo aloha!';
      } else {
        tell('accident', `LOZA — nodonin'ny fiara hafa isika tamin'ny ${Math.round(kmh)} km/h: izy no mandoa.`, 5);
        receveurMessage = 'Loza e! Nodonin\'ny fiara hafa isika! Tsy isika no diso.';
      }
    };
    const hitCar = (car: TrafficCar, shared: boolean, now: number) => {
      const turned = car.crash?.yaw ?? 0;
      const vz = car.crash ? car.crash.vz : car.dir * car.currentSpeed;
      const vx = car.crash?.vx ?? 0;
      const big = car.type === 'brousse';
      const c = collide({
        z: car.zPos,
        lane: car.laneX,
        vz,
        vx,
        yaw: turned,
        length: car.length,
        wide: big ? 0.95 : 0.8,
        mass: car.mass,
        round: car.ring ? (big ? 4.2 : 3.7) : undefined
      });
      if (!c) return;
      // Touchée, elle est à nous : c'est nous qui disons aux autres joueurs où elle part
      if (shared) car.net = null;
      if (!car.ring) {
        if (c.fromSide) car.laneX -= c.s * c.pen;
        else car.zPos -= c.s * c.pen;
      }
      if (c.closing <= 0) return;
      if (car.ring) car.currentSpeed = 0;
      else if (c.closing > 1.5 || car.crash) {
        car.crash = {
          vz: c.fromSide ? vz : c.after,
          vx: c.fromSide ? c.after : vx - c.dx * c.closing * 0.22,
          yaw: turned,
          // Touchée de travers, la voiture pivote
          spin: (car.crash?.spin ?? 0) + (c.fromSide ? c.s * c.dz : c.dx * c.s) * c.closing * (c.fromSide ? 0.06 : 0.22),
          t: 0
        };
      } else if (!c.fromSide) car.currentSpeed = Math.max(0, c.after * car.dir);
      smash(car, car.mesh.position, c, now);
    };
    const hitGhost = (g: GhostTaxibe, now: number) => {
      const slope = road.getRoadSlopeX(g.z);
      const vz = g.v * Math.cos(g.yaw);
      const c = collide(
        {
          z: g.z,
          lane: g.lane,
          vz,
          vx: g.v * Math.sin(g.yaw) - slope * vz,
          yaw: g.yaw - Math.atan(slope),
          length: 2 * HALF_L,
          wide: HALF_W,
          mass: massOf(g.snap.passengers)
        },
        // Le temps que sa nouvelle vitesse nous arrive, on ne recompte pas le même choc
        now - g.lastHitTime > 400
      );
      if (!c) return;
      // Chacun recule de la moitié : l'autre joueur fait de même chez lui
      if (c.fromSide) phys.laneOffset += (c.s * c.pen) / 2;
      else phys.z += (c.s * c.pen) / 2;
      smash(g, g.bus.root.position, c, now);
    };
    /** Poteaux, arbres, pompes et police garée : le nez s'y écrase, le flanc frotte et glisse */
    const hitSolids = (dt: number) => {
      for (const s of solids) {
        if (Math.abs(s.z - me.z) > 4 || (s.post && !s.post.car.visible)) continue;
        const at = under(me, s.x, s.z, s.r);
        if (!at) continue;
        const deep = HALF_L + s.r - Math.abs(at.front);
        const wide = HALF_W + s.r - Math.abs(at.side);
        const head = deep < wide;
        const sin = Math.sin(me.yaw);
        const cos = Math.cos(me.yaw);
        const push = head ? -Math.sign(at.front) * deep : -Math.sign(at.side) * wide;
        phys.z += push * (head ? cos : -sin);
        phys.laneOffset = me.x + push * (head ? sin : cos) - road.getRoadX(phys.z);
        const v = phys.vForward * Math.sign(at.front);
        if (!head) {
          phys.vLateral *= 0.5;
          phys.vForward *= 1 - Math.min(1, 1.5 * dt);
        } else if (v > 0) {
          phys.vForward *= -0.15;
          if (v > 1.5) {
            impactPos.set(s.x, road.getRoadY(s.z) + 0.7, s.z);
            impactFwd.set(-sin, 0, -cos);
            crash(v, at.front > 0);
            receveurMessage = s.post ? 'Loza e! Nodonintsika ny fiaran\'ny polisy!' : 'Loza e! Nidona mafy isika! Miverena eo amin\'ny arabe!';
            receveurMood = 'warn';
          }
        }
        if (s.post && !chase) startChase(s.post);
        locate();
      }
    };
    /** On roule sur quelqu'un : il tombe, l'hôpital ou le propriétaire nous envoie la facture, la police nous cherche */
    const hitPeople = (now: number) => {
      people.forEach((p, rank) => {
        const v = phys.vForward;
        const b = p.body;
        if (Math.abs(v) < 1 || !p.obj.visible || p.boarding || b.state === 'down') return;
        const at = under(me, b.x, b.z, reach(p));
        if (!at) return;
        const vx = v * Math.sin(me.yaw);
        const vz = v * Math.cos(me.yaw);
        const side = Math.sign(at.side) || 1;
        myHits.push({ at: now, row: [++hitCount, rank, b.x, b.z, vx, vz, side] });
        phys.vForward *= knockDown(b, vx, vz, massOf(passengersOnBoard), side);
        soundEngine.playLavakaHit(p.zebu ? 4 : 2.2);
        camShake.kick(p.zebu ? 4 : 1.8);
        if (p.zebu) phys.suspensionHealth = Math.max(0, phys.suspensionHealth - Math.abs(v) * 0.8);
        stress = Math.min(100, stress + 25);
        wanted = true;
        const cost = bill(p.zebu ? 'zebu' : 'person', Math.abs(v) * 3.6);
        onEarnRef.current(-cost);
        if (now - toll.at > 4000) toll = { at: now, people: 0, zebus: 0, cost: 0 };
        toll.at = now;
        toll.cost += cost;
        if (p.zebu) toll.zebus++;
        else toll.people++;
        const who = [toll.people && `olona ${toll.people}`, toll.zebus && `omby ${toll.zebus}`].filter(Boolean).join(' sy ');
        const what = toll.people ? "Saran'ny hopitaly" : "Onitra ho an'ny tompony";
        tell('accident', `Nandona ${who} ianao! ${what}: ${ar(toll.cost)}. Mitady anao ny polisy.`, 6);
        receveurMessage = 'Loza e! Nandona isika! Miadana, misy olona eny amin\'ny sisin-dalana!';
        receveurMood = 'warn';
        const post = policeCheckpoints.find((c) => c.officer === p);
        if (post?.car.visible && !chase) startChase(post);
      });
    };
    let actionDuration = 0;
    let activeCockpitItem: CockpitAction | null = null;
    let headDrinkTilt = 0;

    // Gares routières : terminus attendu (le demi-tour n'y compte qu'une fois par arrivée)
    let expectTerminus: Terminus['kind'] = 'end';
    let stationGreeted: Terminus | null = null;
    // Cap suivi par la caméra, lissé (continu quand le sens de marche s'inverse)
    let camYaw = 0;
    let camYawReady = false;

    // keepServed : arrêt de la gare qu'on vient de desservir à l'arrivée — il reste « fait »
    // pour le retour (pas de nouvel appel du receveur)
    const resetStops = (keepServed?: StopVisual) => {
      for (const sv of stopVisuals) if (sv !== keepServed) sv.boardedThisLap = sv.alightedThisLap = false;
    };

    let lastTime = performance.now();
    // Première image : tableau de bord à jour sans attendre
    let hudAccumulator = 1;
    let placed = false;
    let netEmitAccumulator = 0;
    let animFrameId = 0;

    // --- MULTIPLAYER: GHOST TAXIBES (remote players) ---
    let lastAppliedHornPulseAt = 0;
    const dropGhost = (g: GhostTaxibe) => {
      if (g.exchange) closeExchange(g.exchange, false);
      dismissCruiser(g.id);
      g.dispose();
      ghosts.delete(g.id);
    };

    /** Un autre joueur vient de parler : voitures et traversées qu'il mène, gens renversés, police à ses trousses, arrêt en cours */
    const hear = (g: GhostTaxibe) => {
      const { snap, at } = g;
      for (const [rank, ...row] of snap.cars) {
        const car = rank < lineCars ? trafficCars[rank] : undefined;
        if (!car) continue;
        const holder = car.net?.by ?? me.id;
        const holderZ = street.buses.find((b) => b.id === holder)?.z ?? Infinity;
        const closer = leads({ id: g.id, d: Math.abs(row[0] - snap.z) }, { id: holder, d: Math.abs(car.zPos - holderZ) });
        if (holder === g.id || closer) hearCar(car, g.id, at, row);
      }
      // Celles dont il ne parle plus sont de nouveau à nous
      for (const car of trafficCars) if (car.net?.by === g.id && car.net.at !== at) car.net = null;

      const players = [me, ...[...ghosts.values()].filter((o) => at - o.at < 1000)];
      for (const [i, progress, direction] of snap.crossings) {
        const c = pedestrianCrossings[i];
        if (!c || nearest(players, c.zPos) !== g) continue;
        c.progress = THREE.MathUtils.clamp(progress, 0, 1);
        c.direction = direction < 0 ? -1 : 1;
      }

      for (const [n, rank, x, z, vx, vz, side] of snap.hits) {
        if (n <= g.lastHit) continue;
        g.lastHit = n;
        const p = people[rank];
        // La foule accompagne chaque taxibe : chez nous, cette personne peut être bien plus loin
        if (!p?.obj.visible || p.boarding || Math.hypot(p.body.x - x, p.body.z - z) > 12) continue;
        p.body.x = x;
        p.body.z = z;
        knockDown(p.body, vx, vz, massOf(snap.passengers), side);
      }

      const from = snap.police && policeCheckpoints[snap.police[0]];
      if (snap.police && from) {
        const cruiser = cruisers.get(g.id) ?? sendCruiser(g.id, from, snap.routeDir);
        cruiser.chasing = snap.police[1] === 1;
        hearCar(cruiser.car, g.id, at, snap.police.slice(2));
      } else dismissCruiser(g.id);

      const stop = snap.boarding && stopVisuals[snap.boarding[0]];
      if (g.exchange && g.exchange.stop !== stop) {
        closeExchange(g.exchange, g.exchange.t > 2);
        g.exchange = null;
      }
      if (snap.boarding && stop) {
        const [, way, t, alight, mask] = snap.boarding;
        const dir = way < 0 ? -1 : 1;
        g.exchange ??= openExchange(stop, dir, alight, stop.waiting[dir].filter((p, i) => (mask >> i) & 1 && !p.boarding && p.away <= 0));
        g.exchange.t = t;
      }
    };

    const syncGhosts = (now: number, dt: number) => {
      const remotes = remotePlayersRef.current;
      for (const g of [...ghosts.values()]) if (!remotes.some((r) => r.id === g.id)) dropGhost(g);
      for (const { id, name, color, snapshot } of remotes) {
        let g = ghosts.get(id);
        // Passé au garage : autre modèle ou autre peinture
        if (g && (g.snap.vehicle !== snapshot.vehicle || g.snap.paint !== snapshot.paint)) {
          dropGhost(g);
          g = undefined;
        }
        if (!g) {
          g = buildGhostTaxibe(name, color, snapshot, line);
          enhanceSurfaces(g.bus.root, renderer, { tier: quality.tier });
          scene.add(g.bus.root);
          ghosts.set(id, g);
        }
        if (g.snap.tSent !== snapshot.tSent) {
          g.snap = snapshot;
          g.at = now;
          hear(g);
        }
        moveGhost(g, road, termini, now, dt, camera.position);
        if (g.exchange) {
          g.exchange.t = Math.min(STOP_SECONDS, g.exchange.t + dt);
          showExchange(g.exchange, g.bus.root, road);
        }
      }
      street.buses = [me, ...ghosts.values()];
      const pulse = remoteHornPulseRef.current;
      if (pulse && pulse.at !== lastAppliedHornPulseAt) {
        lastAppliedHornPulseAt = pulse.at;
        const g = ghosts.get(pulse.id);
        if (g) {
          g.hornAt = now;
          soundEngine.playKlaxon(Math.hypot(g.x - me.x, g.z - me.z));
        }
      }
    };

    /** Ce qu'on dit aux autres joueurs, 10 fois par seconde */
    const snapshot = (now: number, braking: boolean): LocalSnapshot => {
      const near = (z: number) => Math.abs(z - phys.z) < 300;
      const short = (row: number[]) => row.map((n) => Math.round(n * 100) / 100);
      const cruiser = cruisers.get(me.id);
      myHits = myHits.filter((h) => now - h.at < 2000);
      return {
        z: phys.z,
        laneOffset: phys.laneOffset,
        yaw: me.yaw,
        vForward: phys.vForward,
        routeDir: phys.routeDir,
        braking,
        steerAngle: phys.steerAngle,
        vehicle: spec.id,
        paint: spec.stripeHex,
        passengers: passengersOnBoard,
        cars: trafficCars.slice(0, lineCars).flatMap((car, i) => (car.net || !near(car.zPos) ? [] : [short([i, ...carRow(car)])])),
        crossings: pedestrianCrossings.flatMap((c, i) => (near(c.zPos) ? [[i, c.progress, c.direction]] : [])),
        hits: myHits.map((h) => h.row),
        boarding: exchange && [
          stopVisuals.indexOf(exchange.stop),
          exchange.dir,
          exchange.t,
          exchange.alight,
          exchange.stop.waiting[exchange.dir].reduce((mask, p, i) => mask | (exchange!.boarders.includes(p) ? 1 << i : 0), 0)
        ],
        police: cruiser ? [policeCheckpoints.indexOf(cruiser.from), chase ? 1 : 0, ...short(carRow(cruiser.car))] : null
      };
    };

    liveRef.current = {
      setVehicle,
      setLight,
      repair: () => (phys.suspensionHealth = 100),
      // Départ d'une course : tout le monde sur la ligne, avec les mêmes voitures et les mêmes passagers
      start: (race) => {
        me.id = race.me;
        [...cruisers.keys()].forEach(dismissCruiser);
        spawnTraffic(race.me !== '');
        Object.assign(phys, createInitialPhysicsState(START_Z + race.slot * GRID_GAP, -2.6));
        if (exchange) closeExchange(exchange, false);
        for (const p of people) if (p.away > 0) p.away = 0.001;
        resetStops();
        exchange = null;
        activePoliceCheckpoint = null;
        chase = null;
        wanted = false;
        intoxication = 0;
        passengersOnBoard = 6;
        lapCount = 1;
        expectTerminus = 'end';
        stationGreeted = null;
        camYawReady = false;
        placed = false;
      }
    };

    // --- 9. MAIN GAME LOOP ---
    const animate = (now: number) => {
      animFrameId = requestAnimationFrame(animate);
      // Après un long chargement, l'horodatage de la première image peut précéder lastTime
      const dt = THREE.MathUtils.clamp((now - lastTime) / 1000, 0.001, 0.05);
      lastTime = now;
      const pad = readGamepad();

      // Même derrière le menu, un premier pas met le taxibe et la caméra en place
      if (!isPausedRef.current || !placed) {
        placed = true;
        if (honkScatterRef.current > 0) {
          honkScatterRef.current = Math.max(0, honkScatterRef.current - dt);
        }

        // À plusieurs, la course continue derrière le garage ou le menu : commandes lâchées, frein à main serré
        const driving = !showroomRef.current;
        const tc = touchControlsRef.current;
        const gas = keys['ArrowUp'] || keys['KeyW'] || keys['KeyZ'] || tc.throttle;
        const left = keys['ArrowLeft'] || keys['KeyA'] || keys['KeyQ'] || tc.left;
        const right = keys['ArrowRight'] || keys['KeyD'] || keys['KeyRight'] || tc.right;
        const throttle = !driving ? 0 : gas ? 1 : pad.throttle;
        const brake = !driving ? 0 : keys['ArrowDown'] || keys['KeyS'] || tc.brake ? 1 : pad.brake;
        const steer = !driving ? 0 : THREE.MathUtils.clamp((left ? 1 : 0) - (right ? 1 : 0) + pad.steer, -1, 1);
        // Le clavier et l'écran tactile n'ont pas de levier : la boîte y est automatique
        if (gas) phys.manual = false;
        if (driving) {
          if (pad.pressed('up')) shiftGear(phys, 1, phys.vForward, taxibe.wheelRadius);
          if (pad.pressed('down')) shiftGear(phys, -1, phys.vForward, taxibe.wheelRadius);
          if (pad.pressed('camera')) onCycleCameraRef.current();
          if (pad.held.has('horn')) honk(now);
          for (const a of ['beer', 'toka', 'cigarette'] as const) if (pad.pressed(a)) pendingCockpitActionRef.current = a;
        }
        const isHandbrake = !driving || Boolean(keys['ShiftLeft'] || keys['ShiftRight'] || keys['KeyB']);

        if (worldEventTimer > 0) {
          worldEventTimer = Math.max(0, worldEventTimer - dt);
          if (worldEventTimer === 0) {
            worldEventMessage = '';
            worldEventType = null;
          }
        }

        syncGhosts(now, dt);
        const { buses } = street;

        // Piétons et zébus traversent à l'approche d'un taxibe : à nous de freiner, sinon on les renverse
        for (const c of pedestrianCrossings) {
          const distance = Math.min(...buses.map((b) => Math.abs(b.z - c.zPos)));
          if (c.progress === 1 && distance > 105) {
            // Resté sur l'autre trottoir, il retraversera au prochain passage
            c.direction = c.direction === 1 ? -1 : 1;
            c.progress = 0;
          }
          if (c.progress === 0 && distance < 82) c.progress = 0.001;
          const walking = c.progress > 0 && c.progress < 1;
          // Quelqu'un est à terre ou un taxibe barre le passage : tout le monde attend
          const waiting = c.walkers.some(
            (w) => w.body.state !== 'up' || buses.some((b) => Math.abs(b.v) < 1 && under(b, w.body.x, w.body.z, reach(w)))
          );
          if (walking && !waiting) c.progress = Math.min(1, c.progress + dt / 8.5);
          const x = road.getRoadX(c.zPos) + c.direction * THREE.MathUtils.lerp(8, -8, c.progress);
          c.walkers.forEach((w, i) => {
            w.home.set(x - c.direction * w.z, 0, c.zPos + c.direction * w.x);
            w.yaw = -c.direction * Math.PI * 0.5;
            if (!walking || w.body.state !== 'up') return;
            if (w.zebu) animateZebuWalk(w.zebu, c.progress * Math.PI * (14 + i));
            else if (w.rig) animatePersonWalk(w.rig, c.progress * Math.PI * 12, 0.72);
          });
          if (c.walking && !walking) for (const w of c.walkers) if (w.rig) resetPersonPose(w.rig);
          c.walking = walking;
          const ahead = (c.zPos - phys.z) * phys.routeDir;
          if (walking && ahead > 0 && ahead < 82 && !worldEventMessage) {
            tell(
              'pedestrian',
              c.walkers.length > 1
                ? 'Misy omby miampita ny lalana: miadana!'
                : "Misy mpandeha an-tongotra eo amin'ny lalan-kiampita: miadana!",
              1
            );
          }
        }

        const blink = Math.sin(now * 0.012) > -0.2;
        for (const post of policeCheckpoints) {
          const { home } = post.officer;
          const b = nearest(buses, post.zPos);
          post.lightBar.visible = blink;
          post.officer.yaw = Math.atan2(b.x - home.x, b.z - home.z);
        }
        overhaul.update(me.id ? clock() / 1000 : (streetTime += dt), phys.z);
        for (const p of people) settle(p, road, now, dt);

        // Contrôle : la police fait signe, au joueur de s'arrêter… ou de fuir. En règle, il n'a rien à payer.
        const kmh = Math.abs(phys.vForward) * 3.6;
        const post =
          !activePoliceCheckpoint &&
          !chase &&
          policeCheckpoints.find((c) => {
            const ahead = (c.zPos - phys.z) * phys.routeDir;
            return ahead > 0 && ahead < 68 && now - c.lastControlAt > 45000 && c.car.visible;
          });
        if (post) {
          post.lastControlAt = now;
          speeding = kmh > 65;
          if (intoxication >= 55 || wanted || speeding || Math.random() < 0.5) {
            activePoliceCheckpoint = post;
            policeHoldTimer = 0;
            soundEngine.playReceveurWhistle();
          }
        }
        if (activePoliceCheckpoint) {
          if ((activePoliceCheckpoint.zPos - phys.z) * phys.routeDir < -20) startChase(activePoliceCheckpoint);
          else if (kmh > 2.5) {
            policeHoldTimer = 0;
            tell('police', 'Fisavana polisy: ajanòny ny taxibe! Raha mandositra ianao dia henjehina.', 1.1);
          } else {
            policeHoldTimer += dt;
            tell('police', `Fisavana… aza miainga: ${Math.ceil(4.5 - policeHoldTimer)} s`, 1);
            if (policeHoldTimer >= 4.5) {
              const verdict = judge(false) || 'Ara-dalàna ny zava-drehetra: tsy misy lamandy, afaka mandeha ianao.';
              tell('police', `Vita ny fisavana. ${verdict}${speeding ? ' Miadana kokoa azafady!' : ''}`, 6);
              activePoliceCheckpoint = null;
            }
          }
        }

        // Poursuites : la nôtre, et celles des autres joueurs
        let siren = Infinity;
        for (const c of cruisers.values()) {
          c.lightBar.visible = blink;
          if (c.chasing) siren = Math.min(siren, c.car.mesh.position.distanceTo(taxibe.root.position));
        }
        sirenTimer -= dt;
        if (siren < 400 && sirenTimer <= 0) {
          sirenTimer = 0.95;
          soundEngine.playSiren(siren);
        }
        const hunter = cruisers.get(me.id);
        if (hunter && chase) {
          const distance = hunter.car.mesh.position.distanceTo(taxibe.root.position);
          const end = stepChase(chase, distance, phys.vForward, hunter.car.crash !== null, dt);
          tell('police', `Enjehin'ny polisy ianao! Mandosira mandritra ny ${Math.ceil(chase.left)} s (${Math.round(distance)} m)`, 1);
          if (end === 'caught') tell('police', `Tratra ianao! ${judge(true)}`, 7);
          else if (end === 'escaped') tell('police', 'Afa-nandositra ianao! Very lalana ny polisy.', 6);
          if (end) {
            chase = null;
            wanted = false;
            hunter.chasing = false;
          }
        } else if (hunter && buses.every((b) => Math.abs(b.z - hunter.car.zPos) > 150)) dismissCruiser(me.id);

        // Gasoil : on fait le plein à l'arrêt devant les pompes
        const pump = fuelStations.find((z) => Math.abs(phys.z - z) < 7);
        if (pump !== undefined && phys.fuelPercent < 99.5 && Math.abs(phys.laneOffset) > 3.4) {
          // Caisse vide : le plein se fait à crédit, la dette grossit
          if (kmh > 1) tell('fuel', 'Tobin-tsolika: mijanòna eo akaikin\'ny paompy mba hameno gasoil.', 1);
          else {
            const added = Math.min(14 * dt, 100 - phys.fuelPercent);
            phys.fuelPercent += added;
            fuelDue += added * FUEL_PRICE;
            lowFuelWarned = false;
            tell('fuel', `Mameno gasoil… ${Math.round(phys.fuelPercent)} % (${FUEL_PRICE} Ar isaky ny 1 %)`, 1.5);
          }
        }
        if (fuelDue >= 120) {
          onEarnRef.current(-120);
          fuelDue -= 120;
        }
        if (phys.fuelPercent < 20 && !lowFuelWarned) {
          lowFuelWarned = true;
          const next = Math.min(
            ...fuelStations.map((z) => {
              const ahead = (z - phys.z) * phys.routeDir;
              return ahead > 0 ? ahead : phys.routeDir === 1 ? 2 * routeLength - phys.z - z : phys.z + z;
            })
          );
          tell('fuel', `Kely sisa ny gasoil! Tobin-tsolika manaraka: ${Math.round(next / 10) * 10} m.`, 7);
        }
        // Panne sèche : le receveur part chercher un bidon, cher, pour ne jamais rester bloqué
        emptyTimer = phys.fuelPercent <= 0 && kmh < 1 ? emptyTimer + dt : 0;
        if (emptyTimer > 0) tell('fuel', `Lany ny gasoil! Maka bidao ny receveur… ${Math.ceil(8 - emptyTimer)} s`, 1);
        if (emptyTimer >= 8) {
          emptyTimer = 0;
          phys.fuelPercent = 10;
          onEarnRef.current(-2000);
          tell('fuel', `Nahazo gasoil 10 %: ${ar(2000)}. Mandehana any amin'ny tobin-tsolika!`, 6);
        }

        let activeRoadYaw = 0;
        let activeRoadPitch = 0;

        {
          // Physique 4 roues ; aux terminus, vraie manœuvre autour du rond-point de la gare
          const stepRes = stepVehiclePhysics(
            phys,
            {
              throttle,
              brake,
              steer,
              handbrake: isHandbrake,
              intoxication
            },
            spec,
            line,
            road,
            potholeField,
            passengersOnBoard,
            taxibe.wheelBase,
            taxibe.trackWidth,
            taxibe.wheelRadius,
            dt,
            now,
            wheelLocal,
            termini,
            laneLimit
          );
          me.yaw = stepRes.roadYaw + phys.headingRel;
          locate();
          hitSolids(dt);
          hitPeople(now);

          soundEngine.updateEngineHum(phys.rpm, throttle > 0, isPausedRef.current);

          // Nids-de-poule : on voit, on entend et on sent chaque choc
          if (stepRes.impacts.length > 0) {
            impactFwd.set(Math.sin(me.yaw), 0, Math.cos(me.yaw));
            let edgeMax = 0;
            let wetHit = false;
            let rimHit = false;
            for (const im of stepRes.impacts) {
              impactPos.set(im.x, im.y, im.z);
              if (im.kind === 'edge') {
                edgeMax = Math.max(edgeMax, im.strength);
                if (im.rim > 1.5) rimHit = true;
                potholeFx.burst(impactPos, im.strength, im.wet, impactFwd, Math.abs(phys.vForward));
                camShake.kick(im.strength * (im.wheel < 2 ? 1 : 0.8));
              } else if (im.wet) {
                wetHit = true;
                potholeFx.burst(impactPos, 1.2 + Math.abs(phys.vForward) * 0.18, true, impactFwd, Math.abs(phys.vForward));
                camShake.kick(0.5);
              } else {
                camShake.kick(im.strength * 0.5);
              }
            }
            if (edgeMax > 0) soundEngine.playLavakaHit(edgeMax);
            if (wetHit) soundEngine.playSplash(Math.min(1, 0.35 + Math.abs(phys.vForward) / 14));
            if (edgeMax > 3 && now - lastBigHitAt > 2500) {
              lastBigHitAt = now;
              stress = Math.min(100, stress + Math.min(9, edgeMax * 1.2));
              receveurMessage = rimHit
                ? 'Aiiie! Nidona mafy ny kodiarana! Tandremo ny lavaka Ra-Chauffeur, sao ho vaky!'
                : edgeMax > 5.5
                  ? 'Aiiie! Tandremo ny lavaka Ra-Chauffeur! Ho simba ny fiara!'
                  : 'Tandremo ny lavaka Ra-Chauffeur! Moramora kely azafady!';
              receveurMood = 'warn';
            }
          } else if (stepRes.hitCurb) {
            soundEngine.playLavakaHit(1.2);
            camShake.kick(0.9);
          }

          const originName = shortName(line.stops[0]?.name ?? 'fiaingana');
          const terminusName = shortName(line.stops[line.stops.length - 1]?.name ?? 'terminus');
          // Entrée dans la gare routière attendue : le receveur annonce le rond-point
          const stationHere = terminusZoneAt(termini, phys.z);
          if (stationHere && stationHere.kind === expectTerminus && stationGreeted !== stationHere) {
            stationGreeted = stationHere;
            const gareName = stationHere.kind === 'end' ? terminusName : originName;
            receveurMessage = `Tonga eto amin'ny gara ${gareName} isika! Manaraha ny fihodinana eo aloha mba hiverina.`;
            receveurMood = 'call';
          }

          // Demi-tour fait autour du rond-point : la ligne repart dans l'autre sens
          const turned = stepRes.flipped;
          if (turned && turned.kind === expectTerminus && phys.routeDir === -turned.arriveDir) {
            expectTerminus = turned.kind === 'end' ? 'start' : 'end';
            stationGreeted = null;
            onTerminusRef.current();
            const gareStop = turned.kind === 'end' ? stopVisuals[stopVisuals.length - 1] : stopVisuals[0];
            const gareServed = gareStop.boardedThisLap ? gareStop : undefined;
            resetStops(gareServed);
            if (gareServed) lastWhistleStopId = gareServed.stopId;
            if (phys.routeDir === 1) {
              lapCount += 1;
              receveurMessage = `Dia faha-${lapCount}! Vita ny fihodinana, mankany ${terminusName} indray isika.`;
            } else {
              receveurMessage = `Vita ny fihodinana teo amin'ny gara! Miverina mankany ${originName} isika.`;
            }
            receveurMood = 'go';
            soundEngine.playKapokaRoa();
          }

          activeRoadYaw = stepRes.roadYaw;
          activeRoadPitch = stepRes.roadPitch;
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
              ? 'Toaka gasy: indray mitelina. Mihamamo haingana kokoa ianao.'
              : 'Labiera: indray mitelina. Mihena ny hetaheta.';
          } else if (cigaretteCount <= 0) {
            cockpitMessage = 'Lany ny sigara: tsy misy sigara gasy intsony ao anaty fonosana.';
          } else {
            cigaretteCount -= 1;
            stress = Math.max(0, stress - 17);
            activeCockpitItem = 'cigarette';
            actionDuration = COCKPIT_ACTION_TIME;
            cockpitMessage = `Sigara gasy nampirehetina • ${cigaretteCount} sisa.`;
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
        // La caméra est dans la tête du chauffeur
        taxibe.driverHead.visible = !cockpitView;
        setGauges(taxibe, Math.abs(phys.vForward) * 3.6, phys.rpm);
        if (cockpitView && activeCockpitItem !== null) {
          const eyeInRigZ = taxibe.driverEyeLocal.z - taxibe.driverRigPosLocal.z;
          taxibe.driverRightArm.position.set(
            -0.22,
            // Goulot à la bouche : la bouteille reste dans le bas de l'image
            0.9 - (drinking ? raise * 0.06 : 0),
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
          const puffMat = puff.material;
          if (exhalingSmoke) {
            const cycle = (now * 0.00075 + pi / taxibe.smokePuffs.length) % 1;
            puff.visible = true;
            const rise = cycle * 0.42;
            puff.position.set(
              taxibe.driverMouthLocal.x + Math.sin(now * 0.0018 + pi * 1.7) * 0.045,
              taxibe.driverMouthLocal.y + rise,
              taxibe.driverMouthLocal.z + 0.12 + cycle * 0.22
            );
            puff.scale.setScalar(0.07 + cycle * 0.3);
            puffMat.opacity = 0.6 * (1 - cycle);
          } else if (puff.visible) {
            puffMat.opacity = Math.max(0, puffMat.opacity - dt * 0.55);
            puff.position.y += dt * 0.28;
            puff.position.z += dt * 0.14;
            puff.scale.multiplyScalar(1 + dt * 0.65);
            if (puffMat.opacity < 0.02) puff.visible = false;
          }
        }

        // Position & orient Player Taxibe rig (l'ivresse fait zigzaguer dans la physique)
        taxibe.root.position.set(me.x, road.getRoadY(me.z) + 0.04, me.z);
        taxibe.root.rotation.order = 'YXZ';
        taxibe.root.rotation.y = me.yaw;
        taxibe.root.rotation.x = activeRoadPitch;

        // Sprung chassis pitch, roll, heave
        taxibe.chassis.position.y = phys.chassisHeave;
        taxibe.chassis.rotation.x = phys.chassisPitch;
        taxibe.chassis.rotation.z =
          phys.chassisRoll + Math.sin(now * 0.0012) * (intoxication / 100) * 0.055;

        // Rotate 3D Steering Wheel inside cockpit
        taxibe.steeringWheel.rotation.z = -phys.steerAngle * 3.8;
        // Le fanion reste d'aplomb quand la caisse penche, et bat un peu au rythme de la route
        const sway = Math.min(1, Math.abs(phys.vForward) / 8) * 0.05;
        taxibe.pennant.rotation.set(
          -phys.chassisPitch * 3 + Math.sin(now * 0.0041) * sway,
          0,
          -phys.chassisRoll * 3 + Math.sin(now * 0.0053) * sway
        );

        // Show visible 3D passengers seated inside the bus
        seatPassengers();

        // Brake & Reverse lights
        const brakingActive = brake > 0 && !phys.isReversing;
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

        potholeFx.update(dt);

        // Update particles
        exhaustWorldPos.copy(taxibe.exhaustLocalPos);
        taxibe.chassis.localToWorld(exhaustWorldPos);
        particles.update(
          dt,
          exhaustWorldPos,
          throttle > 0 || phys.rpm > 2000,
          Math.abs(phys.vForward),
          phys.surfaceType === 'laterite' || phys.isDrifting,
          taxibe.root.position,
          line.hasJacarandas,
          phys.routeDir
        );

        cityStreamer.update(phys.z);

        // --- INTELLIGENT TRAFFIC UPDATE (FOLLOWING, QUEUING, OVERTAKING & COLLISIONS) ---
        // Devant une traversée, les deux files s'arrêtent ; devant quelqu'un à terre, seulement la sienne
        street.people = [
          ...pedestrianCrossings.filter((c) => c.walking).map((c) => ({ z: c.zPos, lane: 0, wide: 9 })),
          ...people
            .filter((p) => p.body.state !== 'up' && p.obj.visible)
            .map((p) => ({ z: p.body.z, lane: p.body.x - road.getRoadX(p.body.z), wide: 2.2 }))
        ];
        const honker = honkScatterRef.current > 0 ? me : null;
        trafficCars.forEach((car, i) => {
          car.mesh.visible = true;
          const { net } = car;
          if (net && i < lineCars) {
            // Plus de nouvelles, ou nous en sommes nettement plus près : à nous de la conduire
            const by = buses.find((b) => b.id === net.by);
            if (!by || now - net.at > 700 || Math.abs(car.zPos - me.z) + 5 < Math.abs(car.zPos - by.z)) car.net = null;
          }
          if (car.net) followCar(car, car.net, street, now, dt);
          else driveCar(car, street, dt, honker, chase && car === hunter?.car ? me : null);
          placeCar(car, road);
          hitCar(car, i < lineCars, now);
        });
        for (const g of ghosts.values()) hitGhost(g, now);

        // --- BUS STOPS & ANIMATED ALIGHTING / BOARDING (CURBSIDE FOR CURRENT DIRECTION) ---
        let activeStop: StopVisual | null = null;
        let nextStop = stopVisuals[0];
        let minAheadDist = Infinity;

        for (const sv of stopVisuals) {
          // Ils font signe au taxibe de leur sens
          sv.waiting[phys.routeDir].forEach((p, i) => {
            if (p.rig && p.body.state === 'up' && !p.boarding) p.rig.rightArm.rotation.z = -0.35 + Math.sin(now * 0.006 + i) * 0.28;
          });

          // Directional distance ahead along current leg
          // (au-delà d'un arrêt : distance via le rond-point du terminus)
          let distAhead = (sv.zPos - phys.z) * phys.routeDir;
          if (distAhead < -15) {
            distAhead =
              phys.routeDir === 1
                ? Math.max(0, routeLength - phys.z) + (routeLength - sv.zPos)
                : Math.max(0, phys.z) + sv.zPos;
          }
          // Arrêt déjà desservi et dépassé : le HUD passe au suivant
          if (distAhead < minAheadDist && !(sv.boardedThisLap && distAhead < 0)) {
            minAheadDist = distAhead;
            nextStop = sv;
          }

          if (
            distAhead > 20 &&
            distAhead < 65 &&
            !sv.boardedThisLap &&
            lastWhistleStopId !== sv.stopId
          ) {
            lastWhistleStopId = sv.stopId;
            soundEngine.playReceveurWhistle();
            receveurMessage = `Efa akaiky ny fiantsonana ${sv.name} — « ${sv.malagasyCall} »`;
            receveurMood = 'call';
          }

          const onRightCurbside =
            phys.routeDir === 1 ? phys.laneOffset < -0.4 : phys.laneOffset > 0.4;
          if (Math.abs(phys.z - sv.zPos) < 12.0 && onRightCurbside) {
            activeStop = sv;
          }
        }

        taxibe.receveur.rightArm.rotation.z = activeStop
          ? -0.9 + Math.sin(now * 0.01) * 0.35
          : -0.15;

        const currentKmh = Math.abs(phys.vForward) * 3.6;
        if (activeStop && !activeStop.boardedThisLap && currentKmh < 10) {
          if (exchange?.stop !== activeStop) {
            if (exchange) closeExchange(exchange, false);
            const lineEnd = phys.routeDir === 1 ? activeStop.zPos > routeLength - 60 : activeStop.zPos < 60;
            const alight = activeStop.alightedThisLap
              ? 0
              : activeStop.isTerminus || lineEnd
                ? passengersOnBoard
                : Math.min(passengersOnBoard, 2 + (Math.floor(activeStop.zPos) % 4));
            const free = Math.max(0, spec.capacity + 2 - (passengersOnBoard - alight));
            // À plusieurs, un autre taxibe a pu passer avant nous : on prend ceux qui restent
            const there = activeStop.waiting[phys.routeDir].filter((p) => p.body.state === 'up' && p.away <= 0 && !p.boarding);
            exchange = openExchange(activeStop, phys.routeDir, alight, there.slice(0, free));
          }
          exchange.t += dt;
          showExchange(exchange, taxibe.root, road);
          const { alight, boarders } = exchange;
          if (exchange.t < ALIGHT_SECONDS) {
            receveurMessage = `Midina eto ${activeStop.name} ny mpandeha ${alight}... Mialà tsara tompoko!`;
          } else {
            if (!activeStop.alightedThisLap) {
              activeStop.alightedThisLap = true;
              passengersOnBoard -= alight;
            }
            receveurMessage = `Miakatra eto ${activeStop.name} ny mpandeha ${boarders.length}... (+${line.fareAriary} Ar isan'olona)`;
          }
          receveurMood = 'board';

          if (exchange.t >= STOP_SECONDS) {
            closeExchange(exchange, true);
            exchange = null;
            activeStop.boardedThisLap = true;
            passengersOnBoard += boarders.length;
            const fareGain = boarders.length * line.fareAriary;
            onEarnRef.current(fareGain);

            soundEngine.playAriaryCollect();
            setTimeout(() => {
              soundEngine.playKapokaRoa();
            }, 260);

            receveurMessage = `Kapoka roa! ${alight} nidina, ${boarders.length} niakatra (+${ar(fareGain)}). Mandeha Ra-Chauffeur!`;
            receveurMood = 'go';
          }
        } else if (exchange) {
          // Reparti avant la fin : ceux qui montaient regagnent leur place
          closeExchange(exchange, false);
          exchange = null;
        }
        doorSlideOffset = THREE.MathUtils.lerp(doorSlideOffset, exchange ? -1.05 : 0, dt * 6);
        taxibe.slidingDoor.position.z = 0.45 + doorSlideOffset;

        netEmitAccumulator += dt;
        if (netEmitAccumulator >= 0.1 && onLocalSnapshotRef.current) {
          netEmitAccumulator = 0;
          onLocalSnapshotRef.current(snapshot(now, brakingActive));
        }

        // --- DYNAMIC CAMERA TRACKING ---
        const mode = cameraModeRef.current;
        const pPos = taxibe.root.position;
        // Initialisation immédiate si la caméra vient de spawner à (0,0,0) ou change de mode
        const camNeedSnap =
          camera.position.lengthSq() < 1 || camera.userData.lastMode !== mode;
        camera.userData.lastMode = mode;
        if (camNeedSnap) camera.clearViewOffset();
        // Cap suivi : celui de la route (+85 % du cap relatif) en ligne, celui du taxibe dans
        // une gare routière. Lissé en angle : continu quand le sens de marche s'inverse.
        const inStation = terminusZoneAt(termini, phys.z, 8) !== null;
        const camTargetYaw = activeRoadYaw + phys.headingRel * (inStation ? 1 : 0.85);
        if (!camYawReady || camNeedSnap) {
          camYaw = camTargetYaw;
          camYawReady = true;
        } else {
          camYaw += shortestAngle(camYaw, camTargetYaw) * (1 - Math.exp(-7 * dt));
        }
        const followYaw = camYaw;

        const targetNear = mode === 'cockpit' ? 0.05 : 0.35;
        const targetFov = mode === 'cockpit' ? 66 : 58 + Math.min(8, (currentKmh / 90) * 8);
        if (Math.abs(camera.fov - targetFov) > 0.1 || Math.abs(camera.near - targetNear) > 0.001) {
          camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, dt * 5);
          camera.near = targetNear;
          camera.updateProjectionMatrix();
        }

        // Secousse (nids-de-poule) appliquée par-dessus la pose lissée de la caméra
        camShake.update(dt);
        const shakeGain = mode === 'cockpit' ? 1.5 : mode === 'drone' ? 0.35 : 1;

        if (mode === 'chase') {
          const camDist = 10.6;
          // Suivi de la pente de la route pour toujours voir au-dessus de la galerie et des vélos
          const slopeOffsetY = Math.sin(activeRoadPitch) * 3.2;
          // Micro-vibrations : tangage à l'accélération/freinage, roulis au braquage,
          // trépidations haute fréquence sur terre/pavés.
          const speedFactor = Math.min(1, currentKmh / 55);
          const surfaceBump = phys.surfaceType === 'laterite'
            ? 0.09
            : phys.surfaceType === 'cobble'
              ? 0.055
              : 0.018;
          const vibY = Math.sin(now * 0.034) * surfaceBump * speedFactor;
          const vibX = Math.cos(now * 0.028) * surfaceBump * speedFactor * 0.6;
          const camTargetPos = new THREE.Vector3(
            pPos.x - Math.sin(followYaw) * camDist + vibX,
            pPos.y + 4.75 + slopeOffsetY + phys.chassisHeave * 0.42 + vibY,
            pPos.z - Math.cos(followYaw) * camDist
          );

          if (camNeedSnap) {
            chaseCamBase.copy(camTargetPos);
          } else {
            const smoothFactor = 1 - Math.exp(-11 * dt);
            chaseCamBase.lerp(camTargetPos, smoothFactor);
          }
          camera.position.copy(chaseCamBase);
          camera.position.x += camShake.rumbleOffset(0) * shakeGain;
          camera.position.y += (camShake.y + camShake.rumbleOffset(1)) * shakeGain;

          camera.lookAt(
            pPos.x + Math.sin(followYaw) * 15,
            pPos.y + 2.15 - Math.sin(activeRoadPitch) * 12,
            pPos.z + Math.cos(followYaw) * 15
          );
          // Roulis léger en virage (tiré du steerAngle), pitch dynamique sur freinage/accel
          camera.rotation.z += -phys.steerAngle * 0.08 * speedFactor + camShake.roll * shakeGain;
          camera.rotation.x += phys.chassisPitch * 0.35 + camShake.pitch * shakeGain;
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
            -1 + phys.chassisPitch * 5 + headDrinkTilt * 2.8 + Math.cos(now * 0.0014) * camDrunk * 0.25,
            28
          );
          taxibe.chassis.localToWorld(lookTarget);
          camera.lookAt(lookTarget);
          // Roulis & tangage appliqués APRÈS le lookAt (sinon ils sont écrasés).
          camera.rotation.z += Math.sin(now * 0.0011) * camDrunk * 0.17 + camShake.roll * shakeGain;
          camera.rotation.x += Math.sin(now * 0.0007 + 0.6) * camDrunk * 0.05 + camShake.pitch * shakeGain;
          camera.position.y += (camShake.y * 0.6 + camShake.rumbleOffset(1)) * shakeGain;
          camera.position.x += camShake.rumbleOffset(0) * shakeGain;
        } else {
          // Vue drone orientée selon la courbe de la route ; sous le tunnel, pose basse
          const wTunnel = Math.max(tunnelCover(pPos.z), tunnelCover(pPos.z - Math.cos(followYaw) * 19));
          const droneDist = THREE.MathUtils.lerp(19, 11, wTunnel);
          const dronePos = new THREE.Vector3(
            pPos.x - Math.sin(followYaw) * droneDist,
            pPos.y + THREE.MathUtils.lerp(21, 5.2, wTunnel),
            pPos.z - Math.cos(followYaw) * droneDist
          );
          if (camNeedSnap) {
            chaseCamBase.copy(dronePos);
          } else {
            chaseCamBase.lerp(dronePos, 1 - Math.exp(-6 * dt));
          }
          camera.position.copy(chaseCamBase);
          camera.position.y += camShake.y * shakeGain;
          camera.lookAt(
            pPos.x + Math.sin(followYaw) * 14,
            pPos.y + THREE.MathUtils.lerp(1.4, 2.15, wTunnel),
            pPos.z + Math.cos(followYaw) * 14
          );
        }

        if (import.meta.env.DEV && debugCam.on) {
          camera.position.set(debugCam.pos[0], debugCam.pos[1], debugCam.pos[2]);
          camera.lookAt(debugCam.look[0], debugCam.look[1], debugCam.look[2]);
        }

        // Trous visibles : les plus proches d'un point situé devant le véhicule
        potholeField.updateUniforms(
          pPos.x + Math.sin(followYaw) * 30,
          pPos.z + Math.cos(followYaw) * 30
        );

        // Keep SkyDome, Sun & Shadow Frustum centered on player
        skyDome.position.copy(pPos);
        dirLight.target.position.set(pPos.x, pPos.y, pPos.z + 18 * phys.routeDir);
        dirLight.position.copy(dirLight.target.position).addScaledVector(sunDir, 150);
        dirLight.target.updateMatrixWorld();

        // --- DISPATCH TELEMETRY TO REACT HUD ---
        hudAccumulator += dt;
        if (hudAccumulator >= 0.065) {
          hudAccumulator = 0;
          const legDistance = THREE.MathUtils.clamp(
            phys.routeDir === 1 ? Math.round(phys.z) : Math.round(routeLength - phys.z),
            0,
            Math.round(routeLength)
          );
          onTelemetryRef.current({
            speedKmh: Math.round(currentKmh),
            distanceMeters: Math.max(0, legDistance),
            lapCount,
            passengersOnBoard,
            maxCapacity: spec.capacity,
            suspensionHealth: Math.round(phys.suspensionHealth),
            fuelPercent: Math.round(phys.fuelPercent),
            inStopZone: Boolean(activeStop && !activeStop.boardedThisLap),
            activeStopName: activeStop ? activeStop.name : null,
            boardingProgress: exchange ? Math.round((exchange.t / STOP_SECONDS) * 100) : 0,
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
      } else soundEngine.stopEngineHum();

      if (showroomRef.current) {
        const bus = taxibe.root.position;
        taxibe.driverHead.visible = true;
        for (const car of trafficCars) car.mesh.visible = car.mesh.position.distanceTo(bus) > 12;
        // Va-et-vient côté chaussée : de l'autre côté, la caméra traverserait étals et maisons
        const a = taxibe.root.rotation.y + Math.PI / 2 - Math.cos(now * 0.00025) * 1.05;
        camera.position.set(bus.x + Math.sin(a) * 9, bus.y + 2.4, bus.z + Math.cos(a) * 9);
        camera.lookAt(bus.x, bus.y + 1.35, bus.z);
        // Le panneau prend 462 px à droite, ou 62 % du bas sous 640 px de large : l'image se
        // décale dans la place restante et s'élargit jusqu'à y montrer le taxibe entier
        const { clientWidth: w, clientHeight: h } = container;
        const narrow = w < 640;
        camera.near = 0.35;
        camera.fov = Math.max(46, 2 * Math.atan((0.42 * h) / (narrow ? w : w - 462)) * THREE.MathUtils.RAD2DEG);
        camera.setViewOffset(w, h, narrow ? 0 : 231, narrow ? h * 0.31 : 0, w, h);
        camera.userData.lastMode = 'showroom';
      }

      atmosphere.update(dt);
      if (post) post.render(dt);
      else renderer.render(scene, camera);
    };

    // Premiers tronçons de ville construits avant l'affinage des matériaux
    primeCityStreamer(cityStreamer, phys.z);

    // Normal maps, filtrage anisotrope et patine sur tout ce qui vient d'être construit
    enhanceSurfaces(scene, renderer, { tier: quality.tier });
    setLight();

    animFrameId = requestAnimationFrame(animate);

    const handleResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / Math.max(1, container.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
      post?.setSize();
    };
    window.addEventListener('resize', handleResize);

    return () => {
      cancelAnimationFrame(animFrameId);
      liveRef.current = null;
      soundEngine.stopEngineHum();
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('resize', handleResize);
      ghosts.forEach(dropGhost);
      cityStreamer.dispose();
      post?.dispose();
      atmosphere.dispose();
      renderer.dispose();
    };
  }, [line]);

  useEffect(() => liveRef.current?.setVehicle(), [vehicle]);
  useEffect(() => liveRef.current?.setLight(), [timeOfDay]);
  useEffect(() => liveRef.current?.start(race), [line, race]);
  useEffect(() => {
    if (repairs > 0) liveRef.current?.repair();
  }, [repairs]);

  return (
    <div
      ref={mountRef}
      className="relative w-full h-full overflow-hidden cursor-grab active:cursor-grabbing"
      aria-label="Simulation 3D Taxibe Madagascar"
    />
  );
};
