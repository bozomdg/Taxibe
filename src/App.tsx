import { useState, useCallback, useEffect } from 'react';
import {
  MapPin,
  Volume2,
  VolumeX,
  Camera,
  Sun,
  Sunset,
  Wrench,
  Users,
  Coins,
  Navigation,
  ShieldAlert,
  Fuel,
  BellElectric,
  HandMetal,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Thermometer,
  Gauge,
  CloudRain,
  Lightbulb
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
import { WEATHER_LABELS, type WeatherKind } from './engine/weather';

interface DriveWarning {
  text: string;
  classes: string;
}

/** Libellé + couleur de l'état moteur (conduite manuelle). */
function engineStatusOf(telemetry: TelemetryState): { label: string; classes: string } {
  switch (telemetry.engineState) {
    case 'running':
      return {
        label: telemetry.coolantTemp < 45 ? 'MOTEUR FROID' : 'EN MARCHE',
        classes:
          telemetry.coolantTemp < 45
            ? 'bg-[#38BDF8]/20 text-[#7DD3FC]'
            : 'bg-[#34A853]/20 text-[#86EFAC]'
      };
    case 'cranking':
      return { label: 'DÉMARREUR', classes: 'bg-[#F4A236]/25 text-[#FDE9C9]' };
    case 'stalled':
      return { label: 'CALÉ', classes: 'bg-[#DC2626]/30 text-[#FCA5A5] animate-pulse' };
    default:
      return { label: 'MOTEUR COUPÉ', classes: 'bg-white/10 text-[#D6C7B8]' };
  }
}

/** Alertes mécaniques prioritaires affichées dans le HUD. */
function driveWarningsOf(telemetry: TelemetryState): DriveWarning[] {
  const out: DriveWarning[] = [];
  if (telemetry.engineState === 'stalled') {
    out.push({
      text: 'MOTEUR CALÉ — maintiens X + C puis I pour relancer',
      classes: 'bg-[#DC2626]/25 text-[#FCA5A5]'
    });
  }
  if (telemetry.engineState === 'off' && telemetry.coolantTemp < 45) {
    out.push({
      text: 'Moteur froid : starter (C) obligatoire pour démarrer',
      classes: 'bg-[#F4A236]/20 text-[#FDE9C9]'
    });
  }
  if (telemetry.chokePercent > 55 && telemetry.coolantTemp > 70) {
    out.push({
      text: 'Starter encore tiré à chaud : le moteur va se noyer',
      classes: 'bg-[#F4A236]/20 text-[#FDE9C9]'
    });
  }
  if (telemetry.coolantTemp > 105) {
    out.push({
      text: `SURCHAUFFE ${telemetry.coolantTemp}°C — lève le pied, le joint de culasse va lâcher`,
      classes: 'bg-[#DC2626]/30 text-[#FCA5A5]'
    });
  }
  if (telemetry.engineHealth <= 40 && telemetry.engineHealth > 0) {
    out.push({
      text: `Moteur fatigué (${telemetry.engineHealth} %) : surrégime ou surchauffe`,
      classes: 'bg-[#DC2626]/20 text-[#FCA5A5]'
    });
  }
  if (telemetry.engineHealth <= 0) {
    out.push({
      text: 'MOTEUR DÉTRUIT — plus aucun démarrage possible',
      classes: 'bg-[#DC2626]/40 text-white'
    });
  }
  if (telemetry.clutchWear > 65) {
    out.push({
      text: `Embrayage usé (${telemetry.clutchWear} %) : il patine sous les gaz`,
      classes: 'bg-[#F4A236]/20 text-[#FDE9C9]'
    });
  }
  if (telemetry.clutchSlip > 45 && telemetry.engineState === 'running') {
    out.push({
      text: 'Embrayage qui patine — relâche la pédale X plus franchement',
      classes: 'bg-white/10 text-[#FAF6F0]'
    });
  }
  if (telemetry.wheelSlip > 30) {
    out.push({
      text: 'Les roues motrices patinent — lève un peu le pied',
      classes: 'bg-white/10 text-[#FAF6F0]'
    });
  }
  if (telemetry.fuelPercent <= 4) {
    out.push({ text: 'Panne sèche imminente', classes: 'bg-[#DC2626]/25 text-[#FCA5A5]' });
  }
  return out;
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
    setCameraMode('cockpit');
    setCockpitAction((current) => ({ id: (current?.id ?? 0) + 1, action }));
  };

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
  const toggleAssist = () => setAssistMode((prev) => !prev);
  const setTouchHold = useCallback(
    (
      key: 'clutch' | 'starter' | 'choke' | 'shiftUp' | 'shiftDown' | 'handbrake',
      value: boolean
    ) => {
      setTouchControls((c) => ({ ...c, [key]: value }));
    },
    []
  );

  // Touche P : basculer conduite manuelle / assistée
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'KeyP') setAssistMode((prev) => !prev);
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
    cockpitMessage: 'Touches 1 / 2 / 3 : boire ou fumer, même en roulant.',
    cockpitHint:
      'Vue chauffeur : clique la clé, la tirette de starter, le levier de vitesses ou le frein à main.',
    worldEventMessage: '',
    worldEventType: null,
    weatherKind: 'clear',
    weatherRain: 0,
    headlightMode: 0
  });

  const handleTelemetryUpdate = useCallback((newState: TelemetryState) => {
    setTelemetry(newState);
  }, []);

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

  const WEATHER_CYCLE: (WeatherKind | 'auto')[] = [
    'auto',
    'clear',
    'cloudy',
    'drizzle',
    'rain',
    'storm',
    'fog'
  ];
  const cycleWeather = () => {
    setWeatherMode((prev) => {
      const idx = WEATHER_CYCLE.indexOf(prev);
      return WEATHER_CYCLE[(idx + 1) % WEATHER_CYCLE.length];
    });
  };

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
  const tachColor = telemetry.limiterActive
    ? '#DC2626'
    : telemetry.rpm > telemetry.redlineRpm
      ? '#E05A2B'
      : telemetry.rpm > telemetry.redlineRpm * 0.75
        ? '#F4A236'
        : '#34A853';
  const driveWarnings = driveWarningsOf(telemetry);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#1C1613] select-none">
      {/* 100vw x 100vh 3D WebGL Madagascar Viewport */}
      <TaxibeCanvas3D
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
      />

      <GpsTracker fallbackCoordinates={selectedLine.stops[0]?.gpsCoords ?? '-18.9146,47.5300'} />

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

      {/* TOP DECORATIVE MALAGASY GUARDAKOR RIBBON (Thin 4px accent) */}
      <div className="pointer-events-none fixed top-0 inset-x-0 h-1 guardakor-stripe z-20" />

      {/* =====================================================================
          PERIPHERAL HUD — ZONE 1: TOP-LEFT (Route, GPS Street View & Next Stop)
         ===================================================================== */}
      <div className="fixed top-4 left-4 z-20 w-[330px] sm:w-[375px] rounded-2xl hud-glass p-3.5 text-[#FAF6F0] transition-all">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="px-2.5 py-1 rounded-lg font-display font-extrabold text-xs sm:text-sm text-white shrink-0 shadow"
              style={{ backgroundColor: selectedLine.bannerHex }}
            >
              LIGNE {selectedLine.number}
            </span>
            <div className="min-w-0">
              <h1 className="text-xs sm:text-sm font-display font-bold text-white truncate">
                {selectedLine.name}
              </h1>
              <div className="flex items-center gap-1.5 text-[11px] font-mono-num text-[#D6C7B8]">
                <MapPin className="w-3 h-3 text-[#E05A2B] shrink-0" />
                <span className="truncate">GPS: {telemetry.currentGps}</span>
              </div>
            </div>
          </div>

          <button
            onClick={() => setIsGarageOpen(true)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] font-semibold text-[#FAF6F0] transition cursor-pointer shrink-0"
            title="Changer de Taxibe ou de Ligne"
          >
            <Wrench className="w-3.5 h-3.5 text-[#F4A236]" />
            <span>Garage</span>
          </button>
        </div>

        {/* Next Stop Bar */}
        <div className="mt-3 pt-2.5 border-t border-white/10">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#D6C7B8] flex items-center gap-1">
              <Navigation className="w-3.5 h-3.5 text-[#34A853]" />
              Prochain arrêt :
            </span>
            <span className="font-mono-num font-bold text-[#F4A236]">
              à {telemetry.nextStopDistance} m
            </span>
          </div>
          <div className="text-xs sm:text-sm font-bold text-white truncate mt-0.5">
            {telemetry.nextStopName}
          </div>

          {/* Route Loop Mini-Map Progress Bar with 4 Stop Pins */}
          <div className="relative mt-2.5 h-2.5 rounded-full bg-black/50 border border-white/10 overflow-visible">
            <div
              className="h-full rounded-full transition-all duration-150"
              style={{
                width: `${routeProgressPercent}%`,
                backgroundColor: selectedLine.bannerHex
              }}
            />
            {selectedLine.stops.map((st) => {
              const stopZ =
                selectedRouteFrame?.stopZ[st.id] ?? st.distanceMeters;
              const leftPct =
                (stopZ / Math.max(1, telemetry.routeLengthMeters)) * 100;
              return (
                <div
                  key={st.id}
                  style={{ left: `${leftPct}%` }}
                  className=" -translate-x-1/2 -top-1 absolute w-2.5 h-4 rounded-sm bg-[#FAF6F0] border border-[#1C1613]"
                  title={st.name}
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* =====================================================================
          PERIPHERAL HUD — ZONE 2: TOP-RIGHT (Ariary Fare, Passengers & Tech Stack Blueprint CTA)
         ===================================================================== */}
      <div className="fixed top-4 right-4 z-20 flex flex-col items-end gap-2.5">
        {/* Main Telemetry Pill + Blueprint Button */}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {cameraMode === 'cockpit' ? (
            <div className="w-[min(440px,calc(100vw-32px))] rounded-2xl hud-glass p-3 text-[#FAF6F0] pointer-events-auto">
              <div className="text-[10px] uppercase tracking-wider text-[#F4A236] font-bold">Consommables • Vue chauffeur</div>
              <div className="text-xs text-[#D6C7B8] mt-1">Soif {telemetry.thirst}% · Stress {telemetry.stress}% · Ivresse {telemetry.intoxication}% · Cigarettes {telemetry.cigaretteCount}</div>
              <div className="flex gap-1.5 mt-2">
                <button
                  onClick={(e) => {
                    e.currentTarget.blur();
                    triggerCockpitAction('beer');
                  }}
                  title="Boire une bière (touche 1)"
                  className="px-2.5 py-2 rounded-lg bg-amber-700/70 hover:bg-amber-600 text-xs font-bold cursor-pointer"
                >
                  1 Bière
                </button>
                <button
                  onClick={(e) => {
                    e.currentTarget.blur();
                    triggerCockpitAction('toka');
                  }}
                  title="Boire du Toka gasy (touche 2)"
                  className="px-2.5 py-2 rounded-lg bg-orange-800/80 hover:bg-orange-700 text-xs font-bold cursor-pointer"
                >
                  2 Toka gasy
                </button>
                <button
                  onClick={(e) => {
                    e.currentTarget.blur();
                    triggerCockpitAction('cigarette');
                  }}
                  title="Fumer une cigarette gasy (touche 3)"
                  className="px-2.5 py-2 rounded-lg bg-stone-600/80 hover:bg-stone-500 text-xs font-bold cursor-pointer"
                >
                  3 Cigarette gasy
                </button>
              </div>
              <div className="text-[11px] text-amber-200/90 mt-1.5 leading-snug">
                {telemetry.cockpitMessage}
              </div>
              <div className="text-[11px] text-[#D6C7B8] mt-1 leading-snug">
                {telemetry.cockpitHint}
              </div>
            </div>
          ) : (
            <div className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl hud-glass text-[11px] text-[#D6C7B8]">
              <span className="text-[#F4A236] font-bold">1/2/3</span>
              <span>Bière · Toka · Cigarette (Vue Chauffeur)</span>
            </div>
          )}
          {/* Recette Ariary & Passagers Card */}
          <div className="flex items-center gap-4 px-4 py-2.5 rounded-2xl hud-glass">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-[#F4A236]/20 border border-[#F4A236]/40 flex items-center justify-center">
                <Coins className="w-4 h-4 text-[#F4A236]" />
              </div>
              <div>
                <div className="text-[10px] font-mono-num uppercase text-[#D6C7B8]">
                  Recette (Versement)
                </div>
                <div className="text-sm sm:text-base font-mono-num font-bold text-[#F4A236]">
                  {telemetry.ariaryEarned.toLocaleString('fr-FR')} Ar
                </div>
              </div>
            </div>

            <div className="h-7 w-px bg-white/15" />

            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-[#34A853]/20 border border-[#34A853]/40 flex items-center justify-center">
                <Users className="w-4 h-4 text-[#34A853]" />
              </div>
              <div>
                <div className="text-[10px] font-mono-num uppercase text-[#D6C7B8]">
                  Passagers
                </div>
                <div className="text-sm sm:text-base font-mono-num font-bold text-white">
                  {telemetry.passengersOnBoard}{' '}
                  <span className="text-xs text-[#D6C7B8]">/ {telemetry.maxCapacity}</span>
                </div>
              </div>
            </div>
          </div>

        </div>

        {/* Quick Utility Controls (Camera, Golden Hour / Midday, Audio Mute) */}
        <div className="flex items-center gap-2">
          <button
            onClick={cycleCamera}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl hud-glass hover:bg-white/15 text-xs font-medium text-[#FAF6F0] transition cursor-pointer"
            title="Changer l'angle de caméra"
          >
            <Camera className="w-3.5 h-3.5 text-[#F4A236]" />
            <span>
              {cameraMode === 'chase'
                ? 'Vue 3e Personne'
                : cameraMode === 'cockpit'
                  ? 'Vue Chauffeur'
                  : 'Vue Drone Google Earth'}
            </span>
          </button>

          <button
            onClick={() =>
              setTimeOfDay((prev) => (prev === 'golden' ? 'midday' : 'golden'))
            }
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl hud-glass hover:bg-white/15 text-xs font-medium text-[#FAF6F0] transition cursor-pointer"
            title="Changer l'heure et l'éclairage de Madagascar"
          >
            {timeOfDay === 'golden' ? (
              <>
                <Sunset className="w-3.5 h-3.5 text-[#E05A2B]" />
                <span className="hidden sm:inline">Soleil Couchant Tana</span>
              </>
            ) : (
              <>
                <Sun className="w-3.5 h-3.5 text-[#F4A236]" />
                <span className="hidden sm:inline">Zénith Tropical</span>
              </>
            )}
          </button>

          <button
            onClick={cycleWeather}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl hud-glass hover:bg-white/15 text-xs font-medium text-[#FAF6F0] transition cursor-pointer"
            title="Changer la météo (touche M)"
          >
            <CloudRain
              className={`w-3.5 h-3.5 ${
                telemetry.weatherRain > 0.1 ? 'text-[#38BDF8]' : 'text-[#F4A236]'
              }`}
            />
            <span className="hidden sm:inline">
              {WEATHER_LABELS[telemetry.weatherKind]}
            </span>
            {weatherMode === 'auto' && (
              <span className="text-[10px] font-mono-num uppercase px-1.5 py-0.5 rounded bg-white/10 text-[#D6C7B8]">
                Auto
              </span>
            )}
          </button>

          <button
            onClick={(e) => {
              e.currentTarget.blur();
              setHeadlightTrigger((h) => h + 1);
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl hud-glass hover:bg-white/15 text-xs font-medium transition cursor-pointer ${
              telemetry.headlightMode === 2
                ? 'text-[#7DD3FC] border border-[#38BDF8]/50'
                : telemetry.headlightMode === 1
                  ? 'text-[#FDE9C9] border border-[#F4A236]/50'
                  : 'text-[#FAF6F0]'
            }`}
            title="Phares (touche L) : Éteints / Croisement / Pleins phares"
          >
            <Lightbulb
              className={`w-3.5 h-3.5 ${
                telemetry.headlightMode === 2
                  ? 'text-[#38BDF8]'
                  : telemetry.headlightMode === 1
                    ? 'text-[#F4A236]'
                    : 'text-[#D6C7B8]'
              }`}
            />
            <span className="hidden sm:inline">
              {telemetry.headlightMode === 2
                ? 'Pleins phares'
                : telemetry.headlightMode === 1
                  ? 'Croisement'
                  : 'Phares'}
            </span>
          </button>

          <button
            onClick={toggleMute}
            className="p-2 rounded-xl hud-glass hover:bg-white/15 text-[#FAF6F0] transition cursor-pointer"
            title={isMuted ? 'Activer le son' : 'Couper le son'}
          >
            {isMuted ? (
              <VolumeX className="w-4 h-4 text-[#DC2626]" />
            ) : (
              <Volume2 className="w-4 h-4 text-[#34A853]" />
            )}
          </button>
        </div>
      </div>

      {/* =====================================================================
          CENTER DYNAMIC POPUP WHEN STOPPED AT AN ARRÊT TAXIBE
         ===================================================================== */}
      {telemetry.inStopZone && (
        <div className="fixed top-28 left-1/2 -translate-x-1/2 z-20 px-5 py-3 rounded-2xl hud-glass-warm border border-[#34A853] text-center shadow-2xl animate-bounce">
          <div className="text-xs font-mono-num uppercase tracking-wider text-[#34A853] font-bold">
            Zone d’Arrêt Taxibe — {telemetry.activeStopName}
          </div>
          <div className="text-sm font-display font-bold text-white mt-0.5">
            {telemetry.speedKmh < 10
              ? `Porte ouverte : Descente & montée des passagers (${telemetry.boardingProgress}%)`
              : 'Freinez (↓ ou S) à moins de 10 km/h pour embarquer les passagers !'}
          </div>
          {telemetry.speedKmh < 10 && (
            <div className="mt-2 w-56 mx-auto h-2 rounded-full bg-black/50 overflow-hidden">
              <div
                className="h-full bg-[#34A853] transition-all duration-100"
                style={{ width: `${telemetry.boardingProgress}%` }}
              />
            </div>
          )}
        </div>
      )}

      {telemetry.worldEventMessage && (
        <div
          role="status"
          className={`fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 max-w-[min(620px,calc(100vw-32px))] rounded-2xl border px-5 py-3 text-center shadow-2xl backdrop-blur-md ${telemetry.worldEventType === 'accident'
            ? 'border-red-400 bg-red-950/90 text-red-50'
            : telemetry.worldEventType === 'police'
              ? 'border-blue-400 bg-blue-950/90 text-blue-50'
              : 'border-amber-300 bg-amber-950/90 text-amber-50'
            }`}
        >
          <div className="text-[10px] font-bold uppercase tracking-[0.2em] opacity-80">
            {telemetry.worldEventType === 'accident' ? 'Accident' : telemetry.worldEventType === 'police' ? 'Contrôle de police' : 'Passage piéton'}
          </div>
          <div className="mt-1 text-sm font-bold">{telemetry.worldEventMessage}</div>
        </div>
      )}

      {/* =====================================================================
          PERIPHERAL HUD — ZONE 3: BOTTOM-LEFT (Receveur Callout & Driving Controls)
         ===================================================================== */}
      <div className="fixed bottom-4 left-4 z-20 flex flex-col gap-2.5 max-w-[390px]">
        {/* Touch / Mouse Pedagogical Driving Pad + Horn + Kapoka Roa */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1.5 rounded-2xl hud-glass">
            <button
              onMouseDown={() => setTouchControls((c) => ({ ...c, left: true }))}
              onMouseUp={() => setTouchControls((c) => ({ ...c, left: false }))}
              onMouseLeave={() => setTouchControls((c) => ({ ...c, left: false }))}
              onTouchStart={() => setTouchControls((c) => ({ ...c, left: true }))}
              onTouchEnd={() => setTouchControls((c) => ({ ...c, left: false }))}
              className="w-9 h-9 rounded-xl bg-white/10 active:bg-[#E05A2B] flex items-center justify-center text-white transition cursor-pointer"
              title="Tourner à gauche (← / Q / A)"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              onMouseDown={() => setTouchControls((c) => ({ ...c, throttle: true }))}
              onMouseUp={() => setTouchControls((c) => ({ ...c, throttle: false }))}
              onMouseLeave={() => setTouchControls((c) => ({ ...c, throttle: false }))}
              onTouchStart={() => setTouchControls((c) => ({ ...c, throttle: true }))}
              onTouchEnd={() => setTouchControls((c) => ({ ...c, throttle: false }))}
              className="px-3 h-9 rounded-xl bg-[#2E8B57] active:bg-[#34A853] flex items-center gap-1 text-xs font-bold text-white transition cursor-pointer"
              title="Accélérer (↑ / Z / W)"
            >
              <ChevronUp className="w-4 h-4" />
              <span>Gaz</span>
            </button>
            <button
              onMouseDown={() => setTouchControls((c) => ({ ...c, brake: true }))}
              onMouseUp={() => setTouchControls((c) => ({ ...c, brake: false }))}
              onMouseLeave={() => setTouchControls((c) => ({ ...c, brake: false }))}
              onTouchStart={() => setTouchControls((c) => ({ ...c, brake: true }))}
              onTouchEnd={() => setTouchControls((c) => ({ ...c, brake: false }))}
              className="px-2.5 h-9 rounded-xl bg-[#DC2626]/80 active:bg-[#DC2626] flex items-center gap-1 text-xs font-bold text-white transition cursor-pointer"
              title="Freiner (↓ / S)"
            >
              <ChevronDown className="w-4 h-4" />
              <span>Frein</span>
            </button>
            <button
              onMouseDown={() => setTouchControls((c) => ({ ...c, right: true }))}
              onMouseUp={() => setTouchControls((c) => ({ ...c, right: false }))}
              onMouseLeave={() => setTouchControls((c) => ({ ...c, right: false }))}
              onTouchStart={() => setTouchControls((c) => ({ ...c, right: true }))}
              onTouchEnd={() => setTouchControls((c) => ({ ...c, right: false }))}
              className="w-9 h-9 rounded-xl bg-white/10 active:bg-[#E05A2B] flex items-center justify-center text-white transition cursor-pointer"
              title="Tourner à droite (→ / D)"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>

          <button
            onClick={() => setHornTrigger((h) => h + 1)}
            className="flex items-center gap-1.5 px-3 py-2.5 rounded-2xl hud-glass hover:bg-[#F4A236]/20 border border-[#F4A236]/40 text-xs font-bold text-[#F4A236] transition cursor-pointer"
            title="Klaxonner (Espace ou H)"
          >
            <BellElectric className="w-4 h-4" />
            <span className="hidden sm:inline">Klaxon</span>
          </button>

          <button
            onClick={() => soundEngine.playKapokaRoa()}
            className="flex items-center gap-1.5 px-3 py-2.5 rounded-2xl hud-glass hover:bg-[#E05A2B]/25 border border-[#E05A2B]/40 text-xs font-bold text-[#FAF6F0] transition cursor-pointer"
            title="Taper 2 fois sur la carrosserie (Kapoka roa : Pak-Pak!)"
          >
            <HandMetal className="w-4 h-4 text-[#E05A2B]" />
            <span className="hidden sm:inline">Pak-Pak!</span>
          </button>
        </div>

        {/* Receveur ("Mpanampy") Live Speech Card */}
        <div className="p-3.5 rounded-2xl hud-glass border-l-4 border-l-[#E05A2B]">
          <div className="flex items-center justify-between text-[11px] font-mono-num uppercase tracking-wider text-[#F4A236]">
            <span>Receveur (Mpanampy) • {selectedVehicle.name}</span>
            <span>Clavier : Flèches / ZQSD</span>
          </div>
          <p className="text-xs sm:text-sm font-medium text-[#FAF6F0] mt-1 leading-snug">
            « {telemetry.receveurMessage} »
          </p>
        </div>
      </div>

      {/* =====================================================================
          PERIPHERAL HUD — ZONE 4: BOTTOM-RIGHT (Speedometer, Gear/RPM, Fuel & Lavaka Suspension)
         ===================================================================== */}
      <div className="fixed bottom-4 right-4 z-20 w-[265px] sm:w-[295px] p-4 rounded-2xl hud-glass text-[#FAF6F0]">
        <div className="flex items-baseline justify-between">
          <div>
            <span className="text-[10px] font-mono-num uppercase tracking-wider text-[#D6C7B8] block">
              Vitesse Taxibe
            </span>
            <div className="flex items-baseline gap-1.5">
              <span className="text-3xl sm:text-4xl font-mono-num font-extrabold text-white">
                {telemetry.speedKmh}
              </span>
              <span className="text-xs font-mono-num text-[#F4A236] font-bold">
                KM/H
              </span>
              <span
                className={`ml-1 px-2 py-0.5 rounded-md font-mono-num text-xs font-extrabold border ${telemetry.gear === 'R'
                  ? 'bg-[#DC2626]/25 border-[#DC2626] text-[#FCA5A5]'
                  : 'bg-[#F4A236]/20 border-[#F4A236]/50 text-[#F4A236]'
                  }`}
                title="Boîte manuelle 5 rapports + marche arrière (E / R avec l’embrayage X)"
              >
                {telemetry.gear}
              </span>
            </div>
          </div>

          <div className="text-right">
            <span className="text-[10px] font-mono-num uppercase text-[#D6C7B8] block">
              Tour {telemetry.lapCount} • Pente {telemetry.roadGradePercent > 0 ? `+${telemetry.roadGradePercent}` : telemetry.roadGradePercent}%
            </span>
            <span className="text-sm font-mono-num font-bold text-[#FAF6F0]">
              {telemetry.distanceMeters} / {telemetry.routeLengthMeters} m
            </span>
          </div>
        </div>

        {/* État moteur & revêtement */}
        <div className="mt-2 flex items-center justify-between text-[10px] font-mono-num text-[#D6C7B8]">
          <span className="flex items-center gap-1.5">
            <span className={`px-1.5 py-0.5 rounded font-bold ${engineStatus.classes}`}>
              {engineStatus.label}
            </span>
            <span>{telemetry.rpm} tr/min</span>
            {telemetry.limiterActive && (
              <span className="text-[#FCA5A5] font-bold animate-pulse">COUPURE</span>
            )}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded ${telemetry.surfaceType === 'laterite'
              ? 'bg-[#B9381E]/30 text-[#FDBA74]'
              : telemetry.surfaceType === 'cobble'
                ? 'bg-white/10 text-[#E2E8F0]'
                : 'bg-[#34A853]/20 text-[#86EFAC]'
              }`}
          >
            {telemetry.surfaceType === 'laterite'
              ? 'Tany Mena (Terre)'
              : telemetry.surfaceType === 'cobble'
                ? 'Pavés Granit'
                : 'Bitume'}
            {telemetry.isDrifting ? ' • Glisse!' : ''}
          </span>
        </div>

        {/* Compte-tours avec zone rouge et coupure d’allumage */}
        <div className="relative mt-1.5 h-2.5 rounded-full bg-black/50 overflow-hidden">
          <div
            className="absolute inset-y-0 right-0 bg-[#DC2626]/30"
            style={{ width: `${Math.max(0, 100 - redlinePercent)}%` }}
          />
          <div
            className="h-full transition-all duration-100 rounded-full relative"
            style={{ width: `${rpmPercent}%`, backgroundColor: tachColor }}
          />
        </div>

        {/* Embrayage + grille de boîte manuelle */}
        <div className="mt-2 flex items-end justify-between gap-3">
          <div className="flex-1">
            <div className="flex items-center justify-between text-[10px] font-mono-num text-[#D6C7B8]">
              <span>
                Embrayage{' '}
                {telemetry.clutchPercent > 55
                  ? '· débrayé'
                  : telemetry.clutchSlip > 22
                    ? '· patine'
                    : '· embrayé'}
              </span>
              <span>{telemetry.clutchPercent}%</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-black/50 overflow-hidden">
              <div
                className="h-full transition-all"
                style={{
                  width: `${telemetry.clutchPercent}%`,
                  backgroundColor:
                    telemetry.clutchPercent > 55 ? '#E05A2B' : '#F4A236'
                }}
              />
            </div>
          </div>
          <div className="flex items-center gap-0.5">
            {['R', 'N', '1', '2', '3', '4', '5'].map((g) => (
              <span
                key={g}
                className={`w-4 h-4 rounded flex items-center justify-center text-[10px] font-mono-num font-bold ${
                  telemetry.gear === g
                    ? g === 'R'
                      ? 'bg-[#DC2626] text-white'
                      : 'bg-[#F4A236] text-[#1C1613]'
                    : 'bg-white/10 text-[#D6C7B8]'
                }`}
              >
                {g}
              </span>
            ))}
          </div>
        </div>

        {/* Alertes mécaniques du moment */}
        {driveWarnings.length > 0 && (
          <div className="mt-2 space-y-1">
            {driveWarnings.map((w) => (
              <div
                key={w.text}
                className={`px-2 py-1 rounded-lg text-[10px] font-bold ${w.classes}`}
              >
                {w.text}
              </div>
            ))}
          </div>
        )}

        {/* Mécanique : moteur / embrayage / suspension / carburant */}
        <div className="mt-3 pt-2.5 border-t border-white/10 grid grid-cols-2 gap-3 text-xs">
          <div>
            <div className="flex items-center justify-between text-[11px] text-[#D6C7B8]">
              <span className="flex items-center gap-1">
                <Thermometer className="w-3.5 h-3.5 text-[#E05A2B]" />
                Moteur
              </span>
              <span className="font-mono-num font-bold text-white">
                {telemetry.engineHealth}% · {telemetry.coolantTemp}°C
              </span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-black/50 overflow-hidden">
              <div
                className="h-full transition-all"
                style={{
                  width: `${telemetry.engineHealth}%`,
                  backgroundColor:
                    telemetry.engineHealth > 60
                      ? '#34A853'
                      : telemetry.engineHealth > 25
                        ? '#F4A236'
                        : '#DC2626'
                }}
              />
            </div>
            <div className="mt-1 h-1 rounded-full bg-black/50 overflow-hidden">
              <div
                className="h-full transition-all"
                style={{
                  width: `${Math.min(100, (telemetry.coolantTemp / 120) * 100)}%`,
                  backgroundColor: telemetry.coolantTemp > 105 ? '#DC2626' : '#38BDF8'
                }}
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-[11px] text-[#D6C7B8]">
              <span className="flex items-center gap-1">
                <Gauge className="w-3.5 h-3.5 text-[#F4A236]" />
                Embrayage
              </span>
              <span className="font-mono-num font-bold text-white">{telemetry.clutchWear}%</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-black/50 overflow-hidden">
              <div
                className="h-full transition-all"
                style={{
                  width: `${telemetry.clutchWear}%`,
                  backgroundColor: telemetry.clutchWear > 60 ? '#DC2626' : '#F4A236'
                }}
              />
            </div>
            <div className="mt-1 text-[10px] font-mono-num text-[#D6C7B8]">
              starter {telemetry.chokePercent}% · glissement {telemetry.clutchSlip}%
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-[11px] text-[#D6C7B8]">
              <span className="flex items-center gap-1">
                <ShieldAlert className="w-3.5 h-3.5 text-[#E05A2B]" />
                Amortisseurs
              </span>
              <span className="font-mono-num font-bold text-white">
                {telemetry.suspensionHealth}%
              </span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-black/50 overflow-hidden">
              <div
                className="h-full transition-all"
                style={{
                  width: `${telemetry.suspensionHealth}%`,
                  backgroundColor:
                    telemetry.suspensionHealth > 50 ? '#34A853' : '#DC2626'
                }}
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-[11px] text-[#D6C7B8]">
              <span className="flex items-center gap-1">
                <Fuel className="w-3.5 h-3.5 text-[#F4A236]" />
                Gasoil
              </span>
              <span className="font-mono-num font-bold text-white">
                {telemetry.fuelPercent}%
              </span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-black/50 overflow-hidden">
              <div
                className="h-full bg-[#F4A236] transition-all"
                style={{ width: `${telemetry.fuelPercent}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* =====================================================================
          CONDUITE MANUELLE « MY SUMMER CAR » : TOUCHES, AIDES & DÉMARRAGE
         ===================================================================== */}
      <DrivingControlsCard
        telemetry={telemetry}
        assistMode={assistMode}
        onToggleAssist={toggleAssist}
        onTouchHold={setTouchHold}
        touchDriving={{
          clutch: touchControls.clutch,
          starter: touchControls.starter,
          choke: touchControls.choke
        }}
      />

      {/* =====================================================================
          MODALS: BLUEPRINT (TECH STACK, GOOGLE MAPS ATLAS & IDEAS) & GARAGE
         ===================================================================== */}
      <TaxibeRadio />

      <GarageModal
        isOpen={isGarageOpen}
        onClose={() => setIsGarageOpen(false)}
        selectedLine={selectedLine}
        onSelectLine={(line) => setSelectedLine(line)}
        selectedVehicle={selectedVehicle}
        onSelectVehicle={(v) => setSelectedVehicle(v)}
      />
    </div>
  );
}

export default App;
