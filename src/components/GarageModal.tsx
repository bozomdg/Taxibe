import React from 'react';
import { X, Bus, Map, Gauge, Shield, Users, Check } from 'lucide-react';
import {
  TAXIBE_LINES,
  TAXIBE_VEHICLES,
  TaxibeLine,
  TaxibeVehicleSpec
} from '../data/madagascarData';

interface GarageModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedLine: TaxibeLine;
  onSelectLine: (line: TaxibeLine) => void;
  selectedVehicle: TaxibeVehicleSpec;
  onSelectVehicle: (vehicle: TaxibeVehicleSpec) => void;
}

export const GarageModal: React.FC<GarageModalProps> = ({
  isOpen,
  onClose,
  selectedLine,
  onSelectLine,
  selectedVehicle,
  onSelectVehicle
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/75 backdrop-blur-md">
      <div className="relative w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl hud-glass-warm text-[#FAF6F0] overflow-hidden border border-[#F4A236]/40">
        <div className="h-2 w-full guardakor-stripe" />

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 bg-[#1C1613]/90">
          <div>
            <span className="text-xs font-mono-num uppercase tracking-widest text-[#F4A236]">
              Coopérative & Flotte Malgache
            </span>
            <h2 className="text-xl sm:text-2xl font-display font-extrabold text-white">
              Garage Taxibe & Choix de la Ligne (Google Maps Sectors)
            </h2>
          </div>
          <button
            onClick={onClose}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#E05A2B] hover:bg-[#c94a1e] text-xs font-bold uppercase text-white transition cursor-pointer"
          >
            <span>Valider & Rouler</span>
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-7">
          {/* Section 1: Vehicles */}
          <div>
            <div className="flex items-center gap-2 mb-3">
              <Bus className="w-5 h-5 text-[#E05A2B]" />
              <h3 className="text-base sm:text-lg font-display font-bold text-white">
                1. Choisissez votre Véhicule Taxibe
              </h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {TAXIBE_VEHICLES.map((v) => {
                const isSelected = v.id === selectedVehicle.id;
                return (
                  <button
                    key={v.id}
                    onClick={() => onSelectVehicle(v)}
                    className={`text-left p-4 rounded-2xl border transition flex flex-col justify-between cursor-pointer ${
                      isSelected
                        ? 'bg-[#2A211C] border-[#E05A2B] ring-2 ring-[#E05A2B]/40'
                        : 'bg-[#1C1613]/80 border-white/10 hover:bg-[#2A211C]/70'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono-num text-[#F4A236] font-semibold">
                          « {v.nickname} »
                        </span>
                        {isSelected && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E05A2B] text-[11px] font-bold text-white">
                            <Check className="w-3 h-3" /> Sélectionné
                          </span>
                        )}
                      </div>

                      <h4 className="text-lg font-display font-bold text-white mt-1">
                        {v.name}
                      </h4>
                      <div className="text-xs text-[#D6C7B8]">{v.model}</div>
                      {v.id === 'mercedes-307d' && (
                        <div className="inline-flex mt-2 rounded-full border border-[#34A853]/40 bg-[#34A853]/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-[#86EFAC]">
                          Modèle 3D personnalisé chargé
                        </div>
                      )}

                      {/* Visual Color Preview Bar */}
                      <div className="mt-3 h-6 rounded-lg overflow-hidden flex border border-white/20">
                        <div
                          className="flex-1 flex items-center justify-center text-[10px] font-mono-num font-bold text-[#1C1613]"
                          style={{ backgroundColor: v.bodyHex }}
                        >
                          CARROSSERIE
                        </div>
                        <div
                          className="w-2/5 flex items-center justify-center text-[10px] font-mono-num font-bold text-white"
                          style={{ backgroundColor: v.stripeHex }}
                        >
                          BANDEAU
                        </div>
                      </div>

                      <div className="mt-2.5 px-2.5 py-1 rounded bg-white/5 text-[11px] font-mono-num text-center text-[#FAF6F0]">
                        Pare-brise : {v.windshieldMotto}
                      </div>

                      <p className="text-xs text-[#D6C7B8] mt-2.5 leading-relaxed">
                        {v.description}
                      </p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-white/10 grid grid-cols-3 gap-2 text-center">
                      <div className="p-1.5 rounded-lg bg-white/5">
                        <Gauge className="w-3.5 h-3.5 text-[#F4A236] mx-auto" />
                        <div className="text-xs font-mono-num font-bold text-white mt-0.5">
                          {v.maxSpeedKmh} km/h
                        </div>
                        <div className="text-[10px] text-[#D6C7B8]">Vitesse</div>
                      </div>
                      <div className="p-1.5 rounded-lg bg-white/5">
                        <Users className="w-3.5 h-3.5 text-[#34A853] mx-auto" />
                        <div className="text-xs font-mono-num font-bold text-white mt-0.5">
                          {v.capacity} pl.
                        </div>
                        <div className="text-[10px] text-[#D6C7B8]">Capacité</div>
                      </div>
                      <div className="p-1.5 rounded-lg bg-white/5">
                        <Shield className="w-3.5 h-3.5 text-[#E05A2B] mx-auto" />
                        <div className="text-xs font-mono-num font-bold text-white mt-0.5">
                          {Math.round(v.suspension * 100)}%
                        </div>
                        <div className="text-[10px] text-[#D6C7B8]">Suspension</div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 2: Madagascar Routes */}
          <div>
            <div className="flex items-center gap-2 mb-3">
              <Map className="w-5 h-5 text-[#F4A236]" />
              <h3 className="text-base sm:text-lg font-display font-bold text-white">
                2. Choisissez votre Ligne & Paysage de Madagascar (Inspiré de Google Maps)
              </h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {TAXIBE_LINES.map((l) => {
                const isSelected = l.id === selectedLine.id;
                return (
                  <button
                    key={l.id}
                    onClick={() => onSelectLine(l)}
                    className={`text-left p-4 rounded-2xl border transition flex flex-col justify-between cursor-pointer ${
                      isSelected
                        ? 'bg-[#2A211C] border-[#F4A236] ring-2 ring-[#F4A236]/40'
                        : 'bg-[#1C1613]/80 border-white/10 hover:bg-[#2A211C]/70'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="px-2.5 py-0.5 rounded text-xs font-mono-num font-bold text-white"
                          style={{ backgroundColor: l.bannerHex }}
                        >
                          LIGNE {l.number}
                        </span>
                        <span className="text-xs font-mono-num text-[#D6C7B8]">
                          GPS: {l.gpsCenter}
                        </span>
                      </div>

                      <h4 className="text-base font-display font-bold text-white mt-2">
                        {l.name}
                      </h4>
                      <div className="text-xs text-[#F4A236] font-medium mt-0.5">
                        {l.subtitle}
                      </div>

                      <p className="text-xs text-[#D6C7B8] mt-2 leading-relaxed">
                        {l.description}
                      </p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-white/10 space-y-1.5">
                      <div className="text-[11px] font-mono-num uppercase text-[#D6C7B8]">
                        Arrêts sur cet itinéraire :
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {l.stops.map((st) => (
                          <span
                            key={st.id}
                            className="px-2 py-0.5 rounded bg-white/5 text-[11px] text-[#FAF6F0]"
                          >
                            {st.name.split(' ')[0]}
                          </span>
                        ))}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
