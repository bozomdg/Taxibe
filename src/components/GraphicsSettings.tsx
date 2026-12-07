import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Settings, X, Monitor, Zap, Gauge, Sparkles } from 'lucide-react';
import {
  GraphicsTier,
  autoDetectTier,
  readGraphicsQuality,
  writeGraphicsQuality
} from '../engine/graphicsQuality';

interface GraphicsSettingsProps {
  /** Appelé quand le profil change : utilisé pour remonter le canvas 3D */
  onTierChange: (tier: GraphicsTier) => void;
}

const TIER_INFO: Record<
  GraphicsTier,
  { label: string; sub: string; color: string; icon: typeof Monitor }
> = {
  low: {
    label: 'Low',
    sub: 'Mobile / portable ancien • 60 FPS garantis',
    color: '#64748b',
    icon: Gauge
  },
  medium: {
    label: 'Medium',
    sub: 'PC moyen • ombres, trafic réduit',
    color: '#0ea5e9',
    icon: Monitor
  },
  high: {
    label: 'High',
    sub: 'Recommandé PC de jeu • ombres HD, trafic complet',
    color: '#22c55e',
    icon: Zap
  },
  ultra: {
    label: 'Ultra',
    sub: 'GPU récent • 4K shadows, trafic dense, clearcoat',
    color: '#f59e0b',
    icon: Sparkles
  }
};

const TIERS: GraphicsTier[] = ['low', 'medium', 'high', 'ultra'];

export function GraphicsSettings({ onTierChange }: GraphicsSettingsProps) {
  const [open, setOpen] = useState(false);
  const [tier, setTier] = useState<GraphicsTier>(() => readGraphicsQuality().tier);
  const [recommended] = useState<GraphicsTier>(() => autoDetectTier());

  // Les profils doivent survivre au refresh — on persiste chaque choix.
  useEffect(() => {
    writeGraphicsQuality(tier);
  }, [tier]);

  const pick = (next: GraphicsTier) => {
    if (next === tier) return;
    setTier(next);
    onTierChange(next);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl hud-glass hover:bg-white/15 text-xs font-medium text-[#FAF6F0] transition cursor-pointer"
        title="Paramètres graphiques"
      >
        <Settings className="w-3.5 h-3.5 text-[#F4A236]" />
        <span className="compact:hidden">{TIER_INFO[tier].label}</span>
      </button>

      {open && createPortal(
        <div
          className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm"
          onClick={() => setOpen(false)}
        >
          <div
            className="max-h-full w-full max-w-md overflow-y-auto rounded-2xl bg-[#1C1613] border border-white/15 shadow-2xl p-5 text-[#FAF6F0]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-[#F4A236] font-bold">
                  Paramètres graphiques
                </div>
                <h2 className="text-lg font-display font-bold">Qualité du rendu 3D</h2>
                <p className="text-xs text-[#D6C7B8] mt-0.5">
                  Profil recommandé pour votre matériel :{' '}
                  <span className="font-semibold text-white">
                    {TIER_INFO[recommended].label}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-4 h-4 text-[#D6C7B8]" />
              </button>
            </div>

            <div className="mt-4 space-y-2">
              {TIERS.map((t) => {
                const info = TIER_INFO[t];
                const Icon = info.icon;
                const active = tier === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => pick(t)}
                    className={`w-full flex items-center gap-3 p-3 rounded-xl border transition text-left cursor-pointer ${
                      active
                        ? 'border-[#F4A236] bg-[#F4A236]/10'
                        : 'border-white/10 bg-white/5 hover:bg-white/10'
                    }`}
                  >
                    <div
                      className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                      style={{ backgroundColor: info.color + '30', color: info.color }}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-white">{info.label}</span>
                        {t === recommended && (
                          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                            Recommandé
                          </span>
                        )}
                        {active && (
                          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#F4A236]/20 text-[#F4A236] border border-[#F4A236]/30">
                            Actif
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#D6C7B8] mt-0.5">{info.sub}</div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 p-3 rounded-xl bg-black/30 border border-white/5">
              <div className="text-[10px] uppercase text-[#D6C7B8] font-bold">
                Paramètres appliqués
              </div>
              <ul className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-[#D6C7B8]">
                <li>Résolution DPR : <b className="text-white">{dprFor(tier)}×</b></li>
                <li>Ombres : <b className="text-white">{shadowLabel(tier)}</b></li>
                <li>Antialiasing : <b className="text-white">{tier === 'low' ? 'Off' : 'MSAA'}</b></li>
                <li>Distance vue : <b className="text-white">{drawFor(tier)} m</b></li>
                <li>Trafic : <b className="text-white">{Math.round(trafficFor(tier) * 100)} %</b></li>
                <li>Clearcoat véhicule : <b className="text-white">Oui</b></li>
              </ul>
              <p className="text-[10px] text-[#D6C7B8]/80 mt-2 italic">
                Le changement de profil recharge la scène 3D.
              </p>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

function dprFor(t: GraphicsTier) {
  return t === 'ultra' ? 2 : t === 'high' ? 1.75 : t === 'medium' ? 1.35 : 1;
}
function shadowLabel(t: GraphicsTier) {
  return t === 'ultra' ? '4K PCF Soft' : t === 'high' ? '2K PCF' : t === 'medium' ? '1K PCF' : 'Off';
}
function drawFor(t: GraphicsTier) {
  return t === 'ultra' ? 800 : t === 'high' ? 650 : t === 'medium' ? 540 : 420;
}
function trafficFor(t: GraphicsTier) {
  return t === 'ultra' ? 1.25 : t === 'high' ? 1.0 : t === 'medium' ? 0.7 : 0.45;
}
