import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Volume2,
  VolumeX,
  Camera,
  Wrench,
  BellElectric,
  HandMetal,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Lightbulb,
  CircleHelp,
  Menu,
  X,
  DoorOpen
} from 'lucide-react';
import {
  TAXIBE_LINES,
  TAXIBE_VEHICLES,
  TaxibeLine,
  TaxibeVehicleSpec
} from './data/madagascarData';
import {
  TaxibeCanvas3D,
  CameraMode,
  CockpitAction,
  TelemetryState
} from './components/TaxibeCanvas3D';
import { GarageModal } from './components/GarageModal';
import { soundEngine } from './utils/soundEffects';
import { getRouteFrame } from './engine/tanaGeo';
import { TaxibeRadio } from './components/TaxibeRadio';
import { GpsTracker } from './components/GpsTracker';
import { DrivingControlsCard } from './components/DrivingControlsCard';
import { sendKey } from './hook';
import { DEATH_TEXT, FATIGUE, NEEDS_RATES, SHOP_ITEMS, type ItemId } from './engine/survival';
import { formatClock } from './engine/gameClock';
import { readSave, type SaveData } from './engine/saveGame';
import { NO_ENGINE } from './engine/engineMode';
import { PARTS, RECHARGE_PRICE, type PartId } from './engine/maintenance';
import { WEATHER_LABELS, type WeatherKind } from './engine/weather';

interface DriveWarning {
  text: string;
  level: 'danger' | 'warn' | 'info';
}

/** Libellé + couleur de l'état moteur (conduite manuelle). */
function engineStatusOf(telemetry: TelemetryState): { label: string; classes: string } {
  switch (telemetry.engineState) {
    case 'running':
      return telemetry.coolantTemp < 45
        ? { label: 'Moteur froid', classes: 'text-[#8FD0F5]' }
        : { label: 'En marche', classes: 'text-[#7FD69B]' };
    case 'cranking':
      return { label: 'Démarreur', classes: 'text-[#F4A236]' };
    case 'stalled':
      return { label: 'Calé', classes: 'text-[#FF8A8D] motion-safe:animate-pulse' };
    default:
      return { label: 'Moteur coupé', classes: 'text-[#C9BCAD]' };
  }
}

/** Pictogramme de la consigne : la manœuvre elle-même (tout droit au-delà de 150 m), jamais la direction du point visé. */
function NavIcon({ kind, meters }: { kind: NonNullable<TelemetryState['nav']>['kind']; meters: number }) {
  const shape = meters > 150 ? 'ahead' : kind;
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7 shrink-0" aria-hidden="true" fill="#F4A236" stroke="#120c08" strokeWidth="1.2" strokeLinejoin="round">
      {shape === 'arrive' ? (
        <>
          <path d="M5 22V3" fill="none" stroke="#F4A236" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M6 3.5h13l-3.5 4.5 3.5 4.5H6Z" />
        </>
      ) : shape === 'uturn' ? (
        <>
          <path d="M17 22V10a5 5 0 0 0-10 0v3" fill="none" stroke="#F4A236" strokeWidth="3.4" strokeLinecap="round" />
          <path d="M2.5 12h9L7 19Z" />
        </>
      ) : (
        <path
          d="M12 2 20 14h-5.5v8h-5v-8H4Z"
          transform={shape === 'left' ? 'rotate(-90 12 12)' : shape === 'right' ? 'rotate(90 12 12)' : undefined}
        />
      )}
    </svg>
  );
}

/** Alertes mécaniques prioritaires affichées dans le HUD. */
function driveWarningsOf(telemetry: TelemetryState): DriveWarning[] {
  const out: DriveWarning[] = [];
  // une seule procédure de démarrage, la même que celle du receveur ; à pied, on n'est pas au volant
  const cold = telemetry.coolantTemp < 45;
  if (telemetry.engineState === 'stalled' && !telemetry.onFoot) {
    out.push({
      text: `Moteur calé : maintiens X${cold ? ' et C' : ''}, puis I pour relancer`,
      level: 'danger'
    });
  }
  if (telemetry.engineState === 'off' && cold && !telemetry.onFoot) {
    out.push({
      text: 'Moteur froid : maintiens X et C, puis I pour démarrer',
      level: 'warn'
    });
  }
  if (telemetry.chokePercent > 55 && telemetry.coolantTemp > 70) {
    out.push({
      text: 'Starter encore tiré à chaud : le moteur va se noyer',
      level: 'warn'
    });
  }
  if (telemetry.coolantTemp > 105) {
    out.push({
      text: `Surchauffe ${telemetry.coolantTemp} °C : lève le pied, le joint de culasse va lâcher`,
      level: 'danger'
    });
  }
  if (telemetry.engineHealth <= 40 && telemetry.engineHealth > 0) {
    out.push({
      text: `Moteur fatigué (${telemetry.engineHealth} %) : surrégime ou surchauffe`,
      level: 'danger'
    });
  }
  if (telemetry.engineHealth <= 0) {
    out.push({
      text: 'Moteur détruit : plus aucun démarrage possible',
      level: 'danger'
    });
  }
  if (telemetry.clutchWear > 65) {
    out.push({
      text: `Embrayage usé (${telemetry.clutchWear} %) : il patine sous les gaz`,
      level: 'warn'
    });
  }
  if (!telemetry.assist && telemetry.clutchSlip > 45 && telemetry.engineState === 'running') {
    out.push({
      text: 'Embrayage qui patine : relâche la pédale X plus franchement',
      level: 'info'
    });
  }
  if (telemetry.wheelSlip > 30) {
    out.push({
      text: 'Les roues motrices patinent : lève un peu le pied',
      level: 'info'
    });
  }
  telemetry.engine.warnings.forEach((text) => out.push({ text, level: 'warn' }));
  if (telemetry.fuelPercent <= 4) {
    out.push({ text: 'Panne sèche imminente', level: 'danger' });
  } else if (telemetry.fuelPercent <= 15) {
    out.push({
      text: `Gasoil bas (${telemetry.fuelPercent} %) : station GASOIL à ${telemetry.nearestPumpMeters} m, ou bidon d’épicerie`,
      level: 'warn'
    });
  }
  const needs = [
    ['faim', telemetry.hunger, `mange (4) ou va à l’épicerie, à ${telemetry.nearestShopMeters} m`],
    ['soif', telemetry.thirst, `bois (1, 2, 5) ou va à l’épicerie, à ${telemetry.nearestShopMeters} m`]
  ] as const;
  for (const [label, value, fix] of needs) {
    if (value >= NEEDS_RATES.dangerAt) {
      out.push({ text: `Tu vas mourir de ${label} (${value} %) : ${fix}`, level: 'danger' });
    } else if (value >= NEEDS_RATES.warnAt) {
      out.push({ text: `Tu as ${label} (${value} %) : ${fix}`, level: 'warn' });
    }
  }
  if (telemetry.bladder >= NEEDS_RATES.warnAt) {
    out.push({
      text: `Envie pressante (${telemetry.bladder} %) : ${telemetry.onFoot ? 'maintiens U pour faire pipi' : 'arrête-toi, sors (Entrée) et maintiens U'}`,
      level: telemetry.bladder >= NEEDS_RATES.dangerAt ? 'danger' : 'warn'
    });
  }
  if (telemetry.fatigue >= FATIGUE.blurAt) {
    out.push({
      text: `Épuisé (${telemetry.fatigue} %) : ${
        telemetry.homeMeters < 20 ? 'va te coucher (E maintenu près du lit)' : `rentre dormir, ta maison est à ${telemetry.homeMeters} m`
      }`,
      level: telemetry.fatigue >= FATIGUE.microSleepAt ? 'danger' : 'warn'
    });
  }
  const rank = { danger: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

const WARNING_STYLE: Record<DriveWarning['level'], string> = {
  danger: 'bg-[#B4232A] text-white',
  warn: 'bg-[#F4A236] text-[#221812]',
  info: 'hud text-[#F4EDE1]'
};

/** Renvoie `text` pendant `ms` après chaque changement, puis ''. */
function useTransient(text: string, ms: number): string {
  const [shown, setShown] = useState(text);
  useEffect(() => {
    setShown(text);
    const timer = window.setTimeout(() => setShown(''), ms);
    return () => window.clearTimeout(timer);
  }, [text, ms]);
  return shown;
}

type PanelTab = 'reglages' | 'vehicule' | 'radio' | 'gps';
type HoldKey =
  | 'throttle' | 'brake' | 'left' | 'right'
  | 'clutch' | 'starter' | 'choke' | 'shiftUp' | 'shiftDown';

const PANEL_TABS: [PanelTab, string][] = [
  ['reglages', 'Réglages'],
  ['vehicule', 'Véhicule'],
  ['radio', 'Radio'],
  ['gps', 'GPS']
];

const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: '3e personne',
  cockpit: 'Chauffeur',
  drone: 'Drone'
};

/** Bouton d'un choix dans un groupe du menu. */
const choice = (active: boolean) =>
  `px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
    active ? 'bg-[#F4EDE1] text-[#221812]' : 'bg-white/10 text-[#F4EDE1] hover:bg-white/20'
  }`;

/** Jauge du détail mécanique. */
function Meter({ label, value, percent, color }: { label: string; value: string; percent: number; color: string }) {
  return (
    <div>
      <div className="flex justify-between gap-2 text-xs text-[#C9BCAD]">
        <span>{label}</span>
        <span className="font-semibold text-[#F4EDE1] tabular-nums">{value}</span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-black/50 overflow-hidden">
        <div className="h-full" style={{ width: `${Math.min(100, percent)}%`, backgroundColor: color }} />
      </div>
    </div>
  );
}

export function App() {
  const [selectedLine, setSelectedLine] = useState<TaxibeLine>(TAXIBE_LINES[0]);
  const [selectedVehicle, setSelectedVehicle] = useState<TaxibeVehicleSpec>(
    TAXIBE_VEHICLES[0]
  );
  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [timeOfDay, setTimeOfDay] = useState<'golden' | 'midday'>('golden');
  const [weatherMode, setWeatherMode] = useState<WeatherKind | 'auto'>('auto');
  const [isMuted, setIsMuted] = useState<boolean>(false);

  // Modal garage
  const [isGarageOpen, setIsGarageOpen] = useState<boolean>(false);

  // Horn & Headlight trigger counters
  const [hornTrigger, setHornTrigger] = useState<number>(0);
  const [headlightTrigger, setHeadlightTrigger] = useState<number>(0);
  const [cockpitAction, setCockpitAction] = useState<{ id: number; action: CockpitAction } | null>(null);
  const triggerCockpitAction = (action: CockpitAction) => {
    setCockpitAction((current) => ({ id: (current?.id ?? 0) + 1, action }));
  };
  // épicerie (F au comptoir), et « Recommencer » après une mort : nouvelle partie (le canvas est remonté)
  const [shopOpen, setShopOpen] = useState(false);
  const [shopRequest, setShopRequest] = useState<{ id: number; item: ItemId } | null>(null);
  const buyItem = (item: ItemId) => setShopRequest((c) => ({ id: (c?.id ?? 0) + 1, item }));
  // garage de pièces (F au comptoir) : achat d'une pièce ou recharge de la batterie
  const [partsShopOpen, setPartsShopOpen] = useState(false);
  const [partsRequest, setPartsRequest] = useState<{ id: number; part: PartId | 'recharge' } | null>(null);
  const buyPartItem = (part: PartId | 'recharge') => setPartsRequest((c) => ({ id: (c?.id ?? 0) + 1, part }));
  const nearGarageRef = useRef(false);
  const [runId, setRunId] = useState(0);
  const nearShopRef = useRef(false);
  // menu unique : tout ce qui n'est pas utile en roulant. Rouvert sur la radio au retour de Spotify.
  const [panel, setPanel] = useState<PanelTab | null>(() =>
    /[?&](code|error)=/.test(window.location.search) ? 'radio' : null
  );
  const [helpOpen, setHelpOpen] = useState(false);
  // pédales à l'écran : affichées d'office sur tactile, au choix à la souris
  const [showPedals, setShowPedals] = useState(() => window.matchMedia('(pointer: coarse)').matches);

  // Touch / Mouse on-screen driving controls
  const [touchControls, setTouchControls] = useState({
    throttle: false,
    brake: false,
    left: false,
    right: false,
    clutch: false,
    starter: false,
    choke: false,
    shiftUp: false,
    shiftDown: false,
    handbrake: false
  });

  // Conduite manuelle « My Summer Car » (false) ou conduite assistée (true)
  const [assistMode, setAssistMode] = useState<boolean>(false);
  const [ps2Filter, setPs2Filter] = useState(() => localStorage.getItem('taxibe-ps2') === '1');
  const [ambientOcclusion, setAmbientOcclusion] = useState(() => localStorage.getItem('taxibe-ao') !== '0');
  const toggleAssist = () => setAssistMode((prev) => !prev);
  /** Gestionnaires d'un bouton à maintenir (souris et tactile). */
  const hold = (key: HoldKey) => {
    const set = (value: boolean) => () => setTouchControls((c) => ({ ...c, [key]: value }));
    return {
      onMouseDown: set(true),
      onMouseUp: set(false),
      onMouseLeave: set(false),
      onTouchStart: set(true),
      onTouchEnd: set(false),
      onTouchCancel: set(false)
    };
  };

  // Touche P : basculer conduite manuelle / assistée. V : changer de caméra. Échap : fermer menu et aide.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // saisie de texte (Client ID Spotify) : les lettres ne pilotent pas le jeu
      if (e.target instanceof HTMLInputElement && e.target.type === 'text') return;
      if (e.code === 'KeyP') setAssistMode((prev) => !prev);
      if (e.code === 'KeyV' && !e.repeat) cycleCamera();
      if (e.code === 'KeyF' && !e.repeat && (nearShopRef.current || nearGarageRef.current)) {
        if (nearShopRef.current) setShopOpen((o) => !o);
        else setPartsShopOpen((o) => !o);
        if (document.pointerLockElement) document.exitPointerLock();
      }
      if (e.code === 'Escape') {
        setPanel(null);
        setHelpOpen(false);
        setShopOpen(false);
        setPartsShopOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Live 3D Telemetry state
  const [telemetry, setTelemetry] = useState<TelemetryState>({
    speedKmh: 0,
    distanceMeters: 40,
    lapCount: 1,
    passengersOnBoard: 6,
    maxCapacity: TAXIBE_VEHICLES[0].capacity,
    ariaryEarned: 3600,
    suspensionHealth: 100,
    fuelPercent: 96,
    inStopZone: false,
    activeStopName: null,
    boardingProgress: 0,
    nextStopName: TAXIBE_LINES[0].stops[0].name,
    nextStopDistance: 210,
    receveurMessage:
      'Ligne 119 prête ! Appuyez sur ↑ / Z / W pour démarrer vers Ampefiloha & le Lac Anosy !',
    receveurMood: 'call',
    currentGps: TAXIBE_LINES[0].stops[0].gpsCoords,
    gear: 'N',
    rpm: 0,
    engineState: 'off',
    engineHealth: 100,
    engineTorqueNm: 0,
    coolantTemp: 28,
    clutchWear: 0,
    clutchPercent: 100,
    clutchSlip: 0,
    wheelSlip: 0,
    chokePercent: 0,
    limiterActive: false,
    redlineRpm: 3900,
    limiterRpm: 4150,
    assist: false,
    roadGradePercent: 0,
    surfaceType: 'asphalt',
    isDrifting: false,
    routeLengthMeters: 2400,
    thirst: 38,
    stress: 32,
    intoxication: 0,
    cigaretteCount: 5,
    hunger: 30,
    bladder: 20,
    inventory: { mofo: 1, rano: 1, beer: 2, toka: 1, jerrycan: 0 },
    onFoot: false,
    footPrompt: '',
    nearShop: false,
    nearestPumpMeters: 0,
    nearestShopMeters: 0,
    deathCause: null,
    cockpitMessage: 'Touches 1 à 5 : boire, fumer ou manger, même en roulant. Entrée : sortir du taxi-be.',
    cockpitHint:
      'Vue chauffeur : clique la clé, la tirette de starter, le levier de vitesses ou le frein à main.',
    worldEventMessage: '',
    worldEventType: null,
    weatherKind: 'clear',
    weatherRain: 0,
    headlightMode: 0,
    engine: NO_ENGINE,
    nearGarage: false,
    clock: 'Jour 1, 17:30',
    fatigue: FATIGUE.start,
    homeMeters: 0,
    nav: null
  });
  // la boucle de jeu dessine la mini-carte directement dans ce canvas (pas de rendu React par image)
  const minimapRef = useRef<HTMLCanvasElement | null>(null);

  const handleTelemetryUpdate = useCallback((newState: TelemetryState) => {
    setTelemetry(newState);
  }, []);
  nearShopRef.current = telemetry.nearShop;
  useEffect(() => {
    if (!telemetry.nearShop) setShopOpen(false);
  }, [telemetry.nearShop]);
  const shopVisible = shopOpen && telemetry.nearShop && !telemetry.deathCause;
  nearGarageRef.current = telemetry.nearGarage;
  useEffect(() => {
    if (!telemetry.nearGarage) setPartsShopOpen(false);
  }, [telemetry.nearGarage]);
  const partsShopVisible = partsShopOpen && telemetry.nearGarage && !telemetry.deathCause;
  // partie reprise de la sauvegarde (lue au montage du canvas) ; null : nouvelle partie
  const [resume, setResume] = useState<SaveData | null>(null);
  /** Nouvelle partie (canvas remonté), ou reprise de `from`. */
  const restart = (from: SaveData | null = null) => {
    setShopOpen(false);
    setResume(from);
    setTelemetry((t) => ({ ...t, deathCause: null, onFoot: false, footPrompt: '', nearShop: false }));
    setRunId((r) => r + 1);
  };
  // sauvegarde relue à chaque ouverture du menu (elle s'écrit quand on se couche)
  const save = useMemo(() => (panel ? readSave(localStorage) : null), [panel]);
  const saveLine = save && TAXIBE_LINES.find((l) => l.id === save.lineId);
  const saveVehicle = save && TAXIBE_VEHICLES.find((v) => v.id === save.vehicleId);
  const continueSave = () => {
    if (!save || !saveLine || !saveVehicle) return;
    setSelectedLine(saveLine);
    setSelectedVehicle(saveVehicle);
    setPanel(null);
    restart(save);
  };
  const toggleFoot = () => {
    sendKey('Enter', true);
    sendKey('Enter', false);
  };

  const mechAlert =
    telemetry.engineHealth <= 60 || telemetry.coolantTemp > 105 || telemetry.clutchWear > 60 ||
    telemetry.suspensionHealth <= 50 || telemetry.fuelPercent < 20;

  const toggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    soundEngine.muted = next;
  };

  const cycleCamera = () => {
    setCameraMode((prev) =>
      prev === 'chase' ? 'cockpit' : prev === 'cockpit' ? 'drone' : 'chase'
    );
  };

  const WEATHER_CHOICES: (WeatherKind | 'auto')[] = [
    'auto',
    'clear',
    'cloudy',
    'drizzle',
    'rain',
    'storm',
    'fog'
  ];
  const isAnyModalOpen = isGarageOpen;

  // Progress along the real projected loop (0 - 100%)
  const routeProgressPercent = Math.min(
    100,
    Math.max(0, (telemetry.distanceMeters / telemetry.routeLengthMeters) * 100)
  );
  const selectedRouteFrame = getRouteFrame(selectedLine.id);

  const engineStatus = engineStatusOf(telemetry);
  const rpmPercent = Math.min(100, (telemetry.rpm / Math.max(1, telemetry.limiterRpm)) * 100);
  const redlinePercent = (telemetry.redlineRpm / Math.max(1, telemetry.limiterRpm)) * 100;
  const tachColor =
    telemetry.limiterActive || telemetry.rpm > telemetry.redlineRpm
      ? '#E5484D'
      : telemetry.rpm > telemetry.redlineRpm * 0.75
        ? '#F4A236'
        : '#F4EDE1';
  const driveWarnings = driveWarningsOf(telemetry);

  // une seule ligne de dialogue à la fois ; elle s'efface seule
  const receveurLine = useTransient(telemetry.receveurMessage, 7000);
  const cockpitLine = useTransient(telemetry.cockpitMessage, 5000);
  const caption =
    (cameraMode === 'cockpit' || telemetry.onFoot) && cockpitLine ? cockpitLine : receveurLine && `« ${receveurLine} »`;
  const surfaceLabel =
    telemetry.surfaceType === 'laterite' ? 'Terre' : telemetry.surfaceType === 'cobble' ? 'Pavés' : 'Bitume';

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#1C1613] select-none">
      {/* 100vw x 100vh 3D WebGL Madagascar Viewport */}
      <TaxibeCanvas3D
        key={runId}
        line={selectedLine}
        vehicle={selectedVehicle}
        cameraMode={cameraMode}
        timeOfDay={timeOfDay}
        weatherMode={weatherMode}
        onWeatherModeChange={setWeatherMode}
        isPaused={isAnyModalOpen}
        touchControls={touchControls}
        hornTrigger={hornTrigger}
        headlightTrigger={headlightTrigger}
        cockpitAction={cockpitAction}
        onRequestCockpitMode={() => setCameraMode('cockpit')}
        onTelemetryUpdate={handleTelemetryUpdate}
        assistMode={assistMode}
        ps2Filter={ps2Filter}
        ambientOcclusion={ambientOcclusion}
        shopRequest={shopRequest}
        garageRequest={partsRequest}
        resume={resume}
        minimapRef={minimapRef}
      />

      {/* À pied : point de visée et ce qu'on peut faire ici */}
      {telemetry.onFoot && !telemetry.deathCause && !telemetry.engine.view && (
        <>
          <div className="pointer-events-none fixed left-1/2 top-1/2 z-10 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/85 ring-1 ring-black/40" />
          {telemetry.footPrompt && !shopVisible && !partsShopVisible && (
            <div role="status" className="hud pointer-events-none fixed left-1/2 top-[58%] z-10 -translate-x-1/2 px-3 py-1.5 text-sm font-semibold text-[#F4EDE1]">
              {telemetry.footPrompt}
            </div>
          )}
        </>
      )}

      {/* Vue moteur : pièces, état, action en cours (le capot est levé, le curseur est libre) */}
      {telemetry.engine.view && !telemetry.deathCause && (
        <>
          <aside aria-label="Pièces du moteur" className="hud pointer-events-none fixed left-3 top-[4.75rem] z-20 w-[min(300px,46vw)] p-2.5 text-[#F4EDE1]">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-bold">Moteur diesel, 4 cylindres</h2>
              <span className="text-[11px] text-[#C9BCAD] tabular-nums">Batterie {telemetry.engine.battery} %</span>
            </div>
            <ul className="mt-1.5 space-y-0.5">
              {telemetry.engine.rows.map((r) => {
                const on = r.id === telemetry.engine.selected;
                const color = r.cond < 10 ? '#E5484D' : r.cond < 25 ? '#F4A236' : '#7FD69B';
                return (
                  <li
                    key={r.id}
                    data-part={r.id}
                    data-selected={on || undefined}
                    className={`rounded-md px-1.5 py-0.5 ${on ? 'bg-[#F4A236]/20 ring-1 ring-[#F4A236]' : r.id === telemetry.engine.hover ? 'bg-white/10' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className={`truncate font-semibold ${r.installed ? '' : 'text-[#8FD0F5]'}`}>{r.label}</span>
                      <span className="shrink-0 text-[11px] text-[#C9BCAD] tabular-nums">
                        {r.installed ? `${r.cond} %` : 'démontée'}
                        {r.spares > 0 && ` · ${r.spares} en poche`}
                      </span>
                    </div>
                    <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-black/50">
                      <div className="h-full" style={{ width: r.installed ? `${r.cond}%` : '0%', backgroundColor: color }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </aside>
          <div role="status" className="hud pointer-events-none fixed bottom-6 left-1/2 z-20 w-[min(580px,92vw)] -translate-x-1/2 px-3 py-2 text-center text-[#F4EDE1]">
            <p className="text-sm font-semibold">{telemetry.engine.action}</p>
            {telemetry.engine.progress > 0 && (
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-black/50">
                <div className="h-full bg-[#F4A236]" style={{ width: `${Math.round(telemetry.engine.progress * 100)}%` }} />
              </div>
            )}
            {telemetry.engine.detail && <p className="mt-1 text-[11px] text-[#C9BCAD]">{telemetry.engine.detail}</p>}
            <p className="mt-1 border-t border-white/10 pt-1 text-[11px] text-[#C9BCAD]">Glisser : tourner · Molette : zoom · Tab : pièce suivante · E ou Échap : refermer le capot</p>
          </div>
        </>
      )}

      {/* Garage de pièces : achats payés sur la recette, les pièces vont en poche */}
      {partsShopVisible && (
        <div role="dialog" aria-label="Garage" className="hud pointer-events-auto fixed left-1/2 top-1/2 z-30 max-h-[88vh] w-[min(440px,94vw)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto p-3 text-[#F4EDE1]">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold">Garage, pièces détachées</h2>
            <button onClick={() => setPartsShopOpen(false)} className="hud-btn !p-1" aria-label="Fermer le garage (F)" title="Fermer (F)">
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="mt-1 text-xs text-[#C9BCAD] tabular-nums">Recette : {telemetry.ariaryEarned.toLocaleString('fr-FR')} Ar</p>
          <ul className="mt-2 space-y-1.5">
            {telemetry.engine.rows.map((r) => (
              <li key={r.id} className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold">{r.label}</div>
                  <div className="text-[11px] text-[#C9BCAD] tabular-nums">
                    {r.installed ? `montée, état ${r.cond} %` : 'démontée'} · {r.spares} en poche
                  </div>
                </div>
                <button
                  data-buy-part={r.id}
                  disabled={telemetry.ariaryEarned < PARTS[r.id].price}
                  onClick={() => buyPartItem(r.id)}
                  className={`${choice(false)} shrink-0 tabular-nums disabled:cursor-not-allowed disabled:opacity-40`}
                >
                  {PARTS[r.id].price.toLocaleString('fr-FR')} Ar
                </button>
              </li>
            ))}
            <li className="flex items-center gap-2 border-t border-white/10 pt-1.5">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold">Recharger la batterie montée</div>
                <div className="text-[11px] text-[#C9BCAD] tabular-nums">charge actuelle {telemetry.engine.battery} %</div>
              </div>
              <button
                data-buy-part="recharge"
                disabled={telemetry.ariaryEarned < RECHARGE_PRICE || telemetry.engine.battery > 95}
                onClick={() => buyPartItem('recharge')}
                className={`${choice(false)} shrink-0 tabular-nums disabled:cursor-not-allowed disabled:opacity-40`}
              >
                {RECHARGE_PRICE.toLocaleString('fr-FR')} Ar
              </button>
            </li>
          </ul>
          <p className="mt-2 border-t border-white/10 pt-2 text-[11px] text-[#C9BCAD]">
            Les pièces achetées vont dans ta poche. Moteur coupé, ouvre le capot (E devant le nez du taxi-be), choisis la pièce, maintiens Espace.
          </p>
        </div>
      )}

      {/* Épicerie-gargote : achats au comptoir, payés sur la recette */}
      {shopVisible && (
        <div role="dialog" aria-label="Épicerie" className="hud pointer-events-auto fixed left-1/2 top-1/2 z-30 w-[min(380px,92vw)] -translate-x-1/2 -translate-y-1/2 p-3 text-[#F4EDE1]">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold">Hotely Gasy, épicerie</h2>
            <button onClick={() => setShopOpen(false)} className="hud-btn !p-1" aria-label="Fermer l’épicerie (F)" title="Fermer (F)">
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="mt-1 text-xs text-[#C9BCAD] tabular-nums">Recette : {telemetry.ariaryEarned.toLocaleString('fr-FR')} Ar</p>
          <ul className="mt-2 space-y-1.5">
            {(Object.keys(SHOP_ITEMS) as ItemId[]).map((id) => {
              const item = SHOP_ITEMS[id];
              return (
                <li key={id} className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold">{item.label}</div>
                    <div className="text-[11px] text-[#C9BCAD]">{item.effect}</div>
                  </div>
                  <button
                    data-buy={id}
                    disabled={telemetry.ariaryEarned < item.price}
                    onClick={() => buyItem(id)}
                    className={`${choice(false)} shrink-0 tabular-nums disabled:cursor-not-allowed disabled:opacity-40`}
                  >
                    {item.price.toLocaleString('fr-FR')} Ar
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 border-t border-white/10 pt-2 text-[11px] text-[#C9BCAD] tabular-nums">
            En poche : {telemetry.inventory.mofo} mofo, {telemetry.inventory.rano} eau, {telemetry.inventory.beer} bière,{' '}
            {telemetry.inventory.toka} toka, {telemetry.cigaretteCount} cigarettes, {telemetry.inventory.jerrycan} bidon
          </p>
        </div>
      )}

      {/* Mort de faim, de soif ou renversé : la partie s'arrête, comme dans My Summer Car */}
      {telemetry.deathCause && (
        <div role="alertdialog" aria-label="Fin de service" className="fixed inset-0 z-40 flex flex-col items-center justify-center gap-4 bg-black/85 p-6 text-center text-[#F4EDE1]">
          <p className="text-3xl font-extrabold">Fin de service</p>
          <p className="max-w-md text-base">{DEATH_TEXT[telemetry.deathCause]}</p>
          <p className="text-sm text-[#C9BCAD] tabular-nums">Recette perdue : {telemetry.ariaryEarned.toLocaleString('fr-FR')} Ar</p>
          <button data-act="restart" onClick={() => restart()} className="cursor-pointer rounded-md bg-[#F4A236] px-4 py-2 font-bold text-[#221812]">
            Recommencer
          </button>
        </div>
      )}

      {/* EFFET VUE ALCOOLISÉE : vignette + léger flou + double-vision selon l’ivresse */}
      {telemetry.intoxication > 3 && (
        <div
          className="pointer-events-none fixed inset-0 z-10 overflow-hidden"
          style={{ opacity: Math.min(1, telemetry.intoxication / 55) }}
        >
          <div
            className="absolute inset-0"
            style={{
              background: `radial-gradient(ellipse at 50% 46%, rgba(0,0,0,0) 38%, rgba(120,40,0,${0.18 + (telemetry.intoxication / 100) * 0.5
                }) 100%)`,
              backdropFilter: `blur(${Math.min(3.2, (telemetry.intoxication / 100) * 3.4)}px)`
            }}
          />
          <div
            className="absolute inset-0 mix-blend-screen"
            style={{
              transform: `translate(${Math.sin(telemetry.intoxication * 0.6) * 4
                }px, ${Math.cos(telemetry.intoxication * 0.45) * 3}px)`,
              background: `radial-gradient(circle at 50% 55%, rgba(255,170,90,${0.05 + (telemetry.intoxication / 100) * 0.16
                }) 0%, rgba(0,0,0,0) 70%)`
            }}
          />
        </div>
      )}

      {/* HUD : deux bandes (haut, bas) en grille ou en flex, donc sans recouvrement entre voisins.
          Les conteneurs laissent passer la souris vers la 3D (commandes de la vue chauffeur). */}
      <div
        className="contents"
        // à la souris, un bouton ne garde pas le focus : Espace reste le frein à main
        onMouseUp={(e) => (e.target as HTMLElement).closest('button')?.blur()}
      >
        <header className="pointer-events-none fixed inset-x-3 top-3 z-20 grid grid-cols-[auto_1fr_auto] items-start gap-3">
          <div className="flex flex-col items-start gap-2">
          {/* Plaque de ligne peinte : numéro, prochain arrêt, boucle */}
          <button
            onClick={() => setIsGarageOpen(true)}
            title={`${selectedLine.name} : changer de ligne ou de taxi-be`}
            className="pointer-events-auto w-[min(340px,44vw)] overflow-hidden rounded-md bg-[#F4EDE1] text-left text-[#221812] shadow-lg cursor-pointer"
          >
            <span className="flex items-stretch">
              <span
                className="flex items-center px-3 text-2xl font-extrabold tabular-nums text-white"
                style={{ backgroundColor: selectedLine.bannerHex }}
              >
                {selectedLine.number}
              </span>
              <span className="min-w-0 flex-1 px-2.5 py-1.5">
                <span className="flex justify-between gap-2 text-[11px] text-[#6B5A4C]">
                  <span className="hidden truncate sm:inline">Prochain arrêt</span>
                  <span className="shrink-0 tabular-nums">{telemetry.nextStopDistance} m</span>
                </span>
                <span className="block truncate text-base font-bold leading-tight">{telemetry.nextStopName}</span>
              </span>
            </span>
            <span className="relative block h-1.5 bg-[#221812]/15">
              <span
                className="block h-full"
                style={{ width: `${routeProgressPercent}%`, backgroundColor: selectedLine.bannerHex }}
              />
              {selectedLine.stops.map((st) => {
                const stopZ = selectedRouteFrame?.stopZ[st.id] ?? st.distanceMeters;
                return (
                  <span
                    key={st.id}
                    title={st.name}
                    style={{ left: `${(stopZ / Math.max(1, telemetry.routeLengthMeters)) * 100}%` }}
                    className="absolute top-0 h-full w-0.5 -translate-x-1/2 bg-[#221812]"
                  />
                );
              })}
            </span>
          </button>

          {/* Mini-carte tournée vers l'avant et consigne de l'itinéraire (N) ; masquées capot ouvert */}
          {!telemetry.engine.view && (
            <div className="pointer-events-none flex flex-col items-start gap-2 sm:flex-row">
              <canvas
                ref={minimapRef}
                aria-hidden="true"
                className="h-[112px] w-[112px] shrink-0 rounded-full shadow-lg sm:h-[148px] sm:w-[148px]"
              />
              {telemetry.nav ? (
                <div className="hud flex max-w-[280px] items-center gap-2 px-2.5 py-1.5 text-[#F4EDE1]">
                  <NavIcon kind={telemetry.nav.kind} meters={telemetry.nav.meters} />
                  <span className="min-w-0">
                    <span className="block text-sm font-bold leading-tight">{telemetry.nav.text}</span>
                    <span className="block text-[11px] leading-tight text-[#C9BCAD]">vers {telemetry.nav.target} · N : changer</span>
                  </span>
                </div>
              ) : (
                <div className="hud px-2 py-1 text-[11px] text-[#C9BCAD]">N : itinéraire</div>
              )}
            </div>
          )}
          </div>

          {/* Messages du moment, empilés au centre (sous la plaque sur petit écran) */}
          <div className="order-last col-span-full flex min-w-0 flex-col items-center gap-2 md:order-none md:col-span-1">
            {telemetry.inStopZone && (
              <div role="status" className="hud w-full max-w-[340px] px-3 py-2 text-center">
                <div className="truncate text-sm font-bold text-[#7FD69B]">Arrêt {telemetry.activeStopName}</div>
                <div className="text-xs text-[#F4EDE1]">
                  {telemetry.speedKmh < 10
                    ? `Porte ouverte, les passagers montent : ${telemetry.boardingProgress} %`
                    : 'Freine (↓ ou S) sous 10 km/h pour embarquer'}
                </div>
                {telemetry.speedKmh < 10 && (
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-black/50">
                    <div className="h-full bg-[#5BC27F]" style={{ width: `${telemetry.boardingProgress}%` }} />
                  </div>
                )}
              </div>
            )}
            {telemetry.worldEventMessage && (
              <div
                role="status"
                className={`max-w-[340px] rounded-md px-3 py-1.5 text-center text-xs font-semibold ${
                  telemetry.worldEventType === 'accident' ? 'bg-[#B4232A] text-white' : 'bg-[#F4A236] text-[#221812]'
                }`}
              >
                {telemetry.worldEventMessage}
              </div>
            )}
          </div>

          {/* Recette, places, et les commandes d'écran */}
          <div className="pointer-events-auto col-start-3 row-start-1 flex flex-col items-end gap-2">
            <div className="hud flex items-baseline gap-4 whitespace-nowrap px-3 py-1.5 tabular-nums">
              <span className="text-sm font-semibold text-[#F4EDE1]" title="Heure (1 h de jeu = 5 min)">
                {telemetry.clock}
              </span>
              <span className="text-lg font-bold text-[#F4A236]" title="Recette (versement)">
                {telemetry.ariaryEarned.toLocaleString('fr-FR')} Ar
              </span>
              <span className="text-sm text-[#C9BCAD]" title="Passagers à bord">
                <b className="text-lg text-[#F4EDE1]">{telemetry.passengersOnBoard}</b>/{telemetry.maxCapacity}
                <span className="hidden sm:inline"> places</span>
              </span>
            </div>
            <div className="hud flex items-center gap-0.5 p-1 text-xs font-semibold text-[#F4EDE1]">
              <button data-act="camera" onClick={cycleCamera} className="hud-btn" title="Changer de caméra">
                <Camera className="h-4 w-4" />
                <span className="hidden sm:inline">{telemetry.onFoot ? 'À pied' : CAMERA_LABELS[cameraMode]}</span>
              </button>
              <button
                onClick={toggleMute}
                className="hud-btn"
                title={isMuted ? 'Activer le son' : 'Couper le son'}
                aria-label={isMuted ? 'Activer le son' : 'Couper le son'}
              >
                {isMuted ? <VolumeX className="h-4 w-4 text-[#FF8A8D]" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <button onClick={() => setHelpOpen(true)} className="hud-btn" title="Touches et démarrage" aria-label="Touches et démarrage">
                <CircleHelp className="h-4 w-4" />
              </button>
              <button
                data-act="menu"
                aria-label="Menu"
                onClick={() => setPanel((p) => (p ? null : 'reglages'))}
                className="hud-btn"
                aria-expanded={panel !== null}
              >
                {panel ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
                <span className="hidden sm:inline">Menu</span>
              </button>
            </div>
          </div>
        </header>

        {/* Menu : toujours monté (la radio et le GPS ne doivent pas se couper), seulement masqué.
            Il recouvre le tableau de bord seulement sur une fenêtre trop basse. */}
        <aside
          className={`hud !bg-[#1E1713]/95 fixed right-3 top-[104px] z-30 max-h-[max(220px,calc(100vh-412px))] w-[min(340px,calc(100vw-24px))] flex-col text-[#F4EDE1] ${
            panel ? 'flex' : 'hidden'
          }`}
        >
          <nav className="flex shrink-0 gap-1 border-b border-white/10 p-1.5">
            {PANEL_TABS.map(([id, label]) => (
              <button key={id} data-tab={id} onClick={() => setPanel(id)} aria-pressed={panel === id} className={`flex-1 ${choice(panel === id)}`}>
                {label}
              </button>
            ))}
          </nav>
          <div className="min-h-0 overflow-y-auto p-3">
            <div hidden={panel !== 'reglages'} className="space-y-3">
              {save && saveLine && saveVehicle && (
                <button data-act="continue" onClick={continueSave} className={`w-full ${choice(false)}`}>
                  Continuer la partie sauvegardée : {formatClock(save)}, {saveLine.number}
                </button>
              )}
              <button
                onClick={() => {
                  setPanel(null);
                  setIsGarageOpen(true);
                }}
                className={`w-full ${choice(false)}`}
              >
                Garage : changer de ligne ou de taxi-be
              </button>
              <fieldset>
                <legend className="mb-1 text-xs text-[#C9BCAD]">Conduite (touche P)</legend>
                <div className="flex gap-1">
                  <button onClick={() => setAssistMode(false)} className={choice(!assistMode)}>Manuelle</button>
                  <button onClick={() => setAssistMode(true)} className={choice(assistMode)}>Assistée</button>
                </div>
              </fieldset>
              <fieldset>
                <legend className="mb-1 text-xs text-[#C9BCAD]">Heure de départ (nouvelle partie)</legend>
                <div className="flex gap-1">
                  {(
                    [
                      ['golden', '17 h 30, coucher de soleil'],
                      ['midday', 'Midi']
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      data-act={id}
                      onClick={() => {
                        setResume(null);
                        setTimeOfDay(id);
                      }}
                      className={choice(timeOfDay === id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="mb-1 text-xs text-[#C9BCAD]">Météo (touche M) : {WEATHER_LABELS[telemetry.weatherKind].toLowerCase()}</legend>
                <div className="flex flex-wrap gap-1">
                  {WEATHER_CHOICES.map((kind) => (
                    <button key={kind} data-weather={kind} onClick={() => setWeatherMode(kind)} className={choice(weatherMode === kind)}>
                      {kind === 'auto' ? 'Automatique' : WEATHER_LABELS[kind]}
                    </button>
                  ))}
                </div>
              </fieldset>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input type="checkbox" checked={showPedals} onChange={(e) => { setShowPedals(e.target.checked); e.target.blur(); }} />
                Pédales et vitesses à l’écran
              </label>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  data-act="ps2"
                  checked={ps2Filter}
                  onChange={(e) => {
                    setPs2Filter(e.target.checked);
                    localStorage.setItem('taxibe-ps2', e.target.checked ? '1' : '0');
                    e.target.blur();
                  }}
                />
                Filtre rétro PS2 (image façon GTA San Andreas)
              </label>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  data-act="ao"
                  checked={ambientOcclusion}
                  onChange={(e) => {
                    setAmbientOcclusion(e.target.checked);
                    localStorage.setItem('taxibe-ao', e.target.checked ? '1' : '0');
                    e.target.blur();
                  }}
                />
                Ombres de contact (plus joli, plus lourd pour la carte graphique)
              </label>
            </div>

            <div hidden={panel !== 'vehicule'} className="space-y-3">
              <div className="text-xs text-[#C9BCAD]">{selectedVehicle.name}</div>
              <Meter label="Moteur" value={`${telemetry.engineHealth} %`} percent={telemetry.engineHealth}
                color={telemetry.engineHealth > 60 ? '#5BC27F' : telemetry.engineHealth > 25 ? '#F4A236' : '#E5484D'} />
              <Meter label="Température d’eau" value={`${telemetry.coolantTemp} °C`} percent={(telemetry.coolantTemp / 120) * 100}
                color={telemetry.coolantTemp > 105 ? '#E5484D' : '#8FD0F5'} />
              <Meter label="Usure de l’embrayage" value={`${telemetry.clutchWear} %`} percent={telemetry.clutchWear}
                color={telemetry.clutchWear > 60 ? '#E5484D' : '#F4A236'} />
              <Meter label="Amortisseurs" value={`${telemetry.suspensionHealth} %`} percent={telemetry.suspensionHealth}
                color={telemetry.suspensionHealth > 50 ? '#5BC27F' : '#E5484D'} />
              <Meter label="Gasoil" value={`${telemetry.fuelPercent} %`} percent={telemetry.fuelPercent} color="#F4A236" />
              <div className="text-xs text-[#C9BCAD] tabular-nums">
                Station GASOIL la plus proche : {telemetry.nearestPumpMeters} m, épicerie : {telemetry.nearestShopMeters} m
              </div>
              <div className="text-xs text-[#C9BCAD] tabular-nums">
                Starter {telemetry.chokePercent} %, glissement d’embrayage {telemetry.clutchSlip} %
              </div>
              <div className="border-t border-white/10 pt-3">
                <div className="text-xs text-[#C9BCAD] tabular-nums">
                  Chauffeur : faim {telemetry.hunger} %, soif {telemetry.thirst} %, vessie {telemetry.bladder} %, stress{' '}
                  {telemetry.stress} %, ivresse {telemetry.intoxication} %, fatigue {telemetry.fatigue} % (maison à{' '}
                  {telemetry.homeMeters} m). À pied : U pipi, G doigt d’honneur (stress −).
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {(
                    [
                      ['beer', '1 Bière', telemetry.inventory.beer],
                      ['toka', '2 Toka', telemetry.inventory.toka],
                      ['cigarette', '3 Cigarette', telemetry.cigaretteCount],
                      ['food', '4 Mofo', telemetry.inventory.mofo],
                      ['water', '5 Eau', telemetry.inventory.rano],
                      ['jerrycan', '6 Bidon', telemetry.inventory.jerrycan]
                    ] as const
                  ).map(([action, label, count]) => (
                    <button key={action} onClick={() => triggerCockpitAction(action)} className={`${choice(false)} tabular-nums`}>
                      {label} ({count})
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-xs text-[#C9BCAD]">{telemetry.cockpitHint}</p>
              </div>
            </div>

            <div hidden={panel !== 'radio'}>
              <TaxibeRadio />
            </div>

            <div hidden={panel !== 'gps'}>
              <p className="mb-2 text-xs text-[#C9BCAD]">Position dans le jeu : {telemetry.currentGps}</p>
              <GpsTracker active={panel === 'gps'} fallbackCoordinates={selectedLine.stops[0]?.gpsCoords ?? '-18.9146,47.5300'} />
            </div>
          </div>
        </aside>

        <footer className="pointer-events-none fixed inset-x-3 bottom-3 z-20 flex flex-wrap-reverse items-end justify-between gap-3">
          {/* Bas gauche : dialogue, puis les actions au volant */}
          <div className="flex min-w-0 flex-1 basis-[300px] flex-col items-start gap-2">
            {caption && <p className="hud max-w-[420px] px-3 py-2 text-sm leading-snug text-[#F4EDE1]">{caption}</p>}
            <div className="pointer-events-auto flex flex-wrap items-center gap-2">
              <div className="hud flex gap-0.5 p-1 text-xs font-semibold text-[#F4EDE1]">
                {!telemetry.onFoot && (
                  <button onClick={() => setHornTrigger((h) => h + 1)} className="hud-btn" title="Klaxonner (H)">
                    <BellElectric className="h-4 w-4" />
                    Klaxon
                  </button>
                )}
                <button onClick={() => soundEngine.playKapokaRoa()} className="hud-btn" title="Kapoka roa : deux coups sur la carrosserie">
                  <HandMetal className="h-4 w-4" />
                  Pak-pak
                </button>
                <button data-act="foot" onClick={toggleFoot} className="hud-btn" title="Sortir du taxi-be ou y remonter (Entrée)">
                  <DoorOpen className="h-4 w-4" />
                  {telemetry.onFoot ? 'Monter' : 'Sortir'}
                </button>
              </div>
              {showPedals && (
                <>
                  <div className="hud flex gap-1 p-1">
                    <button {...hold('left')} className="pedal w-11" title="Tourner à gauche (← / Q / A)" aria-label="Tourner à gauche">
                      <ChevronLeft className="h-5 w-5" />
                    </button>
                    <button {...hold('brake')} className="pedal px-3" title="Freiner (↓ / S)">
                      <ChevronDown className="h-4 w-4" /> Frein
                    </button>
                    <button {...hold('throttle')} className="pedal px-4" title="Accélérer (↑ / Z / W)">
                      <ChevronUp className="h-4 w-4" /> Gaz
                    </button>
                    <button {...hold('right')} className="pedal w-11" title="Tourner à droite (→ / D)" aria-label="Tourner à droite">
                      <ChevronRight className="h-5 w-5" />
                    </button>
                  </div>
                  <div className="hud flex gap-1 p-1">
                    {(
                      [
                        ['clutch', 'X', 'Embrayage (X)', touchControls.clutch || telemetry.clutchPercent > 55],
                        ['choke', 'C', 'Starter (C)', touchControls.choke || telemetry.chokePercent > 40],
                        ['starter', 'I', 'Démarreur (I)', touchControls.starter || telemetry.engineState === 'cranking'],
                        ['shiftUp', 'E', 'Monter un rapport (E)', touchControls.shiftUp],
                        ['shiftDown', 'R', 'Descendre un rapport, marche arrière (R)', touchControls.shiftDown]
                      ] as const
                    ).map(([key, letter, title, on]) => (
                      <button key={key} {...hold(key)} className={`pedal w-9 ${on ? '!bg-[#F4A236] !text-[#221812]' : ''}`} title={title} aria-label={title}>
                        {letter}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Bas droite : alertes (deux au plus) puis le tableau de bord */}
          <div className="ml-auto flex w-[min(270px,100%)] flex-col gap-1.5">
            {driveWarnings.slice(0, 2).map((w) => (
              <div key={w.text} role="alert" className={`rounded-md px-2.5 py-1.5 text-xs font-semibold leading-snug ${WARNING_STYLE[w.level]}`}>
                {w.text}
              </div>
            ))}
            <div className="hud pointer-events-auto px-3 py-2.5 text-[#F4EDE1] tabular-nums">
              {/* à pied : pas de compteur ni d'embrayage, seulement les voyants et les besoins */}
              {!telemetry.onFoot && (
              <>
              <div className="flex items-end justify-between">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-5xl font-extrabold leading-none">{telemetry.speedKmh}</span>
                  <span className="text-xs text-[#C9BCAD]">km/h</span>
                </div>
                <span
                  title="Rapport engagé (E / R avec l’embrayage X)"
                  className={`flex h-11 w-11 items-center justify-center rounded-md text-2xl font-extrabold ${
                    telemetry.gear === 'R' ? 'bg-[#B4232A] text-white' : 'bg-[#F4EDE1] text-[#221812]'
                  }`}
                >
                  {telemetry.gear}
                </span>
              </div>

              {/* compte-tours avec zone rouge */}
              <div className="relative mt-2 h-1.5 overflow-hidden rounded-full bg-black/50">
                <div className="absolute inset-y-0 right-0 bg-[#E5484D]/40" style={{ width: `${Math.max(0, 100 - redlinePercent)}%` }} />
                <div className="relative h-full" style={{ width: `${rpmPercent}%`, backgroundColor: tachColor }} />
              </div>
              <div className="mt-1 flex justify-between gap-2 text-[11px] text-[#C9BCAD]">
                <span>
                  {telemetry.rpm} tr/min
                  {telemetry.limiterActive && <b className="text-[#FF8A8D]"> coupure</b>}
                </span>
                <span>
                  {surfaceLabel}
                  {telemetry.roadGradePercent !== 0 && `, pente ${telemetry.roadGradePercent > 0 ? '+' : ''}${telemetry.roadGradePercent} %`}
                  {telemetry.isDrifting && <b className="text-[#F4A236]">, glisse</b>}
                </span>
              </div>

              {!assistMode && (
                <div className="mt-1.5 flex items-center gap-2 text-[11px] text-[#C9BCAD]">
                  <span className="w-[104px] shrink-0">
                    {telemetry.clutchPercent > 55 ? 'Débrayé' : telemetry.clutchSlip > 22 ? 'Ça patine' : 'Embrayé'} {telemetry.clutchPercent} %
                  </span>
                  <div className="h-1 flex-1 overflow-hidden rounded-full bg-black/50">
                    <div className="h-full bg-[#F4A236]" style={{ width: `${telemetry.clutchPercent}%` }} />
                  </div>
                </div>
              )}
              </>
              )}

              {/* voyants */}
              <div className={`flex items-center gap-1 text-[11px] font-semibold ${telemetry.onFoot ? '' : 'mt-2 border-t border-white/10 pt-1.5'}`}>
                <span className={`mr-auto ${engineStatus.classes}`}>
                  {engineStatus.label}
                  {telemetry.chokePercent > 0 && <span className="text-[#F4A236]">, starter</span>}
                </span>
                <button
                  onClick={() => setHeadlightTrigger((h) => h + 1)}
                  className={`hud-btn !p-1.5 ${telemetry.headlightMode === 2 ? 'text-[#8FD0F5]' : telemetry.headlightMode === 1 ? 'text-[#F4A236]' : 'text-[#8C7E70]'}`}
                  title={`Phares (L) : ${['éteints', 'croisement', 'pleins phares'][telemetry.headlightMode]}`}
                  aria-label="Phares"
                >
                  <Lightbulb className="h-4 w-4" />
                </button>
                <button
                  onClick={() => setPanel((p) => (p === 'vehicule' ? null : 'vehicule'))}
                  className={`hud-btn !p-1.5 ${mechAlert ? 'text-[#FF8A8D]' : 'text-[#8C7E70]'}`}
                  title={mechAlert ? 'Mécanique : à vérifier' : 'Mécanique : rien à signaler'}
                  aria-label="Mécanique"
                >
                  <Wrench className="h-4 w-4" />
                </button>
                <button onClick={toggleAssist} className="hud-btn !px-2 !py-1" title="Conduite manuelle ou assistée (P)">
                  {assistMode ? 'Assistée' : 'Manuelle'}
                </button>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-[#C9BCAD]">
                {(
                  [
                    ['Faim', telemetry.hunger, 'à 100 %, le chauffeur meurt', NEEDS_RATES.warnAt],
                    ['Soif', telemetry.thirst, 'à 100 %, le chauffeur meurt', NEEDS_RATES.warnAt],
                    ['Vessie', telemetry.bladder, 'à pied, U pour faire pipi ; à 100 %, on se fait dessus', NEEDS_RATES.warnAt],
                    ['Fatigue', telemetry.fatigue, 'monte avec les heures, plus vite au volant et la nuit ; dors dans ton lit (E maintenu)', FATIGUE.blurAt]
                  ] as const
                ).map(([label, value, hint, warnAt]) => (
                  <div key={label} title={`${label} : ${value} % (${hint})`}>
                    <div className="flex justify-between">
                      <span>{label}</span>
                      <span className={value >= warnAt ? 'font-bold text-[#FF8A8D]' : 'text-[#F4EDE1]'}>{value} %</span>
                    </div>
                    <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-black/50">
                      <div className="h-full" style={{ width: `${value}%`, backgroundColor: value >= warnAt ? '#E5484D' : '#C9A26B' }} />
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-1 flex justify-between text-[11px] text-[#A5988A]">
                <span>Tour {telemetry.lapCount}</span>
                <span>{telemetry.distanceMeters} / {telemetry.routeLengthMeters} m</span>
              </div>
            </div>
          </div>
        </footer>

        <DrivingControlsCard telemetry={telemetry} open={helpOpen} onClose={() => setHelpOpen(false)} />
      </div>

      <GarageModal
        isOpen={isGarageOpen}
        onClose={() => setIsGarageOpen(false)}
        selectedLine={selectedLine}
        onSelectLine={(line) => {
          setResume(null);
          setSelectedLine(line);
        }}
        selectedVehicle={selectedVehicle}
        onSelectVehicle={(v) => {
          setResume(null);
          setSelectedVehicle(v);
        }}
      />
    </div>
  );
}

export default App;
