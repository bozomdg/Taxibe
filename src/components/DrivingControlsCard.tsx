import React, { useState } from 'react';
import { Keyboard, Sparkles, Gauge, X } from 'lucide-react';
import { TelemetryState } from './TaxibeCanvas3D';

interface DrivingControlsCardProps {
  telemetry: TelemetryState;
  assistMode: boolean;
  onToggleAssist: () => void;
  /** Commandes tactiles : embrayage, démarreur, starter, vitesses */
  onTouchHold: (
    key: 'clutch' | 'starter' | 'choke' | 'shiftUp' | 'shiftDown',
    value: boolean
  ) => void;
  touchDriving: {
    clutch: boolean;
    starter: boolean;
    choke: boolean;
  };
}

const KEYS: { key: string; label: string }[] = [
  { key: 'Z / W / ↑', label: 'Accélérateur (progressif, comme une pédale)' },
  { key: 'S / ↓', label: 'Frein' },
  { key: 'Q / A · D', label: 'Volant — pas de direction assistée' },
  { key: 'X', label: 'Embrayage : à maintenir pour changer de rapport' },
  { key: 'E', label: 'Monter un rapport (1 → 5)' },
  { key: 'R', label: 'Descendre un rapport, puis la marche arrière' },
  { key: 'I', label: 'Démarreur / contact — maintenir pour lancer, maintenir à l’arrêt pour couper' },
  { key: 'C', label: 'Starter (choke) : indispensable à froid, à repousser à chaud' },
  { key: 'Espace', label: 'Frein à main (B ou Maj fonctionnent aussi)' },
  {
    key: 'Souris',
    label:
      'Vue chauffeur : clique la clé (démarreur), la tirette de starter, le levier de vitesses (clic droit = rétrograder) ou le frein à main'
  },
  { key: 'H', label: 'Klaxon' },
  { key: 'L', label: 'Phares (Éteints → Croisement → Pleins phares)' },
  { key: 'K', label: 'Essuie-glaces (Arrêt → Lent → Rapide)' },
  { key: 'P', label: 'Basculer conduite manuelle / conduite assistée' },
  { key: '1 / 2 / 3', label: 'Bière · Toka gasy · Cigarette (vue chauffeur)' }
];

/** Rappel du démarrage à froid, comme la toute première fois dans My Summer Car. */
function StartProcedure({ telemetry }: { telemetry: TelemetryState }) {
  if (telemetry.engineState === 'running') return null;
  const stalled = telemetry.engineState === 'stalled';
  const flooded = telemetry.engineState === 'off' && telemetry.coolantTemp > 55;
  return (
    <div className="mt-3 rounded-xl border border-[#F4A236]/40 bg-[#F4A236]/10 p-3 text-[12px] leading-snug text-[#FDE9C9]">
      <div className="font-bold text-[#F4A236]">
        {stalled
          ? 'Moteur calé — procédure de redémarrage'
          : flooded
            ? 'Redémarrage moteur chaud (pas besoin de starter)'
            : 'Démarrage à froid — moteur coupé (28 °C, il faut le starter)'}
      </div>
      <ol className="mt-1.5 list-decimal list-inside space-y-1">
        <li>
          Maintiens <b>X</b> (embrayage) et <b>C</b> (starter) — obligatoire à froid.
        </li>
        <li>
          Maintiens <b>I</b> : le démarreur entraîne le moteur, compte 1 à 2 secondes.
        </li>
        <li>
          Relâche <b>C</b> dès que le moteur tourne : starter laissé à chaud = moteur noyé.
        </li>
        <li>
          Passe la 1<sup>re</sup> (<b>E</b>), accélère un peu et relâche doucement <b>X</b>.
          Trop vite relâché au ralenti = calage immédiat.
        </li>
      </ol>
      <div className="mt-1.5 text-[11px] text-[#FDE9C9]/80">
        Astuce : pour les côtes, rétrograde (<b>R</b>) et laisse le frein moteur faire le travail.
      </div>
    </div>
  );
}

export const DrivingControlsCard: React.FC<DrivingControlsCardProps> = ({
  telemetry,
  assistMode,
  onToggleAssist,
  onTouchHold,
  touchDriving
}) => {
  const [open, setOpen] = useState(false);

  const holdProps = (key: 'clutch' | 'starter' | 'choke') => ({
    onMouseDown: () => onTouchHold(key, true),
    onMouseUp: () => onTouchHold(key, false),
    onMouseLeave: () => onTouchHold(key, false),
    onTouchStart: () => onTouchHold(key, true),
    onTouchEnd: () => onTouchHold(key, false)
  });

  return (
    <>
      {/* Bandeau compact : toujours visible, au-dessus du HUD */}
      <div className="fixed top-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 px-2 py-1.5 rounded-2xl hud-glass">
        <button
          onClick={() => setOpen(true)}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-[11px] font-bold text-[#FAF6F0] transition cursor-pointer"
          title="Touches de conduite et procédure de démarrage"
        >
          <Keyboard className="w-3.5 h-3.5 text-[#F4A236]" />
          <span className="hidden sm:inline">Touches & démarrage</span>
        </button>

        <button
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleAssist();
          }}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
            assistMode
              ? 'bg-[#34A853]/25 border-[#34A853]/60 text-[#86EFAC]'
              : 'bg-[#E05A2B]/20 border-[#E05A2B]/60 text-[#FDBA74]'
          }`}
          title="Basculer entre conduite manuelle (My Summer Car) et conduite assistée (touche P)"
        >
          {assistMode ? <Sparkles className="w-3.5 h-3.5" /> : <Gauge className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">{assistMode ? 'Aides : AUTO' : 'Aides : MANUELLE'}</span>
          <span className="sm:hidden">{assistMode ? 'AUTO' : 'MANU'}</span>
        </button>

        {/* Poste de conduite tactile (mobile) */}
        <div className="flex items-center gap-1 pl-1 border-l border-white/15">
          <button
            {...holdProps('clutch')}
            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition cursor-pointer ${
              touchDriving.clutch || telemetry.clutchPercent > 55
                ? 'bg-[#E05A2B] text-white'
                : 'bg-white/10 text-[#FAF6F0]'
            }`}
            title="Embrayage (X)"
          >
            X
          </button>
          <button
            {...holdProps('choke')}
            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition cursor-pointer ${
              touchDriving.choke || telemetry.chokePercent > 40
                ? 'bg-[#F4A236] text-[#1C1613]'
                : 'bg-white/10 text-[#FAF6F0]'
            }`}
            title="Starter / choke (C)"
          >
            C
          </button>
          <button
            {...holdProps('starter')}
            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition cursor-pointer ${
              touchDriving.starter || telemetry.engineState === 'cranking'
                ? 'bg-[#34A853] text-white'
                : 'bg-white/10 text-[#FAF6F0]'
            }`}
            title="Démarreur / contact (I)"
          >
            I
          </button>
          <button
            onMouseDown={() => onTouchHold('shiftUp', true)}
            onMouseUp={() => onTouchHold('shiftUp', false)}
            onMouseLeave={() => onTouchHold('shiftUp', false)}
            onTouchStart={() => onTouchHold('shiftUp', true)}
            onTouchEnd={() => onTouchHold('shiftUp', false)}
            className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-bold transition cursor-pointer"
            title="Monter un rapport (E)"
          >
            E
          </button>
          <button
            onMouseDown={() => onTouchHold('shiftDown', true)}
            onMouseUp={() => onTouchHold('shiftDown', false)}
            onMouseLeave={() => onTouchHold('shiftDown', false)}
            onTouchStart={() => onTouchHold('shiftDown', true)}
            onTouchEnd={() => onTouchHold('shiftDown', false)}
            className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-bold transition cursor-pointer"
            title="Descendre un rapport / marche arrière (R)"
          >
            R
          </button>
        </div>
      </div>

      {/* Panneau détaillé (overlay) */}
      {open && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-[min(760px,calc(100vw-24px))] max-h-[86vh] overflow-y-auto rounded-2xl hud-glass p-4 text-[#FAF6F0]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-display font-extrabold text-white">
                  Conduite manuelle « My Summer Car »
                </h3>
                <p className="text-[11px] text-[#D6C7B8] mt-0.5">
                  Démarreur et starter manuels, embrayage à point de patinage, boîte qui craque si
                  l’on ne débraye pas, calage, frein moteur, limiteur, usures et température d’eau.
                </p>
              </div>
              <button
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 transition cursor-pointer shrink-0"
                title="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-1.5 text-[12px]">
              {KEYS.map((k) => (
                <div key={k.key} className="flex items-start gap-2">
                  <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-black/40 border border-white/15 font-mono-num text-[10px] text-[#F4A236] min-w-[80px] text-center">
                    {k.key}
                  </span>
                  <span className="text-[#D6C7B8] leading-snug">{k.label}</span>
                </div>
              ))}
            </div>

            <StartProcedure telemetry={telemetry} />

            <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className="rounded-xl bg-black/30 border border-white/10 p-2">
                <div className="text-[#D6C7B8]">État moteur</div>
                <div className="font-mono-num font-bold text-white">
                  {telemetry.engineState === 'running'
                    ? 'EN MARCHE'
                    : telemetry.engineState === 'cranking'
                      ? 'DÉMARREUR'
                      : telemetry.engineState === 'stalled'
                        ? 'CALÉ'
                        : 'COUPÉ'}
                </div>
              </div>
              <div className="rounded-xl bg-black/30 border border-white/10 p-2">
                <div className="text-[#D6C7B8]">Température d’eau</div>
                <div className="font-mono-num font-bold text-white">{telemetry.coolantTemp} °C</div>
              </div>
              <div className="rounded-xl bg-black/30 border border-white/10 p-2">
                <div className="text-[#D6C7B8]">Moteur</div>
                <div className="font-mono-num font-bold text-white">{telemetry.engineHealth} %</div>
              </div>
              <div className="rounded-xl bg-black/30 border border-white/10 p-2">
                <div className="text-[#D6C7B8]">Embrayage</div>
                <div className="font-mono-num font-bold text-white">
                  usure {telemetry.clutchWear} %
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
