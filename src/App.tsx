import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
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
  ChevronRight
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
  TelemetryState,
  RemotePlayer
} from './components/TaxibeCanvas3D';
import { GarageModal } from './components/GarageModal';
import { Save, addInterest, earn, loadSave, storeSave, tune } from './engine/wallet';
import { shortName } from './engine/terminusStation';
import { soundEngine } from './utils/soundEffects';
import { getRouteFrame } from './engine/tanaGeo';
import { TaxibeRadio } from './components/TaxibeRadio';
import { GpsTracker } from './components/GpsTracker';
import {
  MultiplayerMenu,
  MultiplayerInGamePanel,
  loadInitialName
} from './components/MultiplayerMenu';
import { GraphicsSettings } from './components/GraphicsSettings';
import { RealMapView } from './components/RealMapView';
import { peerClient } from './net/peerClient';
import { useSession } from './net/useSession';
import type { LocalSnapshot } from './net/protocol';

export function App() {
  const [selectedLine, setSelectedLine] = useState<TaxibeLine>(TAXIBE_LINES[0]);
  const [selectedVehicle, setSelectedVehicle] = useState<TaxibeVehicleSpec>(
    TAXIBE_VEHICLES[0]
  );
  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [timeOfDay, setTimeOfDay] = useState<'golden' | 'midday'>('midday');
  const [isMuted, setIsMuted] = useState<boolean>(false);

  // Main menu / multiplayer state. The menu owns the pre-game flow.
  const [isMenuOpen, setIsMenuOpen] = useState<boolean>(true);
  const [playerName, setPlayerName] = useState<string>(loadInitialName() || '');
  const session = useSession();
  const isMultiplayer = session.phase === 'playing' || session.phase === 'lobby';

  // Modal garage
  const [isGarageOpen, setIsGarageOpen] = useState<boolean>(false);
  const [repairs, setRepairs] = useState(0);
  const [race, setRace] = useState({ slot: 0, me: '' });

  // Caisse, dette, pièces et peinture : gardées d'une partie à l'autre
  const [save, setSave] = useState<Save>(loadSave);
  useEffect(() => storeSave(save), [save]);
  const tunedVehicle = useMemo(
    () => tune(selectedVehicle, save),
    [selectedVehicle, save.levels, save.paint]
  );

  // Mode « Carte réelle » (conduite libre sur un secteur OpenStreetMap)
  const [isRealMapOpen, setIsRealMapOpen] = useState<boolean>(false);

  // Clé de remontage du canvas 3D : incrémentée à chaque changement de profil
  // graphique pour forcer la reconstruction du renderer avec les nouveaux
  // paramètres (DPR, shadow map, antialias, env map).
  const [canvasKey, setCanvasKey] = useState<number>(0);

  // Horn trigger counter
  const [hornTrigger, setHornTrigger] = useState<number>(0);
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
    right: false
  });

  // Live 3D Telemetry state
  const [telemetry, setTelemetry] = useState<TelemetryState>({
    speedKmh: 0,
    distanceMeters: 40,
    lapCount: 1,
    passengersOnBoard: 6,
    maxCapacity: TAXIBE_VEHICLES[0].capacity,
    suspensionHealth: 100,
    fuelPercent: 60,
    inStopZone: false,
    activeStopName: null,
    boardingProgress: 0,
    nextStopName: TAXIBE_LINES[0].stops[0].name,
    nextStopDistance: 210,
    receveurMessage:
      "Vonona ny zotra 119! Tsindrio ny ↑ / Z / W mba hiainga mankany Ampefiloha sy ny Farihin'Anosy!",
    receveurMood: 'call',
    currentGps: TAXIBE_LINES[0].stops[0].gpsCoords,
    gear: 'N',
    rpm: 780,
    roadGradePercent: 0,
    surfaceType: 'asphalt',
    isDrifting: false,
    routeLengthMeters: 2400,
    thirst: 38,
    stress: 32,
    intoxication: 0,
    cigaretteCount: 5,
    cockpitMessage: 'Bokotra 1 / 2 / 3: misotro na mifoka, na dia mandeha aza ny fiara.',
    worldEventMessage: '',
    worldEventType: null
  });

  const handleTelemetryUpdate = useCallback((newState: TelemetryState) => {
    setTelemetry(newState);
  }, []);

  // =========================================================
  // Multiplayer plumbing
  // =========================================================
  // 1) Push local physics state to the peer client at network rate.
  const handleLocalSnapshot = useCallback((snap: LocalSnapshot) => {
    peerClient.pushLocalSnapshot(snap);
  }, []);

  // 2) Build the RemotePlayer array fed into the canvas. Only includes
  //    peers that have at least one snapshot, otherwise the ghost would
  //    spawn at (0,0,0).
  const remotePlayers: RemotePlayer[] = useMemo(() => {
    if (!session.lobby) return [];
    const out: RemotePlayer[] = [];
    for (const p of session.lobby.players) {
      if (p.id === session.myId) continue;
      const snap = session.remoteSnapshots[p.id];
      if (!snap) continue;
      out.push({ id: p.id, name: p.name, color: p.color, snapshot: snap });
    }
    return out;
  }, [session.lobby, session.myId, session.remoteSnapshots]);

  // 3) Remote horn broadcast → the canvas plays it, weaker from afar, and pulses the name label.
  const [remoteHornPulse, setRemoteHornPulse] = useState<{ id: string; at: number } | null>(null);
  useEffect(() => {
    return peerClient.onRemoteHorn((fromId) => setRemoteHornPulse({ id: fromId, at: Date.now() }));
  }, []);

  // 4) When the host sends the start signal, the menu will have switched
  //    us to the lobby's line. Also pick up the new lineId from updates.
  useEffect(() => {
    if (!session.lobby) return;
    const line = TAXIBE_LINES.find((l) => l.id === session.lobby!.lineId);
    if (line && line.id !== selectedLine.id) setSelectedLine(line);
  }, [session.lobby, selectedLine.id]);

  // 5) If the user leaves the session, reopen the menu.
  const prevMultiplayerRef = useRef(isMultiplayer);
  useEffect(() => {
    if (prevMultiplayerRef.current && !isMultiplayer) {
      setIsMenuOpen(true);
    }
    prevMultiplayerRef.current = isMultiplayer;
  }, [isMultiplayer]);

  /** Commande tenue au doigt ou à la souris */
  const hold = (key: keyof typeof touchControls) => {
    const set = (on: boolean) => () => setTouchControls((c) => ({ ...c, [key]: on }));
    return { onPointerDown: set(true), onPointerUp: set(false), onPointerLeave: set(false), onPointerCancel: set(false) };
  };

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

  // The simulation is paused whenever a modal or the main menu is on top, except in a race: the others go on.
  const isAnyModalOpen = isGarageOpen || isMenuOpen;

  // Local horn press — play the sound, and broadcast to peers if in multi.
  const handleLocalHorn = () => {
    setHornTrigger((h) => h + 1);
    if (isMultiplayer) peerClient.sendHorn();
  };

  // Progress along the real projected loop (0 - 100%)
  const routeProgressPercent = Math.min(
    100,
    Math.max(0, (telemetry.distanceMeters / telemetry.routeLengthMeters) * 100)
  );
  const selectedRouteFrame = getRouteFrame(selectedLine.id);
  // Quartier annoncé à l'approche de son arrêt (plus une fois à quai)
  const nearStop =
    telemetry.nextStopDistance < 220 && telemetry.nextStopDistance > 30
      ? selectedLine.stops.find((s) => s.name === telemetry.nextStopName)
      : undefined;

  if (isRealMapOpen) {
    return (
      <RealMapView
        vehicle={tunedVehicle}
        line={selectedLine}
        timeOfDay={timeOfDay}
        onExit={() => {
          setIsRealMapOpen(false);
          setIsMenuOpen(true);
        }}
      />
    );
  }

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#1C1613] select-none">
      {/* 100vw x 100vh 3D WebGL Madagascar Viewport */}
      <TaxibeCanvas3D
        key={canvasKey}
        line={selectedLine}
        vehicle={tunedVehicle}
        cameraMode={cameraMode}
        timeOfDay={timeOfDay}
        isPaused={isAnyModalOpen && session.phase !== 'playing'}
        showroom={isAnyModalOpen}
        repairs={repairs}
        race={race}
        clock={peerClient.now}
        onEarn={(ariary) => setSave((s) => earn(s, ariary))}
        onTerminus={() => setSave(addInterest)}
        onHorn={handleLocalHorn}
        onCycleCamera={cycleCamera}
        touchControls={touchControls}
        hornTrigger={hornTrigger}
        cockpitAction={cockpitAction}
        onRequestCockpitMode={() => setCameraMode('cockpit')}
        onTelemetryUpdate={handleTelemetryUpdate}
        remotePlayers={isMultiplayer ? remotePlayers : undefined}
        remoteHornPulse={isMultiplayer ? remoteHornPulse : null}
        onLocalSnapshot={isMultiplayer ? handleLocalSnapshot : undefined}
      />

      {/* Menu ou garage ouvert : tableau de bord masqué mais toujours monté (l'autoradio continue) */}
      <div className={isAnyModalOpen ? 'hidden' : 'contents'}>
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
        <div className="fixed top-4 left-4 z-20 flex flex-col items-start gap-2">
          <div className="w-[375px] compact:w-[270px] rounded-2xl hud-glass p-3.5 compact:p-2.5 text-[#FAF6F0]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="px-2.5 py-1 rounded-lg font-display font-extrabold text-xs sm:text-sm text-white shrink-0 shadow"
                  style={{ backgroundColor: selectedLine.bannerHex }}
                >
                  LIGNE {selectedLine.number}
                </span>
                <div className="min-w-0 compact:hidden">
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
            <div className="mt-3 pt-2.5 compact:mt-2 compact:pt-1.5 border-t border-white/10">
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
          <GpsTracker fallbackCoordinates={selectedLine.stops[0]?.gpsCoords ?? '-18.9146,47.5300'} />
        </div>

        {/* =====================================================================
            PERIPHERAL HUD — ZONE 2: TOP-RIGHT (Ariary Fare, Passengers & Tech Stack Blueprint CTA)
           ===================================================================== */}
        <div className="fixed top-4 right-4 z-20 flex flex-col items-end gap-2.5 compact:portrait:top-[158px]">
          {/* Main Telemetry Pill + Blueprint Button */}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {cameraMode === 'cockpit' ? (
              <div className="w-[440px] compact:w-auto rounded-2xl hud-glass p-3 compact:p-1.5 text-[#FAF6F0] pointer-events-auto">
                <div className="text-[10px] uppercase tracking-wider text-[#F4A236] font-bold compact:hidden">Consommables • Vue chauffeur</div>
                <div className="text-xs text-[#D6C7B8] mt-1 compact:hidden">Soif {telemetry.thirst}% · Stress {telemetry.stress}% · Ivresse {telemetry.intoxication}% · Cigarettes {telemetry.cigaretteCount}</div>
                <div className="flex gap-1.5 mt-2 compact:mt-0">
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
                <div className="text-[11px] text-amber-200/90 mt-1.5 leading-snug compact:hidden">
                  {telemetry.cockpitMessage}
                </div>
              </div>
            ) : (
              <div className="flex compact:hidden items-center gap-1.5 px-3 py-1.5 rounded-xl hud-glass text-[11px] text-[#D6C7B8]">
                <span className="text-[#F4A236] font-bold">1/2/3</span>
                <span>Bière · Toka · Cigarette (Vue Chauffeur)</span>
              </div>
            )}
            {/* Recette Ariary & Passagers Card */}
            <div className="flex items-center gap-4 px-4 py-2.5 compact:px-3 compact:py-1.5 rounded-2xl hud-glass">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-[#F4A236]/20 border border-[#F4A236]/40 flex compact:hidden items-center justify-center">
                  <Coins className="w-4 h-4 text-[#F4A236]" />
                </div>
                <div>
                  <div className="text-[10px] font-mono-num uppercase text-[#D6C7B8]">
                    Caisse
                  </div>
                  <div key={save.ariary} className="cash-pop text-sm sm:text-base font-mono-num font-bold text-[#F4A236]">
                    {save.ariary.toLocaleString('fr-FR')} Ar
                  </div>
                  {save.debt > 0 && (
                    <div
                      key={`d${save.debt}`}
                      className="cash-pop text-[11px] font-mono-num font-bold text-[#FCA5A5]"
                      title="La moitié de chaque recette la rembourse ; elle grossit à chaque terminus"
                    >
                      Dette {save.debt.toLocaleString('fr-FR')} Ar
                    </div>
                  )}
                </div>
              </div>

              <div className="h-7 w-px bg-white/15" />

              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-[#34A853]/20 border border-[#34A853]/40 flex compact:hidden items-center justify-center">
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
              <span className="compact:hidden">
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
                  <span className="compact:hidden">Soleil Couchant Tana</span>
                </>
              ) : (
                <>
                  <Sun className="w-3.5 h-3.5 text-[#F4A236]" />
                  <span className="compact:hidden">Zénith Tropical</span>
                </>
              )}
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

            <GraphicsSettings onTierChange={() => setCanvasKey((k) => k + 1)} />
          </div>
          {isMultiplayer && !isMenuOpen && (
            <MultiplayerInGamePanel onReturnToMenu={() => setIsMenuOpen(true)} />
          )}
        </div>

        {nearStop && (
          <div key={nearStop.id} className="place-banner pointer-events-none fixed inset-x-0 top-44 compact:landscape:top-28 compact:portrait:top-64 z-10 text-center">
            <div className="text-sm font-bold text-[#FFE08A]">Efa akaiky</div>
            <div className="font-display text-2xl font-extrabold text-white sm:text-3xl">{shortName(nearStop.name)}</div>
            <div className="mx-auto my-1.5 h-1 w-40 guardakor-stripe" />
            <div className="text-sm text-white">{nearStop.landmark}</div>
          </div>
        )}

        {/* =====================================================================
            CENTER DYNAMIC POPUP WHEN STOPPED AT AN ARRÊT TAXIBE
           ===================================================================== */}
        {telemetry.inStopZone && (
          <div className="fixed top-28 compact:portrait:top-64 left-1/2 -translate-x-1/2 z-20 w-[min(440px,calc(100vw-32px))] px-5 py-3 rounded-2xl hud-glass-warm border border-[#34A853] text-center shadow-2xl animate-bounce">
            <div className="text-xs font-mono-num uppercase tracking-wider text-[#34A853] font-bold">
              Fiantsonan'ny taxibe — {telemetry.activeStopName}
            </div>
            <div className="text-sm font-display font-bold text-white mt-0.5">
              {telemetry.speedKmh < 10
                ? `Misokatra ny varavarana: midina sy miakatra ny mpandeha (${telemetry.boardingProgress}%)`
                : 'Miadana ho latsaky ny 10 km/h (↓ na S) mba hampiakarana ny mpandeha!'}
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
            className={`fixed top-[200px] compact:landscape:top-28 compact:portrait:top-64 left-1/2 -translate-x-1/2 z-30 w-max max-w-[min(620px,calc(100vw-32px))] rounded-2xl border px-5 py-3 text-center shadow-2xl backdrop-blur-md ${telemetry.worldEventType === 'accident'
              ? 'border-red-400 bg-red-950/90 text-red-50'
              : telemetry.worldEventType === 'police'
                ? 'border-blue-400 bg-blue-950/90 text-blue-50'
                : 'border-amber-300 bg-amber-950/90 text-amber-50'
              }`}
          >
            <div className="text-[10px] font-bold uppercase tracking-[0.2em] opacity-80">
              {telemetry.worldEventType === 'accident' ? 'Loza' : telemetry.worldEventType === 'police' ? 'Polisy' : telemetry.worldEventType === 'fuel' ? 'Gasoil' : 'Lalan-kiampita'}
            </div>
            <div className="mt-1 text-sm font-bold">{telemetry.worldEventMessage}</div>
          </div>
        )}

        {/* =====================================================================
            PERIPHERAL HUD — ZONE 3: BOTTOM-LEFT (Receveur Callout & Driving Controls)
           ===================================================================== */}
        <div className="fixed bottom-4 left-4 z-20 flex compact:contents flex-col gap-2.5 max-w-[390px]">
          <div className="flex compact:contents items-center gap-2">
            <div className="flex compact:contents items-center gap-1 p-1.5 rounded-2xl hud-glass">
              <button
                {...hold('left')}
                className="pad left-4 bg-white/10 compact:bg-[#1C1613]/60 active:bg-[#E05A2B]"
                title="Tourner à gauche (← / Q / A)"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                {...hold('throttle')}
                className="pad right-4 px-3 bg-[#2E8B57] active:bg-[#34A853]"
                title="Accélérer (↑ / Z / W)"
              >
                <ChevronUp className="w-4 h-4" />
                <span>Gaz</span>
              </button>
              <button
                {...hold('brake')}
                className="pad right-24 px-2.5 bg-[#DC2626]/80 active:bg-[#DC2626]"
                title="Freiner ; rappuyer à l'arrêt pour reculer (↓ / S)"
              >
                <ChevronDown className="w-4 h-4" />
                <span>Frein</span>
              </button>
              <button
                {...hold('right')}
                className="pad left-24 bg-white/10 compact:bg-[#1C1613]/60 active:bg-[#E05A2B]"
                title="Tourner à droite (→ / D)"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>

            <button
              onClick={handleLocalHorn}
              className="flex items-center gap-1.5 px-3 py-2.5 rounded-2xl hud-glass hover:bg-[#F4A236]/20 border border-[#F4A236]/40 text-xs font-bold text-[#F4A236] transition cursor-pointer compact:fixed compact:bottom-24 compact:left-4 compact:z-20"
              title="Klaxonner (Espace ou H)"
            >
              <BellElectric className="w-4 h-4" />
              <span className="compact:hidden">Klaxon</span>
            </button>

            <button
              onClick={() => soundEngine.playKapokaRoa()}
              className="flex items-center gap-1.5 px-3 py-2.5 rounded-2xl hud-glass hover:bg-[#E05A2B]/25 border border-[#E05A2B]/40 text-xs font-bold whitespace-nowrap text-[#FAF6F0] transition cursor-pointer compact:fixed compact:bottom-24 compact:left-18 compact:z-20"
              title="Taper 2 fois sur la carrosserie (Kapoka roa : Pak-Pak!)"
            >
              <HandMetal className="w-4 h-4 text-[#E05A2B]" />
              <span className="compact:hidden">Pak-Pak!</span>
            </button>
          </div>

          {/* Receveur ("Mpanampy") Live Speech Card */}
          <div className="p-3.5 rounded-2xl hud-glass border-l-4 border-l-[#E05A2B] compact:fixed compact:z-20 compact:p-2 compact:landscape:inset-x-48 compact:landscape:bottom-4 compact:portrait:inset-x-4 compact:portrait:bottom-40">
            <div className="flex items-center justify-between text-[11px] font-mono-num uppercase tracking-wider text-[#F4A236] compact:hidden">
              <span>Receveur (Mpanampy)</span>
              <span>Clavier : Flèches / ZQSD</span>
            </div>
            <p className="text-sm compact:text-xs font-medium text-[#FAF6F0] mt-1 compact:mt-0 leading-snug">
              « {telemetry.receveurMessage} »
            </p>
          </div>
        </div>

        {/* =====================================================================
            PERIPHERAL HUD — ZONE 4: BOTTOM-RIGHT (Speedometer, Gear/RPM, Fuel & Lavaka Suspension)
           ===================================================================== */}
        <div className="fixed bottom-4 right-4 z-20 flex w-[295px] flex-col gap-2 compact:bottom-24 compact:w-auto">
          <div className="compact:hidden">
            <TaxibeRadio />
          </div>
          <div className="p-4 compact:px-3 compact:py-1.5 rounded-2xl hud-glass text-[#FAF6F0]">
            <div className="flex items-baseline justify-between">
              <div>
                <span className="text-[10px] font-mono-num uppercase tracking-wider text-[#D6C7B8] block compact:hidden">
                  Vitesse Taxibe
                </span>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-4xl compact:text-2xl font-mono-num font-extrabold text-white">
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
                    title="Boîte 5 vitesses + Marche Arrière"
                  >
                    {telemetry.gear}
                  </span>
                  <span
                    className={`hidden compact:inline font-mono-num text-xs font-bold ${telemetry.fuelPercent > 20 ? 'text-[#D6C7B8]' : 'text-[#FCA5A5]'}`}
                  >
                    <Fuel className="inline w-3.5 h-3.5" /> {telemetry.fuelPercent}%
                  </span>
                </div>
              </div>

              <div className="text-right compact:hidden">
                <span className="text-[10px] font-mono-num uppercase text-[#D6C7B8] block">
                  Tour {telemetry.lapCount} • Pente {telemetry.roadGradePercent > 0 ? `+${telemetry.roadGradePercent}` : telemetry.roadGradePercent}%
                </span>
                <span className="text-sm font-mono-num font-bold text-[#FAF6F0]">
                  {telemetry.distanceMeters} / {telemetry.routeLengthMeters} m
                </span>
              </div>
            </div>

            {/* RPM & Surface Indicator */}
            <div className="mt-2 flex compact:hidden items-center justify-between text-[10px] font-mono-num text-[#D6C7B8]">
              <span>{telemetry.rpm} RPM</span>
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

            {/* Speed / RPM Bar */}
            <div className="mt-1.5 h-2 rounded-full bg-black/50 overflow-hidden compact:hidden">
              <div
                className="h-full transition-all duration-100 rounded-full"
                style={{
                  width: `${Math.min(100, (telemetry.rpm / 4200) * 100)}%`,
                  backgroundColor:
                    telemetry.rpm > 3400 ? '#E05A2B' : '#34A853'
                }}
              />
            </div>

            {/* Suspension (Lavaka damage) & Fuel */}
            <div className="mt-3 pt-2.5 border-t border-white/10 grid compact:hidden grid-cols-2 gap-3 text-xs">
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
                    className="h-full transition-all"
                    style={{
                      width: `${telemetry.fuelPercent}%`,
                      backgroundColor: telemetry.fuelPercent > 20 ? '#F4A236' : '#DC2626'
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <GarageModal
        isOpen={isGarageOpen}
        onClose={() => setIsGarageOpen(false)}
        selectedLine={selectedLine}
        onSelectLine={isMultiplayer ? undefined : setSelectedLine}
        selectedVehicle={selectedVehicle}
        onSelectVehicle={(v) => setSelectedVehicle(v)}
        save={save}
        onSave={setSave}
        suspensionHealth={telemetry.suspensionHealth}
        onRepair={() => {
          setRepairs((r) => r + 1);
          setTelemetry((t) => ({ ...t, suspensionHealth: 100 }));
        }}
      />

      {/* MAIN MENU / MULTIPLAYER LOBBY (overlay) */}
      <MultiplayerMenu
        isOpen={isMenuOpen}
        onPlaySolo={(line, vehicle) => {
          setSelectedLine(line);
          setSelectedVehicle(vehicle);
          // If somehow we had a session open, close it before starting solo.
          if (session.role) peerClient.leave();
          if (race.me) setRace({ slot: 0, me: '' });
          setIsMenuOpen(false);
        }}
        onPlayMulti={(line, vehicle) => {
          setSelectedLine(line);
          setSelectedVehicle(vehicle);
          setRace({
            slot: Math.max(0, session.lobby?.players.findIndex((p) => p.id === session.myId) ?? 0),
            me: session.myId ?? ''
          });
          setIsMenuOpen(false);
        }}
        onPlayRealMap={(vehicle) => {
          setSelectedVehicle(vehicle);
          if (session.role) peerClient.leave();
          setIsMenuOpen(false);
          setIsRealMapOpen(true);
        }}
        initialName={playerName}
        onNameChange={setPlayerName}
      />
    </div>
  );
}

export default App;
