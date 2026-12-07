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
  ArticulatedPersonRig,
  createArticulatedPerson,
  createZebu,
  resetPersonPose,
  type ZebuRig
} from '../engine/malagasyCharacters';
import { BRAKE_DECEL } from '../engine/drivetrain';
import {
  createInitialPhysicsState,
  GearLabel,
  RoadQuery,
  stepVehiclePhysics
} from '../engine/vehiclePhysics';
import { buildMalagasyWorld, StopVisual } from '../engine/malagasyWorld';
import { getRouteFrame } from '../engine/tanaGeo';
import { buildTanaCity, tanaCrossStreets, tanaLandmarkObstacles, tanaSkylineHills } from '../engine/tanaCity';
import { createCityStreamer, primeCityStreamer, type Obstacle } from '../engine/city/cityStreamer';
import { shapeRoad, clearRoadsideObjects, buildRoadOverhaul, crossingZs, policeZs } from '../engine/roadOverhaul';
import { buildGhostTaxibe, GhostTaxibeRig, shortestAngle } from '../engine/ghostTaxibe';
import type { PlayerSnapshot } from '../net/protocol';
import { readGraphicsQuality } from '../engine/graphicsQuality';
import { Atmosphere, createAtmosphereSettings, setGlow, sunDirection } from '../engine/render/atmosphere';
import { PostPipeline } from '../engine/render/postPipeline';
import { enhanceSurfaces } from '../engine/render/surfaceDetail';
import { PotholeFx } from '../engine/road/potholes';
import { CameraShake } from '../engine/road/cameraShake';
import {
  makeTermini,
  ringTrafficPath,
  roadTermini,
  terminusZoneAt,
  toLocal,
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
  worldEventType: 'accident' | 'pedestrian' | 'police' | null;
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
  /** Recette (montant positif), amende ou frais d'accident (négatif) */
  onEarn: (ariary: number) => void;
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
  onLocalSnapshot?: (snap: Omit<PlayerSnapshot, 'id' | 'tSent'>) => void;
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
  mesh: THREE.Group;
  type: '2cv' | '4l' | 'brousse';
  length: number;
  lastHitTime: number;
  /** Tour du rond-point d'une gare routière en cours (abscisse s sur le trajet) */
  ring: { t: Terminus; path: RingPath; s: number } | null;
}

interface PedestrianCrossing {
  zPos: number;
  group: THREE.Group;
  rig: ArticulatedPersonRig;
  /** RN7 : le berger fait traverser ses bêtes */
  zebus: ZebuRig[];
  direction: 1 | -1;
  startedAt: number | null;
  completed: boolean;
}

interface PoliceCheckpoint {
  zPos: number;
  lightBar: THREE.Group;
  officer: THREE.Group;
  lastControlAt: number;
}

const ROUTE_LENGTH = 2400;
/** Position du taxibe au début du trajet (m) */
const START_Z = 40;
/** Distance laissée derrière le taxibe : une voiture plus proche boucherait la caméra de poursuite */
const CAMERA_ROOM = 8;

export const TaxibeCanvas3D: React.FC<TaxibeCanvas3DProps> = ({
  line,
  vehicle,
  cameraMode,
  timeOfDay,
  isPaused,
  showroom,
  repairs,
  onEarn,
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

  // Lumière, véhicule et réparations changent en route, sans reconstruire le monde ni perdre le trajet
  const vehicleRef = useRef(vehicle);
  vehicleRef.current = vehicle;
  const timeOfDayRef = useRef(timeOfDay);
  timeOfDayRef.current = timeOfDay;
  const liveRef = useRef<{ setVehicle(): void; setLight(): void; repair(): void } | null>(null);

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

    // --- 4. BUILD MADAGASCAR SCENERY, LANDMARKS, STOPS & POTHOLES ---
    const { stopVisuals, potholeField, particles } = buildMalagasyWorld(
      scene,
      line,
      road,
      routeLength,
      routeFrame ? { sectors: routeFrame.sectors, stopZ: routeFrame.stopZ } : undefined
    );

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
    const overhaul = buildRoadOverhaul(
      scene,
      line,
      road,
      routeLength,
      stopVisuals.map((s) => s.zPos),
      routeFrame ? routeFrame.sectors : undefined,
      (x, z, r) => potholeField.isNear(x, z, r),
      crossStreets
    );
    for (const t of overhaul.trees) cityObstacles.push({ x: t.x, z: t.z, r: 2.4 });

    // Gares routières des deux terminus : rond-point de demi-tour, quai, gare, parking
    buildTerminusStations(scene, line, termini, { shadows: shadowsOn });

    // Maisons de Tana générées en flux autour du bus (rangées de rue + collines)
    const skylineHills = routeFrame ? tanaSkylineHills(routeFrame) : [];
    const cityStreamer = createCityStreamer(scene, line, road, routeLength, {
      frame: routeFrame ?? undefined,
      stopZs: stopVisuals.map((s) => s.zPos),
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
    // Densité modulée par le profil graphique (Low divise par deux le trafic)
    const trafficCars: TrafficCar[] = [];
    const densityBoost = Math.max(0.85, line.trafficDensity * 1.65) * quality.trafficDensity;
    const numTraffic = Math.max(
      quality.tier === 'low' ? 10 : 18,
      Math.floor((routeLength / 2400) * 28 * densityBoost)
    );
    const trafficTypes: TrafficCar['type'][] = ['2cv', 'brousse', '4l', 'brousse', '2cv'];

    for (let t = 0; t < numTraffic; t++) {
      // Spread cars organically with slight clusters to simulate Tana congestion pockets
      const clusterOffset = Math.sin(t * 2.3) * 18;
      let zPos =
        (((t * (routeLength / numTraffic) + 95 + clusterOffset) % routeLength) + routeLength) %
        routeLength;
      const dir: 1 | -1 = t % 2 === 0 ? -1 : 1;
      // Voie libre autour du point de départ du joueur
      if (dir === 1 && zPos < START_Z + 30) zPos += 60;
      // Right-hand driving: dir = 1 uses -3.05m lane, dir = -1 uses +3.05m lane
      const baseLaneX = dir === 1 ? -3.05 : 3.05;
      const carType = trafficTypes[t % trafficTypes.length];
      // 31 à 51 km/h en ville, 42 à 68 sur la route nationale
      const flow = line.id === 'kofmad-rn7' ? 1.6 : 1.2;
      const baseSpeed =
        flow *
        (carType === 'brousse'
          ? 7.2 + (t % 3) * 1.1
          : carType === '4l'
            ? 8.5 + (t % 4) * 1.1
            : 7.8 + (t % 3) * 1.2);
      const mass = carType === 'brousse' ? 2100 : 780;
      const length = carType === 'brousse' ? 6.2 : 4.4;

      const mesh = buildMalagasyTrafficVehicle(carType, t + 1);
      scene.add(mesh);

      trafficCars.push({
        zPos,
        dir,
        laneX: baseLaneX,
        baseLaneX,
        targetLaneX: baseLaneX,
        baseSpeed,
        currentSpeed: baseSpeed,
        mass,
        mesh,
        type: carType,
        length,
        lastHitTime: 0,
        ring: null
      });
    }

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

    // Animated pedestrians wait beside and cross at three marked road crossings.
    const pedestrianCrossings: PedestrianCrossing[] = crossingZs(routeLength).map((zPos, index) => {
      const direction: 1 | -1 = index % 2 === 0 ? 1 : -1;
      const rig = createArticulatedPerson(31 + index, false);
      const group = rig.group;
      group.position.set(road.getRoadX(zPos) + direction * 8, road.getRoadY(zPos) + 0.16, zPos);
      group.rotation.y = -direction * Math.PI * 0.5;
      const zebus = line.id === 'kofmad-rn7' ? [0x6f3a20, 0xb3a591].map(createZebu) : [];
      zebus.forEach((zebu, i) => {
        zebu.group.position.set(i ? 1.5 : -1.5, 0, i ? -0.5 : 0.6);
        group.add(zebu.group);
      });
      scene.add(group);
      return { zPos, group, rig, zebus, direction, startedAt: null, completed: false };
    });

    // Police checkpoints sit on the roadside and stop heavily intoxicated drivers.
    const policeCheckpoints: PoliceCheckpoint[] = policeZs(routeLength).map((zPos) => {
      const group = new THREE.Group();
      const car = buildMalagasyTrafficVehicle('police', 0);
      car.position.y = 0.16;
      const lightBar = new THREE.Group();
      const redLight = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 0.2), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
      const blueLight = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 0.2), new THREE.MeshBasicMaterial({ color: 0x3b82f6 }));
      redLight.position.x = -0.22;
      blueLight.position.x = 0.22;
      lightBar.add(redLight, blueLight);
      lightBar.position.set(0, 1.7, 0);
      const officer = createArticulatedPerson(42, false, true).group;
      officer.position.set(2.3, 0, 0.4);
      group.add(car, lightBar, officer);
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
      return { zPos, lightBar, officer, lastControlAt: -Infinity };
    });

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

    // --- 8. SIMULATION & PHYSICS STATE (demi-tour au rond-point des gares routières) ---
    const phys = createInitialPhysicsState(START_Z, -2.6);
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
        stopZs: stopVisuals.map((s) => s.zPos),
        sectors: routeFrame ? routeFrame.sectors : undefined,
        termini,
        trafficCars
      };
    }
    const exhaustWorldPos = new THREE.Vector3();

    liveRef.current = { setVehicle, setLight, repair: () => (phys.suspensionHealth = 100) };

    let lapCount = 1;
    let boardingTimer = 0;
    let activeStopIdForCycle = '';
    let stopAlightCount = 0;
    let stopBoardCount = 0;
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
    let actionDuration = 0;
    let activeCockpitItem: CockpitAction | null = null;
    let headDrinkTilt = 0;
    const busDoorWorld = new THREE.Vector3();

    // Gares routières : terminus attendu (le demi-tour n'y compte qu'une fois par arrivée)
    let expectTerminus: Terminus['kind'] = 'end';
    let stationGreeted: Terminus | null = null;
    // Cap suivi par la caméra, lissé (continu quand le sens de marche s'inverse)
    let camYaw = 0;
    let camYawReady = false;

    // keepServed : arrêt de la gare qu'on vient de desservir à l'arrivée — il reste « fait »
    // pour le retour (pas de nouvel appel du receveur, ses passagers restés attendent le suivant)
    const resetStopsForDirection = (newDir: 1 | -1, keepServed: StopVisual | null = null) => {
      stopVisuals.forEach((sv, idx) => {
        if (idx === 0 || idx === stopVisuals.length - 1) {
          phys.fuelPercent = Math.min(100, phys.fuelPercent + 35);
        }
        if (sv === keepServed) return;
        sv.boardedThisLap = false;
        sv.alightedThisLap = false;
        const stopRoadX = road.getRoadX(sv.zPos);
        // Place waiting passengers on the right-hand sidewalk for the active direction
        const sidewalkX = stopRoadX - newDir * 6.6;
        sv.waitingRigs.forEach((rig, rIdx) => {
          rig.group.visible = true;
          const homeX = sidewalkX - newDir * (rIdx % 2) * 0.55;
          const homeZ = sv.zPos - newDir * (1.6 - rIdx * 0.85);
          rig.group.rotation.y = (newDir * Math.PI) / 2;
          sv.waitingHomePos[rIdx].set(homeX, sv.waitingHomePos[rIdx].y, homeZ);
          rig.group.position.copy(sv.waitingHomePos[rIdx]);
          resetPersonPose(rig);
        });
        sv.alightingRigs.forEach((rig) => {
          rig.group.visible = false;
          resetPersonPose(rig);
        });
      });
    };

    let lastTime = performance.now();
    // Première image : tableau de bord à jour sans attendre
    let hudAccumulator = 1;
    let placed = false;
    let netEmitAccumulator = 0;
    let animFrameId = 0;

    // --- MULTIPLAYER: GHOST TAXIBES (remote players) ---
    const ghostRigs = new Map<string, GhostTaxibeRig>();
    let lastAppliedHornPulseAt = 0;

    const syncGhosts = () => {
      const remotes = remotePlayersRef.current;
      const alive = new Set<string>();
      for (const rp of remotes) {
        alive.add(rp.id);
        let rig = ghostRigs.get(rp.id);
        if (!rig) {
          rig = buildGhostTaxibe(rp.name, rp.color);
          scene.add(rig.root);
          // Initialise render state so the ghost doesn't snap in from (0,0,0).
          rig.renderZ = rp.snapshot.z;
          rig.renderLane = rp.snapshot.laneOffset;
          rig.renderYaw = rp.snapshot.yaw;
          ghostRigs.set(rp.id, rig);
        }
        // Update targets. Yaw is unwrapped against renderYaw for smooth lerp.
        rig.targetZ = rp.snapshot.z;
        rig.targetLane = rp.snapshot.laneOffset;
        rig.targetYaw = rig.renderYaw + shortestAngle(rig.renderYaw, rp.snapshot.yaw);
        rig.targetVForward = rp.snapshot.vForward;
        rig.targetBraking = rp.snapshot.braking;
        rig.targetRouteDir = rp.snapshot.routeDir;
        rig.targetSteer = rp.snapshot.steerAngle;
        rig.lastSnapAt = rp.snapshot.tSent;
      }
      // Remove ghosts that are no longer present.
      ghostRigs.forEach((rig, id) => {
        if (!alive.has(id)) {
          scene.remove(rig.root);
          rig.dispose();
          ghostRigs.delete(id);
        }
      });
      // Apply latest horn pulse flash.
      const pulse = remoteHornPulseRef.current;
      if (pulse && pulse.at !== lastAppliedHornPulseAt) {
        lastAppliedHornPulseAt = pulse.at;
        const rig = ghostRigs.get(pulse.id);
        if (rig) rig.lastHornAt = performance.now();
      }
    };

    const updateGhosts = (dt: number, nowMs: number) => {
      // Classic entity interpolation: snapshots at 10Hz, so target ~100ms
      // in the past. We lerp exponentially toward the latest snapshot
      // and add linear extrapolation using vForward/routeDir when the
      // snapshot is older than the render delay.
      const RENDER_DELAY_MS = 100;
      const MAX_EXTRAPOLATE_MS = 400;
      const alpha = 1 - Math.exp(-dt * 11); // smoothing factor
      ghostRigs.forEach((rig) => {
        const age = Math.max(0, nowMs - rig.lastSnapAt);
        let predictedZ = rig.targetZ;
        if (age > RENDER_DELAY_MS) {
          const extrapolateMs = Math.min(age - RENDER_DELAY_MS, MAX_EXTRAPOLATE_MS);
          predictedZ += rig.targetVForward * rig.targetRouteDir * (extrapolateMs / 1000);
        }
        rig.renderZ += (predictedZ - rig.renderZ) * alpha;
        rig.renderLane += (rig.targetLane - rig.renderLane) * alpha;
        rig.renderYaw += (rig.targetYaw - rig.renderYaw) * alpha;

        const rX = road.getRoadX(rig.renderZ);
        const rY = road.getRoadY(rig.renderZ);
        rig.root.position.set(rX + rig.renderLane, rY + 0.04, rig.renderZ);
        rig.root.rotation.order = 'YXZ';
        rig.root.rotation.y = rig.renderYaw;

        // Wheel spin proxy: forward speed → angular velocity on ground wheels.
        const spin = (rig.targetVForward / 0.42) * dt;
        for (let w = 0; w < rig.wheelMeshes.length; w++) {
          rig.wheelMeshes[w].rotation.x += spin;
        }

        // Brake lights
        if (rig.targetBraking) {
          rig.brakeLightMat.emissive.setHex(0xff1e1e);
          rig.brakeLightMat.emissiveIntensity = 1.8;
        } else {
          rig.brakeLightMat.emissive.setHex(0x450a0a);
          rig.brakeLightMat.emissiveIntensity = 0.35;
        }

        // Horn flash: pulse the name label scale.
        const sinceHorn = nowMs - rig.lastHornAt;
        const hornPulse = sinceHorn >= 0 && sinceHorn < 500 ? 1 + Math.sin((sinceHorn / 500) * Math.PI) * 0.3 : 1;
        rig.nameSprite.scale.set(5.0 * hornPulse, 1.25 * hornPulse, 1);
      });
    };

    // --- 9. MAIN GAME LOOP ---
    const animate = (now: number) => {
      animFrameId = requestAnimationFrame(animate);
      // Après un long chargement, l'horodatage de la première image peut précéder lastTime
      const dt = THREE.MathUtils.clamp((now - lastTime) / 1000, 0.001, 0.05);
      lastTime = now;

      // Même derrière le menu, un premier pas met le taxibe et la caméra en place
      if (!isPausedRef.current || !placed) {
        placed = true;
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
            worldEventMessage = crossing.zebus.length
              ? 'Misy omby miampita ny lalana: miadana!'
              : "Misy mpandeha an-tongotra eo amin'ny lalan-kiampita: miadana!";
            worldEventType = 'pedestrian';
            worldEventTimer = 3;
          }
          if (crossing.startedAt === null) continue;
          const progress = THREE.MathUtils.clamp((now - crossing.startedAt) / 5200, 0, 1);
          const pedestrianX = crossing.direction * THREE.MathUtils.lerp(8, -8, progress);
          crossing.group.position.set(
            road.getRoadX(crossing.zPos) + pedestrianX,
            road.getRoadY(crossing.zPos) + (Math.abs(pedestrianX) > 6.2 ? 0.16 : 0.04),
            crossing.zPos
          );
          crossing.group.rotation.y = -crossing.direction * Math.PI * 0.5;
          animatePersonWalk(crossing.rig, progress * Math.PI * 8, 0.72);
          crossing.zebus.forEach((zebu, i) => animateZebuWalk(zebu, progress * Math.PI * (14 + i)));
          const ahead = (crossing.zPos - phys.z) * phys.routeDir;
          pedestrianInRoad ||=
            progress > 0.12 && progress < 0.9 && ahead > 0 && ahead < 8 + phys.vForward ** 2 / (1.6 * BRAKE_DECEL);
          if (progress >= 1) {
            crossing.startedAt = null;
            crossing.completed = true;
            // Resté sur l'autre trottoir, il retraversera au prochain passage
            crossing.direction = crossing.direction === 1 ? -1 : 1;
            resetPersonPose(crossing.rig);
          }
        }
        policeCheckpoints.forEach((checkpoint) => {
          checkpoint.lightBar.visible = Math.sin(now * 0.012) > -0.2;
          checkpoint.officer.lookAt(taxibe.root.position);
        });
        if (pedestrianInRoad) {
          isThrottle = false;
          isBrake = Math.abs(phys.vForward) > 0.3;
        }

        // A high blood-alcohol level triggers a forced roadside sobriety check.
        if (!activePoliceCheckpoint && intoxication >= 55) {
          activePoliceCheckpoint = policeCheckpoints.find(
            (checkpoint) => Math.abs(phys.z - checkpoint.zPos) < 68 && now - checkpoint.lastControlAt > 45000
          ) ?? null;
          if (activePoliceCheckpoint) {
            activePoliceCheckpoint.lastControlAt = now;
            policeHoldTimer = 0;
            worldEventMessage = "Fisavana polisy: mijanòna eo amin'ny sisin-dalana, aza miainga!";
            worldEventType = 'police';
            worldEventTimer = 8;
          }
        }
        if (activePoliceCheckpoint) {
          isThrottle = false;
          isBrake = Math.abs(phys.vForward) > 0.7;
          worldEventMessage = 'Fisavana polisy: ajanòny tsara ny taxibe.';
          worldEventType = 'police';
          worldEventTimer = 1.1;
          if (Math.abs(phys.vForward) <= 0.7) {
            phys.vForward = 0;
            phys.vLateral = 0;
            policeHoldTimer += dt;
            if (policeHoldTimer >= 4.5) {
              const fine = 1200;
              onEarnRef.current(-fine);
              intoxication = Math.min(intoxication, 10);
              stress = Math.min(100, stress + 14);
              worldEventMessage = `Vita ny fisavana: tsy mamo intsony ianao. Lamandy ${fine.toLocaleString('fr-FR')} Ar.`;
              worldEventType = 'police';
              worldEventTimer = 6;
              activePoliceCheckpoint = null;
              policeHoldTimer = 0;
            } else {
              worldEventMessage = `Fitsapana fahamamoana… ${Math.ceil(4.5 - policeHoldTimer)} s`;
              worldEventType = 'police';
              worldEventTimer = 1;
            }
          }
        }

        let totalYaw = 0;
        let activeRoadYaw = 0;
        let activeRoadPitch = 0;

        {
          // Physique 4 roues ; aux terminus, vraie manœuvre autour du rond-point de la gare
          const stepRes = stepVehiclePhysics(
            phys,
            {
              throttle: isThrottle,
              brake: isBrake,
              left: isLeft,
              right: isRight,
              handbrake: isHandbrake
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
            termini
          );

          soundEngine.updateEngineHum(phys.rpm, isThrottle, isPausedRef.current);

          // Nids-de-poule : on voit, on entend et on sent chaque choc
          if (stepRes.impacts.length > 0) {
            const travelYaw = stepRes.roadYaw + phys.headingRel;
            impactFwd.set(Math.sin(travelYaw), 0, Math.cos(travelYaw));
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
            activeStopIdForCycle = '';
            const gareStop = turned.kind === 'end' ? stopVisuals[stopVisuals.length - 1] : stopVisuals[0];
            const gareServed = gareStop && gareStop.boardedThisLap ? gareStop : null;
            resetStopsForDirection(phys.routeDir, gareServed);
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
          totalYaw = stepRes.roadYaw + phys.headingRel;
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
        const brakingActive = isBrake && !phys.isReversing;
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
          isThrottle || phys.rpm > 2000,
          Math.abs(phys.vForward),
          phys.surfaceType === 'laterite' || phys.isDrifting,
          taxibe.root.position,
          line.hasJacarandas,
          phys.routeDir
        );

        overhaul.update(dt, phys.z);
        cityStreamer.update(phys.z);

        // --- MULTIPLAYER TICK ---
        syncGhosts();
        updateGhosts(dt, now);

        // Emit local snapshot at ~10Hz to the network layer.
        netEmitAccumulator += dt;
        if (netEmitAccumulator >= 0.1 && onLocalSnapshotRef.current) {
          netEmitAccumulator = 0;
          onLocalSnapshotRef.current({
            z: phys.z,
            laneOffset: phys.laneOffset,
            yaw: totalYaw,
            vForward: phys.vForward,
            routeDir: phys.routeDir,
            braking: brakingActive,
            steerAngle: phys.steerAngle
          });
        }

        // --- INTELLIGENT TRAFFIC UPDATE (FOLLOWING, QUEUING, OVERTAKING & COLLISIONS) ---
        // Au bout de la ligne, les voitures font le tour du rond-point de la gare routière et
        // repartent en sens inverse : plus de téléportation ni de voitures figées au terminus.
        const playerMass = 2350 + passengersOnBoard * 72;
        const playerSpeedSigned = phys.vForward * (phys.routeDir === 1 ? 1 : -1);
        const playerX = road.getRoadX(phys.z) + phys.laneOffset;

        for (let i = 0; i < trafficCars.length; i++) {
          const car = trafficCars[i];
          car.mesh.visible = true;
          let minAheadGap = Infinity;
          let aheadSpeed = car.baseSpeed;
          let blockedByStoppedBus = false;
          let targetSpeed = car.baseSpeed;

          if (car.ring) {
            // --- Tour du rond-point : on suit la voiture de devant, on cède au taxibe ---
            const ring = car.ring;
            for (let j = 0; j < trafficCars.length; j++) {
              if (i === j) continue;
              const other = trafficCars[j];
              let gap = Infinity;
              if (other.ring) {
                if (other.ring.t === ring.t && other.ring.s > ring.s) {
                  gap = other.ring.s - ring.s - (car.length + other.length) * 0.5;
                }
              } else if (other.dir === -ring.t.arriveDir) {
                // Voiture qui vient de ressortir sur la voie de retour
                const away = ring.path.qJoin - toLocal(ring.t, 0, other.zPos).q;
                if (away > -2 && away < 30 && Math.abs(other.laneX - other.baseLaneX) < 1.5) {
                  gap = ring.path.length - ring.s + away - (car.length + other.length) * 0.5;
                }
              }
              if (gap < minAheadGap) {
                minAheadGap = gap;
                aheadSpeed = other.currentSpeed;
              }
            }
            for (const ds of [2.5, 5.5, 8.5, 11.5, 14.5]) {
              const p = ring.path.at(ring.s + ds);
              if (Math.hypot(p.x - playerX, p.z - phys.z) < 3.6) {
                const gap = ds - car.length * 0.5 - 1.2;
                if (gap < minAheadGap) {
                  minAheadGap = gap;
                  aheadSpeed = 0;
                }
                break;
              }
            }
            targetSpeed = Math.min(car.baseSpeed, 6.2);
          } else {
            const ti = car.dir === 1 ? 1 : 0;
            const towards = termini[ti];
            const toJoin = ringPaths[ti].qJoin - toLocal(towards, 0, car.zPos).q;
            const nearStation = toJoin < 75;

            // 1. Voitures devant dans le même sens (et celles déjà engagées au rond-point)
            for (let j = 0; j < trafficCars.length; j++) {
              if (i === j) continue;
              const other = trafficCars[j];
              if (other.ring) {
                if (other.ring.t === towards && toJoin < 45) {
                  const gap = toJoin + other.ring.s - (car.length + other.length) * 0.5;
                  if (gap < minAheadGap) {
                    minAheadGap = gap;
                    aheadSpeed = other.currentSpeed;
                  }
                }
                continue;
              }
              if (other.dir !== car.dir) continue;
              if (Math.abs(other.laneX - car.laneX) > 1.85) continue;

              const dzAhead = (other.zPos - car.zPos) * car.dir;
              if (dzAhead > 0 && dzAhead < minAheadGap) {
                minAheadGap = dzAhead - (car.length + other.length) * 0.5;
                aheadSpeed = other.currentSpeed;
              }
            }

            // 2. Taxibe du joueur devant dans la même voie (dans tous les sens aux abords des gares)
            if (phys.routeDir === car.dir || nearStation) {
              const dzPlayer = (phys.z - car.zPos) * car.dir;
              if (dzPlayer > 0 && Math.abs(phys.laneOffset - car.laneX) < 2.15) {
                const bumperGap = dzPlayer - (car.length * 0.5 + 3.4) - CAMERA_ROOM;
                if (bumperGap < minAheadGap) {
                  minAheadGap = bumperGap;
                  aheadSpeed = phys.routeDir === car.dir ? Math.max(0, phys.vForward) : 0;
                  if (aheadSpeed < 1.5) {
                    blockedByStoppedBus = true;
                  }
                }
              }
            }

            // Piétons ou zébus engagés : on s'arrête avant le passage
            for (const crossing of pedestrianCrossings) {
              const gap = (crossing.zPos - car.zPos) * car.dir - car.length * 0.5;
              if (crossing.startedAt !== null && gap > 0 && gap < minAheadGap) {
                minAheadGap = gap;
                aheadSpeed = 0;
              }
            }

            // 3. Overtaking / squeezing past stopped bus if oncoming lane is clear, or yielding to honk
            //    (aux abords d'une gare, chacun reste dans sa voie)
            let desiredLane = car.baseLaneX;
            if (nearStation) {
              desiredLane = car.baseLaneX;
            } else if (honkScatterRef.current > 0 && Math.abs(car.zPos - phys.z) < 28 && car.dir === phys.routeDir) {
              // Pull slightly closer to curb when player honks
              desiredLane = car.baseLaneX - car.dir * 0.65;
            } else if (blockedByStoppedBus && minAheadGap < 18 && minAheadGap > 2) {
              // Check if oncoming lane is clear before squeezing past
              let oncomingClear = true;
              for (let k = 0; k < trafficCars.length; k++) {
                const opp = trafficCars[k];
                if (opp.ring || opp.dir === car.dir) continue;
                const relZ = (opp.zPos - car.zPos) * car.dir;
                if (relZ > -10 && relZ < 58) {
                  oncomingClear = false;
                  break;
                }
              }
              if (oncomingClear) {
                desiredLane = -car.dir * 0.45; // Squeeze near center line
              }
            }

            car.targetLaneX = desiredLane;
            car.laneX = THREE.MathUtils.lerp(car.laneX, car.targetLaneX, dt * 2.6);
            // On ralentit en arrivant au rond-point
            if (toJoin < 45) targetSpeed = Math.min(targetSpeed, 5.2 + Math.max(0, toJoin) * 0.1);
          }

          // 4. Longitudinal speed controller (IDM-style safe braking to zero in traffic jams)
          const safeStopGap = 4.2;
          const cautionDist = 17.5;
          if (minAheadGap < cautionDist) {
            if (minAheadGap <= safeStopGap) {
              targetSpeed = 0;
            } else {
              const ratio = (minAheadGap - safeStopGap) / (cautionDist - safeStopGap);
              targetSpeed = Math.min(targetSpeed, aheadSpeed * 0.9 + car.baseSpeed * ratio * 0.55);
            }
          }

          const accelRate = targetSpeed < car.currentSpeed ? 6.5 : 2.4;
          car.currentSpeed = THREE.MathUtils.lerp(car.currentSpeed, targetSpeed, dt * accelRate);
          if (car.currentSpeed < 0.08 && targetSpeed === 0) {
            car.currentSpeed = 0;
          }

          // 5. Avance : sur la ligne, puis autour du rond-point, puis retour dans l'autre sens
          if (car.ring) {
            const ring = car.ring;
            ring.s += car.currentSpeed * dt;
            if (ring.s >= ring.path.length) {
              const over = ring.s - ring.path.length;
              car.dir = car.dir === 1 ? -1 : 1;
              car.baseLaneX = car.dir === 1 ? -3.05 : 3.05;
              car.laneX = car.baseLaneX;
              car.targetLaneX = car.baseLaneX;
              car.zPos = ring.t.cz + ring.t.arriveDir * (ring.path.qJoin - over);
              car.ring = null;
            }
          } else {
            car.zPos += car.dir * car.currentSpeed * dt;
            const ti = car.dir === 1 ? 1 : 0;
            const q = toLocal(termini[ti], 0, car.zPos).q;
            if (q >= ringPaths[ti].qJoin) {
              car.ring = { t: termini[ti], path: ringPaths[ti], s: q - ringPaths[ti].qJoin };
            }
          }

          if (car.ring) {
            const p = car.ring.path.at(car.ring.s);
            car.zPos = p.z;
            car.laneX = p.x - road.getRoadX(p.z);
            car.mesh.position.set(p.x, car.ring.t.y + 0.05, p.z);
            car.mesh.rotation.order = 'YXZ';
            car.mesh.rotation.y = p.yaw;
            car.mesh.rotation.x = 0;
          } else {
            const cX = road.getRoadX(car.zPos);
            const cY = road.getRoadY(car.zPos);
            const cYaw = Math.atan2(road.getRoadSlopeX(car.zPos), 1);
            const cPitch = -Math.atan2(
              (road.getRoadY(car.zPos + 1.5) - road.getRoadY(car.zPos - 1.5)) / 3,
              1
            );

            car.mesh.position.set(cX + car.laneX, cY + 0.05, car.zPos);
            car.mesh.rotation.order = 'YXZ';
            car.mesh.rotation.y = car.dir === 1 ? cYaw : cYaw + Math.PI;
            car.mesh.rotation.x = car.dir === 1 ? cPitch : -cPitch;
          }

          // Impulse collision check
          const dz = phys.z - car.zPos;
          const dx = phys.laneOffset - car.laneX;
          const halfLenSum = car.type === 'brousse' ? 4.8 : 4.2;
          const halfWidthSum = car.type === 'brousse' ? 2.0 : 1.75;
          const touching = car.ring
            ? Math.hypot(dx, dz) < (car.type === 'brousse' ? 4.2 : 3.7)
            : Math.abs(dz) < halfLenSum && Math.abs(dx) < halfWidthSum;

          if (touching && now - car.lastHitTime > 1400) {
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

            if (!car.ring) {
              car.zPos = THREE.MathUtils.clamp(
                car.zPos - Math.sign(dz || 1) * 5.2,
                -60,
                routeLength + 60
              );
            }
            car.currentSpeed *= 0.3;

            soundEngine.playLavakaHit();
            if (now - lastAccidentAt > 1800) {
              lastAccidentAt = now;
              const repairCost = Math.min(2200, Math.round(350 + impactKmh * 32));
              onEarnRef.current(-repairCost);
              phys.vForward *= impactKmh > 25 ? 0.28 : 0.62;
              stress = Math.min(100, stress + 18);
              worldEventMessage = `LOZA — nifandona tamin'ny ${Math.round(impactKmh)} km/h. Simba ny taxibe, saran'ny fanamboarana: ${repairCost.toLocaleString('fr-FR')} Ar.`;
              worldEventType = 'accident';
              worldEventTimer = 6;
              receveurMessage = 'Loza e! Nifandona isika! Miadana ary aza manakaiky loatra ny fiara eo aloha!';
            }
            receveurMood = 'warn';
          }
        }

        // --- BUS STOPS & ANIMATED ALIGHTING / BOARDING (CURBSIDE FOR CURRENT DIRECTION) ---
        let activeStop: StopVisual | null = null;
        let nextStop = stopVisuals[0];
        let minAheadDist = Infinity;

        for (const sv of stopVisuals) {
          if (!sv.boardedThisLap && activeStopIdForCycle !== sv.stopId) {
            sv.waitingRigs.forEach((rig, idx) => {
              rig.rightArm.rotation.z = -0.35 + Math.sin(now * 0.006 + idx) * 0.28;
            });
          }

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
              Math.max(0, spec.capacity + 2 - remainingAfterAlight)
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
                rig.group.rotation.y = Math.atan2(targetX - busDoorWorld.x, targetZ - busDoorWorld.z);
                animatePersonWalk(rig, localP * 14 + i);
              }
            }
            receveurMessage = `Midina eto ${activeStop.name} ny mpandeha ${stopAlightCount}... Mialà tsara tompoko!`;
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
                animatePersonWalk(rig, localP * 14 + i);
              }
            }
            receveurMessage = `Miakatra eto ${activeStop.name} ny mpandeha ${stopBoardCount}... (+${line.fareAriary} Ar isan'olona)`;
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
              spec.capacity + 2,
              passengersOnBoard + stopBoardCount
            );
            const fareGain = stopBoardCount * line.fareAriary;
            onEarnRef.current(fareGain);

            soundEngine.playAriaryCollect();
            setTimeout(() => {
              soundEngine.playKapokaRoa();
            }, 260);

            receveurMessage = `Kapoka roa! ${stopAlightCount} nidina, ${stopBoardCount} niakatra (+${fareGain.toLocaleString(
              'fr-FR'
            )} Ar). Mandeha Ra-Chauffeur!`;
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
      ghostRigs.forEach((rig) => {
        scene.remove(rig.root);
        rig.dispose();
      });
      ghostRigs.clear();
      cityStreamer.dispose();
      post?.dispose();
      atmosphere.dispose();
      renderer.dispose();
    };
  }, [line]);

  useEffect(() => liveRef.current?.setVehicle(), [vehicle]);
  useEffect(() => liveRef.current?.setLight(), [timeOfDay]);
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
