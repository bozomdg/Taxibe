import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  ArrowLeft,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  ExternalLink,
  Map as MapIcon,
  MapPin,
  Navigation,
  Sun,
  Sunset
} from 'lucide-react';
import type { TaxibeLine, TaxibeVehicleSpec } from '../data/madagascarData';
import { buildMalagasyTaxibe, setGauges } from '../engine/malagasyBusModels';
import { shiftGear } from '../engine/drivetrain';
import { padReader } from '../engine/gamepad';
import { readGraphicsQuality } from '../engine/graphicsQuality';
import { Atmosphere, createAtmosphereSettings, sunDirection } from '../engine/render/atmosphere';
import { PostPipeline } from '../engine/render/postPipeline';
import { enhanceSurfaces } from '../engine/render/surfaceDetail';
import { soundEngine } from '../utils/soundEffects';
import { REAL_MAP_SECTORS, sectorToLatLon } from '../engine/realMap/sectors';
import {
  buildSectorWorld,
  ROAD_KIND_LABEL,
  type MiniMapData,
  type SectorWorld
} from '../engine/realMap/buildSectorWorld';
import {
  createFreeRoamState,
  settleOnGround,
  stepFreeRoam,
  type FreeRoamState,
  type VehicleDims
} from '../engine/realMap/freeRoamPhysics';

type CamMode = 'chase' | 'cockpit' | 'drone';

interface RealMapHud {
  speedKmh: number;
  gear: string;
  rpm: number;
  street: string;
  streetKind: string;
  quartier: string;
  landmark: string | null;
  lat: number;
  lon: number;
  bearing: number;
  surface: FreeRoamState['surface'];
  grade: number;
  altitude: number;
  boundary: boolean;
}

interface RealMapViewProps {
  vehicle: TaxibeVehicleSpec;
  line: TaxibeLine;
  timeOfDay: 'golden' | 'midday';
  sectorId?: string;
  onExit: () => void;
}

const lerpAngle = (a: number, b: number, t: number) => {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

/** Cap boussole (degrés, 0 = nord, sens horaire) depuis le cap du jeu */
const toBearing = (heading: number) => ((((Math.PI - heading) * 180) / Math.PI) % 360 + 360) % 360;

const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];

export const RealMapView: React.FC<RealMapViewProps> = ({ vehicle, line, timeOfDay, sectorId, onExit }) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const bigMapRef = useRef<HTMLCanvasElement | null>(null);
  const [loading, setLoading] = useState<string | null>('Chargement des données OpenStreetMap…');
  const [error, setError] = useState<string | null>(null);
  const [hud, setHud] = useState<RealMapHud | null>(null);
  const [camMode, setCamMode] = useState<CamMode>('chase');
  const [bigMapOpen, setBigMapOpen] = useState(false);
  const [sectorName, setSectorName] = useState('');
  const [attribution, setAttribution] = useState('');
  const [tod, setTod] = useState<'golden' | 'midday'>(timeOfDay);
  const timeOfDayRef = useRef(tod);
  timeOfDayRef.current = tod;
  const applyTimeOfDayRef = useRef<((golden: boolean) => void) | null>(null);

  const camModeRef = useRef<CamMode>(camMode);
  camModeRef.current = camMode;
  const bigMapOpenRef = useRef(bigMapOpen);
  bigMapOpenRef.current = bigMapOpen;
  const touchRef = useRef({ throttle: false, brake: false, left: false, right: false });
  const minimapDataRef = useRef<MiniMapData | null>(null);
  const playerRef = useRef<{ x: number; z: number; heading: number } | null>(null);
  const teleportRef = useRef<((x: number, z: number) => void) | null>(null);

  const sector = REAL_MAP_SECTORS.find((s) => s.id === sectorId) ?? REAL_MAP_SECTORS[0];

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    let disposed = false;
    let animId = 0;
    let world: SectorWorld | null = null;
    const quality = readGraphicsQuality();

    // ---------------------------------------------------------------- Rendu
    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(60, container.clientWidth / Math.max(1, container.clientHeight), 0.3, 3200);
    // L'anticrénelage (MSAA ×4) est fait dans la PostPipeline, pas sur le canvas
    const renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false
    });
    const dprCap = quality.tier === 'ultra' ? 2 : quality.tier === 'high' ? 1.6 : quality.tier === 'medium' ? 1.25 : 1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, dprCap));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = quality.tier !== 'low';
    renderer.shadowMap.type = THREE.PCFShadowMap; // douces depuis r182
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // Post-traitement HDR ; null en « low » → rendu direct avec brouillard classique
    const post = PostPipeline.create(renderer, scene, camera, { tier: quality.tier });
    const atmosphere = new Atmosphere(renderer, scene, {
      tier: quality.tier,
      sceneFog: !post,
      exposureBoost: quality.postExposureBoost
    });
    post?.setAtmosphere(atmosphere, quality.postExposureBoost);

    const ambient = new THREE.AmbientLight();
    const hemi = new THREE.HemisphereLight();
    const sun = new THREE.DirectionalLight();
    const sunDir = new THREE.Vector3();
    scene.add(ambient, hemi);

    /** Éclairage changeable en jeu sans reconstruire la ville */
    const applyTimeOfDay = (golden: boolean) => {
      // Soleil couchant bas à l'ouest (x = est, z = sud) / soleil haut légèrement au nord (hémisphère sud)
      const dir = golden ? sunDirection(-100, 14) : new THREE.Vector3(0.25, 0.92, -0.3).normalize();
      const settings = createAtmosphereSettings(golden ? 'golden' : 'day', dir, {
        groundHex: '#7a6656',
        fogDensity: golden ? 0.00105 : 0.0009,
        fogFalloff: 0.012,
        fogBaseY: 0
      });
      atmosphere.apply(settings, { sun, hemi, ambient });
      sunDir.copy(settings.sunDir);
    };
    applyTimeOfDay(timeOfDayRef.current === 'golden');
    applyTimeOfDayRef.current = applyTimeOfDay;

    sun.castShadow = renderer.shadowMap.enabled;
    const shadowSize = quality.tier === 'ultra' ? 4096 : quality.tier === 'high' ? 2048 : 1024;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 400;
    const sd = quality.tier === 'ultra' ? 120 : 90;
    sun.shadow.camera.left = -sd;
    sun.shadow.camera.right = sd;
    sun.shadow.camera.top = sd;
    sun.shadow.camera.bottom = -sd;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    scene.add(sun, sun.target);

    // ---------------------------------------------------------- Taxibe
    const taxibe = buildMalagasyTaxibe(vehicle, line);
    taxibe.root.visible = false;
    scene.add(taxibe.root);
    const dims: VehicleDims = {
      wheelBase: taxibe.wheelBase,
      trackWidth: taxibe.trackWidth,
      wheelRadius: taxibe.wheelRadius,
      halfLength: taxibe.wheelBase / 2 + 1.05,
      halfWidth: taxibe.trackWidth / 2 + 0.12
    };
    taxibe.seatedPassengers.forEach((p, i) => (p.visible = i < 7));

    let state: FreeRoamState | null = null;
    let camYaw = 0;

    // ---------------------------------------------------------- Entrées
    const keys: Record<string, boolean> = {};
    const readGamepad = padReader();
    const cycleCamera = () => setCamMode((m) => (m === 'chase' ? 'cockpit' : m === 'cockpit' ? 'drone' : 'chase'));
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      keys[e.code] = true;
      if (e.code === 'KeyC') cycleCamera();
      if (e.code === 'KeyM') setBigMapOpen((o) => !o);
      if (e.code === 'Escape') setBigMapOpen(false);
      if (e.code === 'KeyH' || e.code === 'Space') {
        e.preventDefault();
        soundEngine.playKlaxon();
      }
      if (e.code === 'KeyR' && world && state) {
        const snap = world.snapToRoad(state.x, state.z);
        if (snap) placeAt(snap.x, snap.z, snap.heading);
      }
      if (e.code.startsWith('Arrow')) e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keys[e.code] = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    const placeAt = (x: number, z: number, heading: number) => {
      if (!world) return;
      state = createFreeRoamState(x, z, heading);
      settleOnGround(state, world, dims);
      camYaw = heading;
      camera.userData.snap = true;
    };
    teleportRef.current = (x, z) => {
      if (!world) return;
      const snap = world.snapToRoad(x, z);
      if (snap) placeAt(snap.x, snap.z, snap.heading);
    };

    // ---------------------------------------------------------- Chargement
    (async () => {
      try {
        const data = await sector.load();
        if (disposed) return;
        setSectorName(data.name);
        setAttribution(data.attribution);
        setLoading(`Construction de ${data.buildings.length.toLocaleString('fr-FR')} bâtiments et ${data.roads.length.toLocaleString('fr-FR')} rues…`);
        await new Promise((r) => setTimeout(r, 40));
        if (disposed) return;
        world = buildSectorWorld(data, quality.tier);
        if (disposed) {
          world.dispose();
          return;
        }
        scene.add(world.group);
        enhanceSurfaces(scene, renderer, { tier: quality.tier });
        minimapDataRef.current = world.minimap;
        placeAt(world.spawn.x, world.spawn.z, world.spawn.heading);
        taxibe.root.visible = true;
        setLoading(null);
      } catch (err) {
        console.error('[carte-réelle]', err);
        if (!disposed) setError(err instanceof Error ? err.message : String(err));
      }
    })();

    // ---------------------------------------------------------- Boucle
    let last = performance.now();
    let hudTimer = 0;
    let mapTimer = 0;
    const camTarget = new THREE.Vector3();
    const lookTarget = new THREE.Vector3();
    const eye = new THREE.Vector3();

    const drawMinimap = (s: FreeRoamState, mm: MiniMapData) => {
      const canvas = minimapRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const size = canvas.width;
      const r = size / 2;
      ctx.save();
      ctx.clearRect(0, 0, size, size);
      ctx.beginPath();
      ctx.arc(r, r, r - 1, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = '#efe7da';
      ctx.fillRect(0, 0, size, size);
      const zoom = r / (210 * mm.pxPerM);
      ctx.translate(r, r);
      ctx.rotate(s.heading + Math.PI);
      ctx.scale(zoom, zoom);
      ctx.translate(-(s.x - mm.minX) * mm.pxPerM, -(s.z - mm.minZ) * mm.pxPerM);
      ctx.drawImage(mm.base, 0, 0);
      ctx.restore();
      // Taxibe (toujours vers le haut)
      ctx.save();
      ctx.translate(r, r);
      ctx.fillStyle = '#E05A2B';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -11);
      ctx.lineTo(8, 9);
      ctx.lineTo(0, 4);
      ctx.lineTo(-8, 9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Nord
      const nx = -Math.sin(s.heading) * (r - 14);
      const ny = Math.cos(s.heading) * (r - 14);
      ctx.fillStyle = '#1C1613';
      ctx.beginPath();
      ctx.arc(nx, ny, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('N', nx, ny + 0.5);
      ctx.restore();
    };

    const animate = () => {
      animId = requestAnimationFrame(animate);
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      atmosphere.update(dt);
      atmosphere.sky.position.copy(camera.position);
      if (!world || !state) {
        if (post) post.render(dt);
        else renderer.render(scene, camera);
        return;
      }
      const s = state;
      const paused = bigMapOpenRef.current;
      const t = touchRef.current;
      const pad = readGamepad();
      const gas = keys.ArrowUp || keys.KeyW || keys.KeyZ || t.throttle;
      const left = keys.ArrowLeft || keys.KeyA || keys.KeyQ || t.left;
      const right = keys.ArrowRight || keys.KeyD || t.right;
      const inputs = {
        throttle: paused ? 0 : gas ? 1 : pad.throttle,
        brake: paused ? 0 : keys.ArrowDown || keys.KeyS || t.brake ? 1 : pad.brake,
        steer: paused ? 0 : THREE.MathUtils.clamp((left ? 1 : 0) - (right ? 1 : 0) + pad.steer, -1, 1),
        handbrake: !paused && (keys.ShiftLeft || keys.ShiftRight || keys.KeyX)
      };
      if (gas) s.manual = false;
      if (!paused) {
        if (pad.pressed('up')) shiftGear(s, 1, s.speed, dims.wheelRadius);
        if (pad.pressed('down')) shiftGear(s, -1, s.speed, dims.wheelRadius);
        if (pad.pressed('camera')) cycleCamera();
        if (pad.pressed('horn')) soundEngine.playKlaxon();
      }
      if (!paused) stepFreeRoam(s, inputs, vehicle, dims, world, dt);
      if (s.impact > 3) soundEngine.playLavakaHit();
      s.impact = 0;
      soundEngine.updateEngineHum(s.rpm, Boolean(inputs.throttle), paused);
      playerRef.current = { x: s.x, z: s.z, heading: s.heading };

      // Taxibe
      taxibe.root.position.set(s.x, s.y, s.z);
      taxibe.root.rotation.order = 'YXZ';
      taxibe.root.rotation.set(-s.groundPitch, s.heading, s.groundRoll);
      const rough = s.surface === 'laterite' ? 0.025 : s.surface === 'cobble' ? 0.012 : 0.003;
      const speedK = Math.min(1, Math.abs(s.speed) / 8);
      taxibe.chassis.position.y = Math.sin(now * 0.031) * rough * speedK;
      taxibe.chassis.rotation.x = s.bodyPitch;
      taxibe.chassis.rotation.z = s.bodyRoll + Math.cos(now * 0.027) * rough * speedK * 0.6;
      taxibe.steeringWheel.rotation.z = -s.steer * 3.8;
      taxibe.frontSteerPivots[0].rotation.y = s.steer * 1.04;
      taxibe.frontSteerPivots[1].rotation.y = s.steer * 0.96;
      taxibe.wheelMeshes.forEach((w) => (w.rotation.x = s.wheelSpin));
      const braking = inputs.brake && !s.isReversing;
      taxibe.brakeLightMat.emissive.setHex(braking ? 0xff1e1e : 0x450a0a);
      taxibe.brakeLightMat.emissiveIntensity = braking ? 1.8 : 0.35;
      taxibe.reverseLightMat.emissive.setHex(s.isReversing ? 0xffffff : 0x000000);
      taxibe.reverseLightMat.emissiveIntensity = s.isReversing ? 1.5 : 0;

      // Caméra
      const mode = camModeRef.current;
      const snap = camera.userData.snap === true || camera.userData.lastMode !== mode;
      camera.userData.snap = false;
      camera.userData.lastMode = mode;
      camYaw = snap ? s.heading : lerpAngle(camYaw, s.heading, 1 - Math.exp(-4.5 * dt));
      const p = taxibe.root.position;
      taxibe.driverHead.visible = mode !== 'cockpit';
      setGauges(taxibe, Math.abs(s.speed) * 3.6, s.rpm);
      if (mode === 'cockpit') {
        eye.copy(taxibe.driverEyeLocal);
        taxibe.chassis.localToWorld(eye);
        camera.position.copy(eye);
        lookTarget.set(0.42 + s.steer * 6, -1, 28);
        taxibe.chassis.localToWorld(lookTarget);
        camera.lookAt(lookTarget);
        if (camera.near !== 0.05) {
          camera.near = 0.05;
          camera.updateProjectionMatrix();
        }
      } else {
        const far = mode === 'drone';
        const back = far ? 30 : 10.6;
        const upH = far ? 36 : 4.75;
        camTarget.set(p.x - Math.sin(camYaw) * back, p.y + upH, p.z - Math.cos(camYaw) * back);
        camTarget.y = Math.max(camTarget.y, world.heightAt(camTarget.x, camTarget.z) + 1.6);
        if (snap) camera.position.copy(camTarget);
        else camera.position.lerp(camTarget, 1 - Math.exp(-(far ? 5 : 10) * dt));
        camera.lookAt(p.x + Math.sin(camYaw) * (far ? 22 : 15), p.y + (far ? 0 : 2.1), p.z + Math.cos(camYaw) * (far ? 22 : 15));
        if (camera.near !== 0.3) {
          camera.near = 0.3;
          camera.updateProjectionMatrix();
        }
      }

      atmosphere.sky.position.copy(camera.position);
      sun.position.set(p.x + sunDir.x * 220, p.y + sunDir.y * 220, p.z + sunDir.z * 220);
      sun.target.position.set(p.x, p.y, p.z);
      sun.target.updateMatrixWorld();

      // HUD & mini-carte
      mapTimer += dt;
      if (mapTimer > 0.07 && minimapDataRef.current) {
        mapTimer = 0;
        drawMinimap(s, minimapDataRef.current);
      }
      hudTimer += dt;
      if (hudTimer > 0.12) {
        hudTimer = 0;
        const road = world.roadAt(s.x, s.z);
        const gps = sectorToLatLon(world.data, s.x, s.z);
        setHud({
          speedKmh: Math.round(Math.abs(s.speed) * 3.6),
          gear: s.gear,
          rpm: Math.round(s.rpm),
          street: road?.n ?? (road ? `${ROAD_KIND_LABEL[road.k]} sans nom` : 'Hors route'),
          streetKind: road ? ROAD_KIND_LABEL[road.k] : 'Tany mena (terre)',
          quartier: world.placeAt(s.x, s.z),
          landmark: world.landmarkNear(s.x, s.z, 45),
          lat: gps.lat,
          lon: gps.lon,
          bearing: toBearing(s.heading),
          surface: s.surface,
          grade: s.gradePercent,
          altitude: Math.round(world.data.terrain.base + s.y),
          boundary: s.hitBoundary
        });
      }

      if (post) post.render(dt);
      else renderer.render(scene, camera);
    };
    animId = requestAnimationFrame(animate);

    const onResize = () => {
      camera.aspect = container.clientWidth / Math.max(1, container.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
      post?.setSize();
    };
    window.addEventListener('resize', onResize);

    return () => {
      disposed = true;
      cancelAnimationFrame(animId);
      soundEngine.stopEngineHum();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', onResize);
      teleportRef.current = null;
      minimapDataRef.current = null;
      world?.dispose();
      applyTimeOfDayRef.current = null;
      post?.dispose();
      atmosphere.dispose();
      renderer.dispose();
      container.innerHTML = '';
    };
  }, [vehicle, line, sector]);

  useEffect(() => {
    applyTimeOfDayRef.current?.(tod === 'golden');
  }, [tod]);

  // Grande carte : dessinée à l'ouverture
  useEffect(() => {
    if (!bigMapOpen) return;
    const canvas = bigMapRef.current;
    const mm = minimapDataRef.current;
    if (!canvas || !mm) return;
    canvas.width = mm.labeled.width;
    canvas.height = mm.labeled.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(mm.labeled, 0, 0);
    const pl = playerRef.current;
    if (pl) {
      const px = (pl.x - mm.minX) * mm.pxPerM;
      const py = (pl.z - mm.minZ) * mm.pxPerM;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(pl.heading + Math.PI);
      ctx.fillStyle = '#E05A2B';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, -16);
      ctx.lineTo(11, 12);
      ctx.lineTo(0, 6);
      ctx.lineTo(-11, 12);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }, [bigMapOpen]);

  const handleBigMapClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const mm = minimapDataRef.current;
    if (!mm) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = mm.minX + ((e.clientX - rect.left) / rect.width) * (mm.labeled.width / mm.pxPerM);
    const z = mm.minZ + ((e.clientY - rect.top) / rect.height) * (mm.labeled.height / mm.pxPerM);
    teleportRef.current?.(x, z);
    setBigMapOpen(false);
  };

  const padButton = (k: keyof typeof touchRef.current, child: React.ReactNode, cls: string, title: string) => {
    const press = (on: boolean) => () => {
      touchRef.current = { ...touchRef.current, [k]: on };
    };
    return (
      <button
        onPointerDown={press(true)}
        onPointerUp={press(false)}
        onPointerLeave={press(false)}
        onPointerCancel={press(false)}
        className={`pad ${cls}`}
        title={title}
      >
        {child}
      </button>
    );
  };

  const gmapsUrl = hud
    ? `https://www.google.com/maps/@?api=1&map_action=map&center=${hud.lat.toFixed(6)},${hud.lon.toFixed(6)}&zoom=19&basemap=satellite`
    : '#';
  const streetViewUrl = hud
    ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${hud.lat.toFixed(6)},${hud.lon.toFixed(6)}&heading=${Math.round(hud.bearing)}`
    : '#';

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#1C1613] select-none">
      <div ref={mountRef} className="absolute inset-0" aria-label="Carte réelle d'Antananarivo en 3D" />

      <div className="pointer-events-none fixed top-0 inset-x-0 h-1 guardakor-stripe z-20" />

      {(loading || error) && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0b0806]/90">
          <div className="max-w-md rounded-2xl hud-glass p-6 text-center text-[#FAF6F0]">
            <MapIcon className="mx-auto h-8 w-8 text-[#F4A236]" />
            <div className="mt-3 font-display text-lg font-bold">Carte réelle d’Antananarivo</div>
            <div className="mt-1 text-sm text-[#D6C7B8]">{error ? `Erreur : ${error}` : loading}</div>
            {error && (
              <button onClick={onExit} className="mt-4 rounded-xl bg-white/10 px-4 py-2 text-sm font-bold hover:bg-white/20">
                Retour au menu
              </button>
            )}
          </div>
        </div>
      )}

      {/* Haut gauche : rue, quartier, GPS */}
      <div className="fixed top-4 left-4 z-20 w-[380px] compact:w-[270px] rounded-2xl hud-glass p-3.5 compact:p-2.5 text-[#FAF6F0]">
        <div className="flex items-center justify-between gap-2">
          <span className="shrink-0 px-2 py-0.5 rounded-md bg-[#2E8B57] text-[10px] font-extrabold uppercase tracking-wider text-white">
            Carte réelle · bêta
          </span>
          <span className="truncate text-[11px] text-[#D6C7B8]">{sectorName}</span>
        </div>
        <div className="mt-2 flex items-start gap-2">
          <Navigation className="mt-0.5 h-4 w-4 shrink-0 text-[#F4A236]" />
          <div className="min-w-0">
            <div className="truncate font-display text-base font-bold text-white">{hud?.street ?? '…'}</div>
            <div className="text-[11px] text-[#D6C7B8]">
              {hud?.streetKind} · Quartier <span className="font-bold text-[#F4A236]">{hud?.quartier}</span>
            </div>
            {hud?.landmark && <div className="mt-0.5 truncate text-[11px] text-emerald-300">À proximité : {hud.landmark}</div>}
          </div>
        </div>
        <div className="mt-2 flex compact:hidden items-center justify-between gap-2 border-t border-white/10 pt-2 text-[11px] font-mono-num text-[#D6C7B8]">
          <span className="flex items-center gap-1">
            <MapPin className="h-3 w-3 text-[#E05A2B]" />
            {hud ? `${hud.lat.toFixed(5)}, ${hud.lon.toFixed(5)}` : '—'}
          </span>
          <span className="flex items-center gap-1">
            <Compass className="h-3 w-3 text-[#34A853]" />
            {hud ? `${CARDINALS[Math.round(hud.bearing / 45) % 8]} · ${hud.altitude} m` : '—'}
          </span>
        </div>
        <div className="mt-2 flex compact:hidden gap-1.5">
          <a
            href={gmapsUrl}
            target="_blank"
            rel="noreferrer"
            className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-white/10 px-2 py-1.5 text-[11px] font-semibold hover:bg-white/20"
            title="Ouvrir cet endroit dans Google Maps (vue satellite)"
          >
            <ExternalLink className="h-3 w-3" /> Google Maps
          </a>
          <a
            href={streetViewUrl}
            target="_blank"
            rel="noreferrer"
            className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-white/10 px-2 py-1.5 text-[11px] font-semibold hover:bg-white/20"
            title="Comparer avec Street View (si disponible ici)"
          >
            <ExternalLink className="h-3 w-3" /> Street View
          </a>
        </div>
      </div>

      {/* Haut droite : actions */}
      <div className="fixed top-4 right-4 z-20 flex items-center gap-2 compact:portrait:top-[124px]">
        <button
          onClick={() => setCamMode((m) => (m === 'chase' ? 'cockpit' : m === 'cockpit' ? 'drone' : 'chase'))}
          className="flex items-center gap-1.5 rounded-xl hud-glass px-3 py-1.5 text-xs font-medium text-[#FAF6F0] hover:bg-white/15 cursor-pointer"
          title="Changer de caméra (C)"
        >
          <Camera className="h-3.5 w-3.5 text-[#F4A236]" />
          <span className="compact:hidden">
            {camMode === 'chase' ? 'Vue 3e personne' : camMode === 'cockpit' ? 'Vue chauffeur' : 'Vue drone'}
          </span>
        </button>
        <button
          onClick={() => setTod((t) => (t === 'golden' ? 'midday' : 'golden'))}
          className="flex items-center gap-1.5 rounded-xl hud-glass px-3 py-1.5 text-xs font-medium text-[#FAF6F0] hover:bg-white/15 cursor-pointer"
          title="Changer l'heure"
        >
          {tod === 'golden' ? <Sunset className="h-3.5 w-3.5 text-[#E05A2B]" /> : <Sun className="h-3.5 w-3.5 text-[#F4A236]" />}
          <span className="compact:hidden">{tod === 'golden' ? 'Coucher de soleil' : 'Plein jour'}</span>
        </button>
        <button
          onClick={() => setBigMapOpen(true)}
          className="flex items-center gap-1.5 rounded-xl hud-glass px-3 py-1.5 text-xs font-medium text-[#FAF6F0] hover:bg-white/15 cursor-pointer"
          title="Carte du secteur (M)"
        >
          <MapIcon className="h-3.5 w-3.5 text-[#34A853]" /> Carte
        </button>
        <button
          onClick={onExit}
          className="flex items-center gap-1.5 rounded-xl hud-glass px-3 py-1.5 text-xs font-medium text-[#FAF6F0] hover:bg-white/15 cursor-pointer"
          title="Retour au menu"
        >
          <ArrowLeft className="h-3.5 w-3.5 text-[#E05A2B]" /> Menu
        </button>
      </div>

      {hud?.boundary && (
        <div className="fixed top-28 left-1/2 z-20 -translate-x-1/2 rounded-xl border border-amber-300 bg-amber-950/90 px-4 py-2 text-sm font-bold text-amber-50">
          Limite du secteur : les autres quartiers arrivent bientôt !
        </div>
      )}

      {/* Bas gauche : mini-carte + commandes */}
      <div className="fixed bottom-4 left-4 z-20 flex compact:contents flex-col items-start gap-2.5">
        <canvas
          ref={minimapRef}
          width={360}
          height={360}
          onClick={() => setBigMapOpen(true)}
          className="h-[180px] w-[180px] cursor-pointer rounded-full border-2 border-white/30 shadow-2xl compact:fixed compact:bottom-24 compact:left-4 compact:z-20 compact:h-28 compact:w-28"
          title="Ouvrir la carte (M)"
        />
        <div className="flex compact:contents items-center gap-1 rounded-2xl hud-glass p-1.5">
          {padButton('left', <ChevronLeft className="h-5 w-5" />, 'left-4 bg-white/10 compact:bg-[#1C1613]/60 active:bg-[#E05A2B]', 'Gauche (← / Q / A)')}
          {padButton(
            'throttle',
            <>
              <ChevronUp className="h-4 w-4" /> Gaz
            </>,
            'right-4 px-3 bg-[#2E8B57] active:bg-[#34A853]',
            'Accélérer (↑ / Z / W)'
          )}
          {padButton(
            'brake',
            <>
              <ChevronDown className="h-4 w-4" /> Frein
            </>,
            'right-24 px-2.5 bg-[#DC2626]/80 active:bg-[#DC2626]',
            'Freiner ; rappuyer à l’arrêt pour reculer (↓ / S)'
          )}
          {padButton('right', <ChevronRight className="h-5 w-5" />, 'left-24 bg-white/10 compact:bg-[#1C1613]/60 active:bg-[#E05A2B]', 'Droite (→ / D)')}
        </div>
        <div className="rounded-xl hud-glass px-3 py-1.5 text-[10px] leading-relaxed text-[#D6C7B8] compact:hidden">
          <b className="text-[#F4A236]">Maj / X</b> frein à main · <b className="text-[#F4A236]">R</b> remettre sur la route ·{' '}
          <b className="text-[#F4A236]">M</b> carte (clic = s’y rendre) · <b className="text-[#F4A236]">C</b> caméra · <b className="text-[#F4A236]">H</b> klaxon
        </div>
      </div>

      {/* Bas droite : compteur */}
      <div className="fixed bottom-4 right-4 z-20 w-[250px] rounded-2xl hud-glass p-4 text-[#FAF6F0] compact:bottom-24 compact:w-auto compact:px-3 compact:py-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-1.5">
            <span className="text-4xl compact:text-2xl font-mono-num font-extrabold text-white">{hud?.speedKmh ?? 0}</span>
            <span className="text-xs font-mono-num font-bold text-[#F4A236]">KM/H</span>
          </div>
          <span
            className={`rounded-md border px-2 py-0.5 font-mono-num text-xs font-extrabold ${
              hud?.gear === 'R' ? 'border-[#DC2626] bg-[#DC2626]/25 text-[#FCA5A5]' : 'border-[#F4A236]/50 bg-[#F4A236]/20 text-[#F4A236]'
            }`}
          >
            {hud?.gear ?? 'N'}
          </span>
        </div>
        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-black/50 compact:hidden">
          <div
            className="h-full rounded-full transition-all duration-100"
            style={{ width: `${Math.min(100, ((hud?.rpm ?? 0) / 4200) * 100)}%`, backgroundColor: (hud?.rpm ?? 0) > 3400 ? '#E05A2B' : '#34A853' }}
          />
        </div>
        <div className="mt-2 flex compact:hidden items-center justify-between text-[10px] font-mono-num text-[#D6C7B8]">
          <span>{hud?.rpm ?? 0} RPM</span>
          <span>Pente {hud && hud.grade > 0 ? `+${hud.grade}` : hud?.grade ?? 0}%</span>
          <span
            className={`rounded px-1.5 py-0.5 ${
              hud?.surface === 'laterite'
                ? 'bg-[#B9381E]/30 text-[#FDBA74]'
                : hud?.surface === 'cobble'
                  ? 'bg-white/10 text-[#E2E8F0]'
                  : 'bg-[#34A853]/20 text-[#86EFAC]'
            }`}
          >
            {hud?.surface === 'laterite' ? 'Tany mena' : hud?.surface === 'cobble' ? 'Pavés' : 'Bitume'}
          </span>
        </div>
      </div>

      <div className="pointer-events-none fixed inset-x-0 bottom-1 z-20 text-center text-[10px] text-white/70 drop-shadow compact:portrait:top-[164px] compact:portrait:bottom-auto">
        {attribution}
      </div>

      {/* Grande carte */}
      {bigMapOpen && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0b0806]/80 p-4" onClick={() => setBigMapOpen(false)}>
          <div className="flex max-h-full flex-col items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <div className="text-sm font-bold text-[#FAF6F0]">
              {sectorName} — cliquez sur une rue pour y emmener le taxibe (Échap pour fermer)
            </div>
            <canvas
              ref={bigMapRef}
              onClick={handleBigMapClick}
              className="max-h-[82vh] max-w-[92vw] cursor-crosshair rounded-2xl border border-white/20 shadow-2xl"
              style={{ objectFit: 'contain' }}
            />
            <div className="text-[10px] text-white/70">{attribution}</div>
          </div>
        </div>
      )}
    </div>
  );
};

export default RealMapView;
