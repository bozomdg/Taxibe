// =====================================================================
// Multiplayer main menu, lobby and in-game chat panel.
// Rendered as overlays on top of the existing solo experience.
// =====================================================================
import React, { useEffect, useRef, useState } from 'react';
import {
  Users,
  Wifi,
  WifiOff,
  ArrowRight,
  Copy,
  Check,
  Play,
  X,
  LogIn,
  Crown,
  MessageSquare,
  AlertTriangle
} from 'lucide-react';
import {
  TAXIBE_LINES,
  TAXIBE_VEHICLES,
  TaxibeLine,
  TaxibeVehicleSpec
} from '../data/madagascarData';
import { peerClient } from '../net/peerClient';
import { useSession } from '../net/useSession';
import { inviteLink, isValidRoomCode, MAX_PLAYERS, readRoomCode } from '../net/protocol';

type MenuPage = 'root' | 'solo' | 'create' | 'join';

export interface MultiplayerMenuProps {
  /** Opened at startup; closed only after user commits to Solo or Multi playing. */
  isOpen: boolean;
  /** User chose solo, with a line and vehicle. */
  onPlaySolo: (line: TaxibeLine, vehicle: TaxibeVehicleSpec) => void;
  /** Multi started — host or client — with the shared line and the local vehicle. */
  onPlayMulti: (line: TaxibeLine, vehicle: TaxibeVehicleSpec) => void;
  /** Conduite libre sur la carte réelle (OpenStreetMap) d'un secteur de Tana. */
  onPlayRealMap?: (vehicle: TaxibeVehicleSpec) => void;
  /** Local player's current name (persisted). */
  initialName: string;
  onNameChange: (name: string) => void;
}

const LS_KEY = 'taxibe:mp:name';

/** Page ouverte par un lien d'invitation : code de la partie, sinon vide */
const INVITE = isValidRoomCode(readRoomCode(window.location.search)) ? readRoomCode(window.location.search) : '';

/** Sur l'ordinateur qui sert la page, un lien vers localhost ne mènerait nulle part chez les autres : on donne le code */
const IS_LOCAL = /^(localhost$|127\.|\[::1\])/.test(window.location.hostname);

export function loadInitialName(): string {
  try {
    return localStorage.getItem(LS_KEY) || '';
  } catch {
    return '';
  }
}

export function persistName(name: string): void {
  try {
    localStorage.setItem(LS_KEY, name);
  } catch {
    /* ignore quota */
  }
}

export const MultiplayerMenu: React.FC<MultiplayerMenuProps> = ({
  isOpen,
  onPlaySolo,
  onPlayMulti,
  onPlayRealMap,
  initialName,
  onNameChange
}) => {
  const session = useSession();
  const [page, setPage] = useState<MenuPage>(INVITE ? 'join' : 'root');
  const [name, setName] = useState<string>(initialName || `Pilote-${Math.floor(Math.random() * 999)}`);
  const [lineId, setLineId] = useState<string>(TAXIBE_LINES[0].id);
  const [vehicleId, setVehicleId] = useState<string>(TAXIBE_VEHICLES[0].id);
  const [joinCode, setJoinCode] = useState<string>(INVITE);

  useEffect(() => { onNameChange(name); persistName(name); }, [name, onNameChange]);

  // When the host starts the game, drop into the match. Same for a client
  // whose host just sent the `start` signal.
  const prevPhase = useRef(session.phase);
  useEffect(() => {
    if (prevPhase.current !== 'playing' && session.phase === 'playing' && session.lobby) {
      const line = TAXIBE_LINES.find((l) => l.id === session.lobby!.lineId) || TAXIBE_LINES[0];
      const vehicle = TAXIBE_VEHICLES.find((v) => v.id === vehicleId) || TAXIBE_VEHICLES[0];
      onPlayMulti(line, vehicle);
    }
    prevPhase.current = session.phase;
  }, [session.phase, session.lobby, onPlayMulti, vehicleId]);

  if (!isOpen) return null;

  const safeName = name.trim();

  const handleCreate = async () => {
    if (!safeName) return;
    await peerClient.host({ name: safeName, vehicleId, lineId });
  };
  const handleJoin = async () => {
    if (!safeName || !isValidRoomCode(joinCode)) return;
    await peerClient.join({ name: safeName, vehicleId, roomCode: joinCode });
  };
  const handleLeave = () => {
    peerClient.leave();
    setPage('root');
  };
  const handleStart = () => {
    peerClient.startGame();
  };

  // While in lobby the menu switches to the lobby view (host or client).
  const inLobby = session.phase === 'lobby' && session.lobby;

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-gradient-to-l from-[#0b0806]/85 via-[#0b0806]/20 to-transparent p-4 overflow-y-auto lg:justify-end lg:pr-12">
      <div className="absolute left-12 top-10 hidden drop-shadow-[0_3px_10px_rgba(0,0,0,0.7)] lg:block">
        <div className="font-display text-7xl font-extrabold text-white">Taxibe</div>
        <div className="mt-3 h-1.5 guardakor-stripe" />
        <div className="mt-3 text-lg font-semibold text-white">Eto Madagasikara</div>
      </div>
      <div className="my-auto w-full max-w-2xl lg:max-w-xl rounded-3xl border border-white/10 bg-gradient-to-br from-[#1C1613] to-[#2A1E18] shadow-2xl">
        <Header />

        {inLobby ? (
          <LobbyView
            onLeave={handleLeave}
            onStart={handleStart}
            lineId={lineId}
            setLineId={(id) => { setLineId(id); peerClient.setLine(id); }}
            vehicleId={vehicleId}
            setVehicleId={(id) => { setVehicleId(id); peerClient.setVehicle(id); }}
          />
        ) : page === 'root' ? (
          <RootView
            onSolo={() => setPage('solo')}
            onCreate={() => setPage('create')}
            onJoin={() => setPage('join')}
            onRealMap={
              onPlayRealMap
                ? () => onPlayRealMap(TAXIBE_VEHICLES.find((v) => v.id === vehicleId) || TAXIBE_VEHICLES[0])
                : undefined
            }
            name={name}
            setName={setName}
          />
        ) : page === 'solo' ? (
          <SoloView
            lineId={lineId}
            setLineId={setLineId}
            vehicleId={vehicleId}
            setVehicleId={setVehicleId}
            onBack={() => setPage('root')}
            onPlay={() => {
              const line = TAXIBE_LINES.find((l) => l.id === lineId) || TAXIBE_LINES[0];
              const vehicle = TAXIBE_VEHICLES.find((v) => v.id === vehicleId) || TAXIBE_VEHICLES[0];
              onPlaySolo(line, vehicle);
            }}
          />
        ) : page === 'create' ? (
          <CreateView
            name={name}
            lineId={lineId}
            setLineId={setLineId}
            vehicleId={vehicleId}
            setVehicleId={setVehicleId}
            onBack={handleLeave}
            onCreate={handleCreate}
            phase={session.phase}
            error={session.error}
          />
        ) : (
          <JoinView
            name={name}
            setName={setName}
            vehicleId={vehicleId}
            setVehicleId={setVehicleId}
            joinCode={joinCode}
            setJoinCode={setJoinCode}
            onBack={handleLeave}
            onJoin={handleJoin}
            phase={session.phase}
            error={session.error}
          />
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------
// Sub-views
// ---------------------------------------------------------------------
const Header: React.FC = () => (
  <div className="flex items-center justify-between px-6 py-5 border-b border-white/10">
    <div className="flex items-center gap-3">
      <div className="w-10 h-10 rounded-2xl bg-[#F4A236]/20 border border-[#F4A236]/40 flex items-center justify-center">
        <Users className="w-5 h-5 text-[#F4A236]" />
      </div>
      <div>
        <div className="text-lg font-display font-bold text-white">Taxibe Madagascar</div>
        <div className="text-xs text-[#D6C7B8]">Solo & Multijoueur peer-to-peer</div>
      </div>
    </div>
    <div className="flex items-center gap-1.5 text-[11px] font-mono-num text-[#D6C7B8]">
      <Wifi className="w-3.5 h-3.5 text-[#34A853]" />
      <span className="compact:hidden">WebRTC · PeerJS</span>
    </div>
  </div>
);

const NameInput: React.FC<{ name: string; setName: (s: string) => void }> = ({ name, setName }) => (
  <label className="block">
    <span className="text-[11px] font-mono-num uppercase tracking-wider text-[#D6C7B8]">Pseudo</span>
    <input
      type="text"
      value={name}
      maxLength={16}
      onChange={(e) => setName(e.target.value)}
      placeholder="Ton pseudo"
      className="mt-1 w-full px-3 py-2 rounded-xl bg-black/40 border border-white/15 text-white placeholder-white/30 focus:outline-none focus:border-[#F4A236]"
    />
  </label>
);

const CopyInvite: React.FC<{ code: string }> = ({ code }) => {
  const [copied, setCopied] = useState(false);
  const text = IS_LOCAL ? code : inviteLink(window.location.href, code);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Page en http (même Wi-Fi) : le navigateur interdit la copie automatique
      window.prompt('À copier et à envoyer à tes amis :', text);
    }
  };
  return (
    <button
      onClick={copy}
      className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold text-white transition cursor-pointer"
    >
      {copied ? <Check className="w-4 h-4 text-[#34A853]" /> : <Copy className="w-4 h-4" />}
      <span>{copied ? 'Copié' : IS_LOCAL ? 'Copier le code' : 'Copier le lien'}</span>
    </button>
  );
};

const RootView: React.FC<{
  onSolo: () => void;
  onCreate: () => void;
  onJoin: () => void;
  onRealMap?: () => void;
  name: string;
  setName: (n: string) => void;
}> = ({ onSolo, onCreate, onJoin, onRealMap, name, setName }) => (
  <div className="p-6 space-y-5">
    <NameInput name={name} setName={setName} />

    <div className="grid sm:grid-cols-3 gap-3">
      <button
        onClick={onSolo}
        className="group rounded-2xl p-4 text-left bg-white/5 hover:bg-white/10 border border-white/10 hover:border-[#F4A236]/50 transition cursor-pointer"
      >
        <div className="text-2xl mb-2">🚍</div>
        <div className="text-sm font-display font-bold text-white">Jouer en solo</div>
        <div className="text-xs text-[#D6C7B8] mt-1 leading-snug">Prends des passagers, remplis la caisse, améliore ton taxibe.</div>
      </button>

      <button
        onClick={onCreate}
        disabled={!name.trim()}
        className="group rounded-2xl p-4 text-left bg-[#F4A236]/10 hover:bg-[#F4A236]/20 border border-[#F4A236]/40 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <div className="text-2xl mb-2">🏁</div>
        <div className="text-sm font-display font-bold text-white">Créer une partie</div>
        <div className="text-xs text-[#D6C7B8] mt-1 leading-snug">Tu crées la partie et tu envoies le lien à tes amis.</div>
      </button>

      <button
        onClick={onJoin}
        disabled={!name.trim()}
        className="group rounded-2xl p-4 text-left bg-[#34A853]/10 hover:bg-[#34A853]/20 border border-[#34A853]/40 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <div className="text-2xl mb-2">🤝</div>
        <div className="text-sm font-display font-bold text-white">Rejoindre une partie</div>
        <div className="text-xs text-[#D6C7B8] mt-1 leading-snug">Colle le lien reçu, ou tape le code à 6 caractères.</div>
      </button>
    </div>

    {onRealMap && (
      <button
        onClick={onRealMap}
        className="w-full rounded-2xl p-4 text-left bg-[#2E8B57]/15 hover:bg-[#2E8B57]/25 border border-[#2E8B57]/50 transition cursor-pointer flex items-center gap-4"
      >
        <div className="text-2xl">🗺️</div>
        <div>
          <div className="text-sm font-display font-bold text-white">
            Carte réelle de Tana <span className="ml-1 rounded bg-[#2E8B57] px-1.5 py-0.5 text-[10px] uppercase">bêta</span>
          </div>
          <div className="text-xs text-[#D6C7B8] mt-1 leading-snug">
            Conduite libre dans le vrai centre-ville (Analakely, Anosy, Mahamasina) : vraies rues, vrais
            bâtiments et vrai relief, d’après OpenStreetMap.
          </div>
        </div>
      </button>
    )}

    <div className="text-[11px] text-[#D6C7B8]/70 leading-relaxed">
      Jusqu’à {MAX_PLAYERS} joueurs par partie, sur le même Wi-Fi ou chacun chez soi.
    </div>
    <div className="text-[11px] text-[#D6C7B8]/70 leading-relaxed space-y-1">
      <p><b>Clavier :</b> flèches ou ZQSD, Espace klaxon, 1 bière, 2 toka gasy, 3 cigarette.</p>
      <p>
        <b>Manette</b> (appuie sur une touche pour la réveiller) : stick gauche volant, R2 gaz, L2 frein et marche arrière,
        ✕ et ○ vitesses, △ caméra, □ klaxon, ← bière, ↑ cigarette, → toka gasy.
      </p>
    </div>
  </div>
);

const LinePicker: React.FC<{ lineId: string; setLineId: (id: string) => void }> = ({ lineId, setLineId }) => (
  <div>
    <div className="text-[11px] font-mono-num uppercase tracking-wider text-[#D6C7B8] mb-1.5">Ligne</div>
    <div className="grid sm:grid-cols-2 gap-2">
      {TAXIBE_LINES.map((l) => {
        const active = l.id === lineId;
        return (
          <button
            key={l.id}
            onClick={() => setLineId(l.id)}
            className={`rounded-xl p-3 text-left border transition cursor-pointer ${active
              ? 'bg-white/10 border-[#F4A236]'
              : 'bg-white/5 border-white/10 hover:border-white/30'
              }`}
          >
            <div className="flex items-center gap-2">
              <span
                className="px-1.5 py-0.5 rounded font-display font-bold text-[10px] text-white"
                style={{ backgroundColor: l.bannerHex }}
              >
                LIGNE {l.number}
              </span>
              <span className="text-xs font-bold text-white truncate">{l.name}</span>
            </div>
          </button>
        );
      })}
    </div>
  </div>
);

const VehiclePicker: React.FC<{ vehicleId: string; setVehicleId: (id: string) => void }> = ({ vehicleId, setVehicleId }) => (
  <div>
    <div className="text-[11px] font-mono-num uppercase tracking-wider text-[#D6C7B8] mb-1.5">Taxibe</div>
    <div className="grid sm:grid-cols-3 gap-2">
      {TAXIBE_VEHICLES.map((v) => {
        const active = v.id === vehicleId;
        return (
          <button
            key={v.id}
            onClick={() => setVehicleId(v.id)}
            className={`rounded-xl p-2.5 text-left border transition cursor-pointer ${active
              ? 'bg-white/10 border-[#F4A236]'
              : 'bg-white/5 border-white/10 hover:border-white/30'
              }`}
          >
            <div className="w-full h-2 rounded-full mb-1.5" style={{ background: `linear-gradient(90deg, ${v.bodyHex} 50%, ${v.stripeHex} 50%)` }} />
            <div className="text-xs font-bold text-white truncate">{v.name}</div>
            <div className="text-[10px] text-[#D6C7B8] truncate">{v.capacity} places</div>
          </button>
        );
      })}
    </div>
  </div>
);

const SoloView: React.FC<{
  lineId: string; setLineId: (id: string) => void;
  vehicleId: string; setVehicleId: (id: string) => void;
  onBack: () => void; onPlay: () => void;
}> = ({ lineId, setLineId, vehicleId, setVehicleId, onBack, onPlay }) => (
  <div className="p-6 space-y-4">
    <LinePicker lineId={lineId} setLineId={setLineId} />
    <VehiclePicker vehicleId={vehicleId} setVehicleId={setVehicleId} />
    <Footer leftLabel="Retour" onLeft={onBack} rightLabel="Démarrer en solo" rightIcon={<ArrowRight className="w-4 h-4" />} onRight={onPlay} />
  </div>
);

const CreateView: React.FC<{
  name: string;
  lineId: string; setLineId: (id: string) => void;
  vehicleId: string; setVehicleId: (id: string) => void;
  onBack: () => void; onCreate: () => void;
  phase: string; error: string | null;
}> = ({ name, lineId, setLineId, vehicleId, setVehicleId, onBack, onCreate, phase, error }) => (
  <div className="p-6 space-y-4">
    <div className="text-sm text-[#D6C7B8]">
      En créant la partie tu deviens l’hôte : tu auras un lien à envoyer aux autres. La partie s’arrête si tu fermes la page.
    </div>
    <LinePicker lineId={lineId} setLineId={setLineId} />
    <VehiclePicker vehicleId={vehicleId} setVehicleId={setVehicleId} />
    {error && <ErrorBanner error={error} />}
    <Footer
      leftLabel="Retour"
      onLeft={onBack}
      rightLabel={phase === 'connecting' ? 'Connexion…' : `Créer la session (${name || '…'})`}
      rightIcon={<Play className="w-4 h-4" />}
      onRight={onCreate}
      rightDisabled={phase === 'connecting'}
    />
  </div>
);

const JoinView: React.FC<{
  name: string; setName: (s: string) => void;
  vehicleId: string; setVehicleId: (id: string) => void;
  joinCode: string; setJoinCode: (s: string) => void;
  onBack: () => void; onJoin: () => void;
  phase: string; error: string | null;
}> = ({ name, setName, vehicleId, setVehicleId, joinCode, setJoinCode, onBack, onJoin, phase, error }) => {
  const codeValid = isValidRoomCode(joinCode);
  return (
    <div className="p-6 space-y-4">
      <NameInput name={name} setName={setName} />
      <label className="block">
        <span className="text-[11px] font-mono-num uppercase tracking-wider text-[#D6C7B8]">Lien ou code de la partie</span>
        <input
          type="text"
          value={joinCode}
          onChange={(e) => setJoinCode(readRoomCode(e.target.value))}
          placeholder="ABCDE2"
          className="mt-1 w-full px-3 py-3 rounded-xl bg-black/40 border border-white/15 text-white placeholder-white/30 text-center text-2xl font-mono-num tracking-[0.5em] focus:outline-none focus:border-[#F4A236]"
        />
      </label>
      <VehiclePicker vehicleId={vehicleId} setVehicleId={setVehicleId} />
      {error && <ErrorBanner error={error} />}
      <Footer
        leftLabel="Retour"
        onLeft={onBack}
        rightLabel={phase === 'connecting' ? 'Connexion…' : `Rejoindre (${name || '…'})`}
        rightIcon={<LogIn className="w-4 h-4" />}
        onRight={onJoin}
        rightDisabled={!name.trim() || !codeValid || phase === 'connecting'}
      />
    </div>
  );
};

const LobbyView: React.FC<{
  onLeave: () => void;
  onStart: () => void;
  lineId: string;
  setLineId: (id: string) => void;
  vehicleId: string;
  setVehicleId: (id: string) => void;
}> = ({ onLeave, onStart, setLineId, setVehicleId }) => {
  const session = useSession();
  const lobby = session.lobby!;
  const isHost = session.role === 'host';
  const activeLineId = lobby.lineId;

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <div className="text-xs font-mono-num uppercase text-[#D6C7B8]">Code de session</div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-3xl font-mono-num font-extrabold text-[#F4A236] tracking-[0.3em]">
              {session.roomCode}
            </span>
            <CopyInvite code={session.roomCode!} />
          </div>
        </div>
        <div className="text-xs text-[#D6C7B8] leading-snug max-w-xs">
          {IS_LOCAL
            ? 'Partage ce code à tes amis pour qu’ils rejoignent la partie depuis leur navigateur.'
            : 'Envoie ce lien à tes amis : il ouvre directement cette partie, même après le départ. Ils peuvent aussi taper le code.'}
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between mb-2">
          <div className="text-[11px] font-mono-num uppercase tracking-wider text-[#D6C7B8]">
            Joueurs ({lobby.players.length}/{MAX_PLAYERS})
          </div>
        </div>
        <div className="space-y-1.5">
          {lobby.players.map((p) => (
            <div
              key={p.id}
              className="flex items-center gap-3 px-3 py-2 rounded-xl bg-white/5 border border-white/10"
            >
              <span className="w-3 h-3 rounded-full" style={{ backgroundColor: p.color }} />
              <span className="text-sm font-bold text-white truncate">{p.name}</span>
              {p.isHost && (
                <span className="ml-1 flex items-center gap-1 text-[10px] font-bold text-[#F4A236]">
                  <Crown className="w-3 h-3" /> Hôte
                </span>
              )}
              <span className="ml-auto text-[10px] font-mono-num text-[#D6C7B8]">
                {p.vehicleId.replace(/-/g, ' ')}
              </span>
            </div>
          ))}
          {lobby.players.length < 2 && (
            <div className="text-[11px] text-[#D6C7B8]/70 italic px-1 py-2">
              En attente d’autres joueurs…
            </div>
          )}
        </div>
      </div>

      {isHost ? (
        <>
          <div>
            <div className="text-[11px] font-mono-num uppercase tracking-wider text-[#D6C7B8] mb-1.5">Ligne (hôte)</div>
            <div className="grid sm:grid-cols-2 gap-2">
              {TAXIBE_LINES.map((l) => {
                const active = l.id === activeLineId;
                return (
                  <button
                    key={l.id}
                    onClick={() => setLineId(l.id)}
                    className={`rounded-xl p-3 text-left border transition cursor-pointer ${active
                      ? 'bg-white/10 border-[#F4A236]'
                      : 'bg-white/5 border-white/10 hover:border-white/30'
                      }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="px-1.5 py-0.5 rounded font-display font-bold text-[10px] text-white" style={{ backgroundColor: l.bannerHex }}>
                        LIGNE {l.number}
                      </span>
                      <span className="text-xs font-bold text-white truncate">{l.name}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
          <VehiclePicker
            vehicleId={lobby.players.find((p) => p.id === session.myId)?.vehicleId || 'sprinter-312d'}
            setVehicleId={setVehicleId}
          />
        </>
      ) : (
        <>
          <div className="rounded-xl p-3 bg-white/5 border border-white/10 text-xs text-[#D6C7B8]">
            L’hôte choisit la ligne. Tu peux changer de taxibe pendant l’attente.
          </div>
          <VehiclePicker
            vehicleId={lobby.players.find((p) => p.id === session.myId)?.vehicleId || 'sprinter-312d'}
            setVehicleId={setVehicleId}
          />
        </>
      )}

      <Footer
        leftLabel="Quitter"
        onLeft={onLeave}
        rightLabel={isHost ? 'Démarrer la course' : 'En attente de l’hôte…'}
        rightIcon={<Play className="w-4 h-4" />}
        onRight={onStart}
        rightDisabled={!isHost}
      />
    </div>
  );
};

const Footer: React.FC<{
  leftLabel: string; onLeft: () => void;
  rightLabel: string; rightIcon: React.ReactNode; onRight: () => void;
  rightDisabled?: boolean;
}> = ({ leftLabel, onLeft, rightLabel, rightIcon, onRight, rightDisabled }) => (
  <div className="flex items-center justify-between gap-3 pt-2">
    <button
      onClick={onLeft}
      className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-sm font-medium text-white cursor-pointer transition"
    >
      {leftLabel}
    </button>
    <button
      onClick={onRight}
      disabled={rightDisabled}
      className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#F4A236] hover:bg-[#f4b05a] text-sm font-bold text-[#1C1613] cursor-pointer transition disabled:opacity-40 disabled:cursor-not-allowed"
    >
      <span>{rightLabel}</span>
      {rightIcon}
    </button>
  </div>
);

const ErrorBanner: React.FC<{ error: string }> = ({ error }) => (
  <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-red-950/60 border border-red-500/40 text-red-100 text-xs">
    <AlertTriangle className="w-4 h-4 shrink-0" />
    <span>{error}</span>
  </div>
);

// =====================================================================
// In-game panel: shown while a multiplayer match is running.
// Minimal — player list, chat, and a "Quitter la session" button.
// =====================================================================
export const MultiplayerInGamePanel: React.FC<{ onReturnToMenu: () => void }> = ({ onReturnToMenu }) => {
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [chatDraft, setChatDraft] = useState('');
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session.chat.length]);

  // If the host disconnects mid-game, session.phase flips to 'error'.
  useEffect(() => {
    if (session.phase === 'error') onReturnToMenu();
  }, [session.phase, onReturnToMenu]);

  const playerCount = session.lobby?.players.length || 0;

  const sendChat = () => {
    if (!chatDraft.trim()) return;
    peerClient.sendChat(chatDraft);
    setChatDraft('');
  };

  const quit = () => {
    peerClient.leave();
    onReturnToMenu();
  };

  return (
    <>
      <button
        onClick={() => setOpen((s) => !s)}
        className="flex items-center gap-2 px-3 py-2 rounded-xl hud-glass hover:bg-white/15 text-xs font-bold text-white cursor-pointer"
        title="Panel multijoueur"
      >
        <Users className="w-4 h-4 text-[#34A853]" />
        <span>Multi · {playerCount}</span>
      </button>

      {open && (
        <div className="w-[320px] rounded-2xl hud-glass p-3.5 text-white shadow-2xl">
          <div className="flex items-center justify-between mb-2">
            <div>
              <div className="text-[10px] font-mono-num uppercase text-[#D6C7B8]">Session</div>
              <div className="text-sm font-bold text-[#F4A236] tracking-[0.2em]">{session.roomCode}</div>
            </div>
            <div className="ml-auto mr-1">
              <CopyInvite code={session.roomCode!} />
            </div>
            <button
              onClick={() => setOpen(false)}
              className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
              title="Fermer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-1 mb-2">
            {session.lobby?.players.map((p) => (
              <div key={p.id} className="flex items-center gap-2 text-xs px-2 py-1 rounded bg-white/5">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: p.color }} />
                <span className="font-bold truncate">{p.name}</span>
                {p.isHost && <Crown className="w-3 h-3 text-[#F4A236]" />}
                {session.remoteSnapshots[p.id]?.police?.[1] === 1 ? (
                  <span className="ml-auto text-[10px] font-bold text-blue-300">poursuivi par la police</span>
                ) : (
                  <span className="ml-auto text-[10px] text-[#D6C7B8] font-mono-num">{p.id === session.myId ? 'moi' : 'distant'}</span>
                )}
              </div>
            ))}
          </div>

          <div className="border-t border-white/10 pt-2">
            <div className="flex items-center gap-1 text-[10px] font-mono-num uppercase text-[#D6C7B8] mb-1">
              <MessageSquare className="w-3 h-3" />
              <span>Chat</span>
            </div>
            <div className="h-28 overflow-y-auto space-y-0.5 text-[11px] pr-1">
              {session.chat.length === 0 ? (
                <div className="italic text-[#D6C7B8]/60">Aucun message pour l’instant.</div>
              ) : (
                session.chat.map((c, i) => (
                  <div key={`${c.t}-${i}`} className="break-words">
                    <span className="font-bold text-[#F4A236]">{c.name}</span>
                    <span className="text-[#D6C7B8]">: </span>
                    <span>{c.msg}</span>
                  </div>
                ))
              )}
              <div ref={chatEndRef} />
            </div>
            <div className="mt-1.5 flex items-center gap-1">
              <input
                type="text"
                value={chatDraft}
                maxLength={160}
                placeholder="Mitenena…"
                onChange={(e) => setChatDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') sendChat(); }}
                className="flex-1 px-2 py-1.5 rounded-lg bg-black/40 border border-white/15 text-xs text-white placeholder-white/30 focus:outline-none focus:border-[#F4A236]"
              />
              <button
                onClick={sendChat}
                className="px-2.5 py-1.5 rounded-lg bg-[#F4A236] text-[#1C1613] text-xs font-bold cursor-pointer"
              >
                OK
              </button>
            </div>
          </div>

          <button
            onClick={quit}
            className="mt-3 w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-red-950/50 hover:bg-red-900/60 border border-red-500/30 text-xs font-bold text-red-100 cursor-pointer"
          >
            <WifiOff className="w-3.5 h-3.5" />
            Quitter la session
          </button>
        </div>
      )}
    </>
  );
};

// Used by App.tsx to compute whether we're actively in a multiplayer game.
export function isMultiplayerActive(phase: string): boolean {
  return phase === 'playing' || phase === 'lobby';
}
