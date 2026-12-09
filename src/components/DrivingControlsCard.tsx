import React from 'react';
import { X } from 'lucide-react';
import { TelemetryState } from './TaxibeCanvas3D';

interface DrivingControlsCardProps {
  telemetry: TelemetryState;
  open: boolean;
  onClose: () => void;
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
  { key: 'Entrée', label: 'Sortir du taxi-be (à l’arrêt) ou y remonter près de la portière ; à pied : Z/Q/S/D marcher, Maj courir, clic puis souris pour regarder' },
  { key: 'U', label: 'Maintenir à pied : faire pipi (la vessie monte quand on boit ; à 100 %, on se fait dessus)' },
  { key: 'G', label: 'Maintenir : doigt d’honneur, le stress baisse un peu' },
  { key: 'F', label: 'À pied : acheter dans une épicerie (à chaque arrêt et dans les quartiers), des pièces au garage (à côté des stations), ou maintenir pour faire le plein à une station GASOIL' },
  { key: 'E (à pied)', label: 'Devant le capot : ouvrir la vue moteur (contact coupé). Clic sur une pièce (ou Tab), puis maintenir Espace ou le clic : dévisser, ou visser celle de ta poche. Glisser : tourner, molette : zoom, E ou Échap : refermer' },
  { key: '4 / 5 / 6', label: 'Manger un mofo, boire de l’eau, verser un bidon de gasoil (à pied, près du taxi-be)' },
  { key: 'V', label: 'Changer de caméra (3e personne → chauffeur → drone) ; en 3e personne, glisser la souris tourne la caméra' },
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

export const DrivingControlsCard: React.FC<DrivingControlsCardProps> = ({ telemetry, open, onClose }) => {
  return (
    <>
      {/* Panneau détaillé (overlay) */}
      {open && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4"
          onClick={onClose}
        >
          <div
            className="w-[min(760px,calc(100vw-24px))] max-h-[86vh] overflow-y-auto hud p-4 text-[#FAF6F0]"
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
                onClick={onClose}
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
                    ? 'En marche'
                    : telemetry.engineState === 'cranking'
                      ? 'Démarreur'
                      : telemetry.engineState === 'stalled'
                        ? 'Calé'
                        : 'Coupé'}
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
