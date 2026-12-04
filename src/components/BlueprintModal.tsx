import React, { useState } from 'react';
import {
  X,
  Code2,
  MapPin,
  Sparkles,
  Download,
  ExternalLink,
  CheckCircle2,
  Layers,
  Cpu,
  Compass,
  Bus,
  Volume2
} from 'lucide-react';
import {
  GOOGLE_MAPS_INSPIRATION_ATLAS,
  TECH_STACK_RECOMMENDATIONS,
  GAMEPLAY_IDEAS_MALAGASY,
  TAXIBE_LINES,
  TaxibeLine
} from '../data/madagascarData';

interface BlueprintModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedLine: TaxibeLine;
  onSelectLineAndPlay: (line: TaxibeLine) => void;
}

export const BlueprintModal: React.FC<BlueprintModalProps> = ({
  isOpen,
  onClose,
  selectedLine,
  onSelectLineAndPlay
}) => {
  const [activeTab, setActiveTab] = useState<'stacks' | 'gmaps' | 'gameplay' | 'pipeline'>('stacks');
  const [selectedSpotId, setSelectedSpotId] = useState<string>(GOOGLE_MAPS_INSPIRATION_ATLAS[0].id);

  if (!isOpen) return null;

  const activeSpot =
    GOOGLE_MAPS_INSPIRATION_ATLAS.find((s) => s.id === selectedSpotId) ||
    GOOGLE_MAPS_INSPIRATION_ATLAS[0];

  const handleDownloadGDD = () => {
    const markdown = `# GAME DESIGN DOCUMENT (GDD) — TAXIBE MADA 3D
## 1. Concept du Jeu
Un jeu de simulation de conduite et de gestion de "Taxibe" (minibus Mercedes Sprinter, Mazda Bongo, Mercedes 307D) basé à Madagascar (Antananarivo & Route Nationale 7), fidèlement inspiré des paysages réels de Google Maps / Street View.

## 2. Les Stacks Techniques Recommandées
${TECH_STACK_RECOMMENDATIONS.map(
  (s) => `### ${s.title}
- **Moteur** : ${s.engine}
- **Pipeline Google Maps / GIS** : ${s.gisPipeline}
- **Modélisation 3D** : ${s.modeling3D}
- **Audio** : ${s.audioStack}
- **Pourquoi ce choix** : ${s.whyChoose}
- **Étapes d'import Madagascar** :
${s.stepsToImportMadagascar.map((step) => `  ${step}`).join('\n')}
`
).join('\n')}

## 3. Lieux & Repères Google Maps Street View Intégrés
${GOOGLE_MAPS_INSPIRATION_ATLAS.map(
  (spot) => `### ${spot.title} (${spot.gps} — Alt: ${spot.altitude})
- **Lien Google Maps** : ${spot.googleMapsUrl}
- **Éléments visuels clés** : ${spot.streetViewElements.join(' | ')}
- **Usage Gameplay** : ${spot.gameDesignUsage}
`
).join('\n')}

## 4. Mécaniques de Jeu Authentiques ("Gasy")
${GAMEPLAY_IDEAS_MALAGASY.map((g) => `- **${g.title}** : ${g.description}`).join('\n')}
`;

    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'GDD-Taxibe-Madagascar-TechStack.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/75 backdrop-blur-md animate-fadeIn">
      <div className="relative w-full max-w-6xl max-h-[90vh] flex flex-col rounded-2xl hud-glass-warm text-[#FAF6F0] overflow-hidden border border-[#E05A2B]/40">
        {/* Top Malagasy Guardakor Stripe */}
        <div className="h-2 w-full guardakor-stripe" />

        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 border-b border-white/10 bg-[#1C1613]/90">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono-num uppercase tracking-widest text-[#F4A236]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Dossier Complet : Conception & Architecture du Jeu Taxibe</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-display font-extrabold tracking-tight text-[#FAF6F0] mt-0.5">
              Créer un Jeu de « Taxibe » à Madagascar (Google Maps & Tech Stacks)
            </h2>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={handleDownloadGDD}
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#2E8B57]/25 hover:bg-[#2E8B57]/40 border border-[#2E8B57]/60 text-xs font-semibold text-[#FAF6F0] transition cursor-pointer"
              title="Télécharger le dossier complet en Markdown"
            >
              <Download className="w-4 h-4 text-[#34A853]" />
              <span className="hidden sm:inline">Exporter le GDD (.MD)</span>
            </button>

            <button
              onClick={onClose}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#E05A2B] hover:bg-[#c94a1e] text-xs font-bold uppercase tracking-wider text-white shadow-lg transition cursor-pointer"
            >
              <span>Retourner Conduire</span>
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2 px-6 py-3 bg-[#231B17] border-b border-white/10">
          <button
            onClick={() => setActiveTab('stacks')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition cursor-pointer ${
              activeTab === 'stacks'
                ? 'bg-[#E05A2B] text-white shadow-md'
                : 'bg-white/5 text-[#D6C7B8] hover:bg-white/10'
            }`}
          >
            <Code2 className="w-4 h-4" />
            <span>1. Quelles Stacks Utiliser ?</span>
          </button>

          <button
            onClick={() => setActiveTab('gmaps')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition cursor-pointer ${
              activeTab === 'gmaps'
                ? 'bg-[#E05A2B] text-white shadow-md'
                : 'bg-white/5 text-[#D6C7B8] hover:bg-white/10'
            }`}
          >
            <MapPin className="w-4 h-4" />
            <span>2. Inspiration Google Maps Madagascar</span>
          </button>

          <button
            onClick={() => setActiveTab('gameplay')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition cursor-pointer ${
              activeTab === 'gameplay'
                ? 'bg-[#E05A2B] text-white shadow-md'
                : 'bg-white/5 text-[#D6C7B8] hover:bg-white/10'
            }`}
          >
            <Bus className="w-4 h-4" />
            <span>3. Idées de Gameplay « Taxibe »</span>
          </button>

          <button
            onClick={() => setActiveTab('pipeline')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition cursor-pointer ${
              activeTab === 'pipeline'
                ? 'bg-[#E05A2B] text-white shadow-md'
                : 'bg-white/5 text-[#D6C7B8] hover:bg-white/10'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>4. Méthode Google Maps → 3D</span>
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* TAB 1: TECH STACKS */}
          {activeTab === 'stacks' && (
            <div className="space-y-6">
              {/* Highlight Box: Stack used right now in this live playable prototype */}
              <div className="p-5 rounded-2xl bg-gradient-to-r from-[#E05A2B]/20 via-[#F4A236]/15 to-[#2E8B57]/20 border border-[#F4A236]/40">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase bg-[#E05A2B] text-white">
                    <Cpu className="w-3.5 h-3.5" /> Stack En Direct dans ce Prototype
                  </span>
                  <span className="text-xs font-mono-num text-[#F4A236]">
                    60 FPS WebGL • Zéro Installation • Audio Synthétisé
                  </span>
                </div>
                <h3 className="text-lg font-display font-bold text-[#FAF6F0]">
                  La Stack que j’ai utilisée pour te créer cette démo jouable immédiatement :
                </h3>
                <p className="text-sm text-[#D6C7B8] mt-1 leading-relaxed">
                  Pour que tu puisses conduire un Taxibe dès maintenant dans ton navigateur, j’ai utilisé{' '}
                  <strong className="text-white">React 19 + TypeScript + Vite</strong> pour l’architecture,{' '}
                  <strong className="text-white">Three.js (WebGL 2.0)</strong> pour le moteur 3D temps réel (génération procédurale des collines de latérite rouge, maisons <em>Trano Gasy</em>, jacarandas du Lac Anosy et physique de suspension),{' '}
                  <strong className="text-white">Web Audio API</strong> pour synthétiser le double-tape du receveur (<em>Kapoka roa</em>) et le klaxon, ainsi que{' '}
                  <strong className="text-white">Tailwind CSS</strong> pour le HUD inspiré des bandeaux de coopératives malgaches.
                </p>
              </div>

              {/* 3 Detailed Stack Cards */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                {TECH_STACK_RECOMMENDATIONS.map((stack) => (
                  <div
                    key={stack.id}
                    className="flex flex-col justify-between p-5 rounded-2xl bg-[#2A211C]/90 border border-white/10 hover:border-[#E05A2B]/60 transition"
                  >
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2.5 py-1 rounded-lg bg-[#F4A236]/20 text-[#F4A236] text-xs font-bold">
                          {stack.badge}
                        </span>
                      </div>

                      <h4 className="text-lg font-display font-bold text-white leading-snug">
                        {stack.title}
                      </h4>

                      <div className="space-y-2 text-xs bg-[#1C1613]/80 p-3.5 rounded-xl border border-white/5">
                        <div>
                          <span className="text-[#D6C7B8] block">Moteur de Jeu :</span>
                          <strong className="text-[#FAF6F0] font-mono-num">{stack.engine}</strong>
                        </div>
                        <div>
                          <span className="text-[#D6C7B8] block">Pipeline Google Maps & GIS :</span>
                          <strong className="text-[#F4A236] font-mono-num">{stack.gisPipeline}</strong>
                        </div>
                        <div>
                          <span className="text-[#D6C7B8] block">Modélisation 3D :</span>
                          <strong className="text-[#FAF6F0]">{stack.modeling3D}</strong>
                        </div>
                        <div>
                          <span className="text-[#D6C7B8] block">Moteur Audio :</span>
                          <strong className="text-[#FAF6F0]">{stack.audioStack}</strong>
                        </div>
                      </div>

                      <p className="text-xs sm:text-sm text-[#D6C7B8] leading-relaxed">
                        {stack.whyChoose}
                      </p>

                      <div className="space-y-1.5 pt-2 border-t border-white/10">
                        <div className="text-xs font-bold uppercase tracking-wider text-[#E05A2B]">
                          Comment importer Madagascar :
                        </div>
                        {stack.stepsToImportMadagascar.map((step, i) => (
                          <p key={i} className="text-xs text-[#D6C7B8] leading-relaxed">
                            {step}
                          </p>
                        ))}
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-white/10 space-y-1.5">
                      {stack.pros.map((pro, idx) => (
                        <div key={idx} className="flex items-start gap-2 text-xs text-[#34A853]">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span className="text-[#FAF6F0]">{pro}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 2: GOOGLE MAPS MADAGASCAR ATLAS */}
          {activeTab === 'gmaps' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Selector List */}
              <div className="lg:col-span-5 space-y-3">
                <p className="text-xs uppercase font-mono-num tracking-wider text-[#D6C7B8]">
                  Sélectionnez un secteur Google Street View pour inspecter ses éléments :
                </p>
                {GOOGLE_MAPS_INSPIRATION_ATLAS.map((spot) => {
                  const isSelected = spot.id === activeSpot.id;
                  return (
                    <button
                      key={spot.id}
                      onClick={() => setSelectedSpotId(spot.id)}
                      className={`w-full text-left p-4 rounded-xl border transition cursor-pointer ${
                        isSelected
                          ? 'bg-[#E05A2B]/20 border-[#E05A2B] shadow-lg'
                          : 'bg-[#2A211C]/70 border-white/10 hover:bg-[#2A211C]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs font-mono-num text-[#F4A236]">
                        <span>{spot.gps}</span>
                        <span>Alt. {spot.altitude}</span>
                      </div>
                      <div className="font-display font-bold text-base text-white mt-1">
                        {spot.title}
                      </div>
                      <div className="text-xs text-[#D6C7B8] mt-0.5">{spot.location}</div>
                    </button>
                  );
                })}
              </div>

              {/* Right Detailed Breakdown of the Google Maps Spot */}
              <div className="lg:col-span-7 p-6 rounded-2xl bg-[#2A211C] border border-white/15 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-4">
                  <div>
                    <span className="px-2.5 py-1 rounded-md bg-[#E05A2B]/20 text-[#E05A2B] text-xs font-mono-num font-bold">
                      COORDONNÉES GPS : {activeSpot.gps}
                    </span>
                    <h3 className="text-xl font-display font-bold text-white mt-2">
                      {activeSpot.title}
                    </h3>
                    <p className="text-sm text-[#D6C7B8]">{activeSpot.location}</p>
                  </div>

                  <a
                    href={activeSpot.googleMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-[#FAF6F0] transition"
                  >
                    <Compass className="w-4 h-4 text-[#F4A236]" />
                    <span>Ouvrir dans Google Maps</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>

                {/* Color Palette Swatches extracted from Google Street View */}
                <div>
                  <h4 className="text-xs font-mono-num uppercase tracking-wider text-[#D6C7B8] mb-2.5">
                    Palette Colorimétrique Extraite de Street View :
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {activeSpot.colorPalette.map((swatch) => (
                      <div
                        key={swatch.hex}
                        className="flex items-center gap-2.5 p-2.5 rounded-xl bg-[#1C1613] border border-white/10"
                      >
                        <div
                          className="w-7 h-7 rounded-lg shrink-0 border border-white/20 shadow-inner"
                          style={{ backgroundColor: swatch.hex }}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">
                            {swatch.name}
                          </div>
                          <div className="text-[11px] font-mono-num text-[#D6C7B8]">
                            {swatch.hex}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Architectural & Landscape Details */}
                <div>
                  <h4 className="text-xs font-mono-num uppercase tracking-wider text-[#D6C7B8] mb-2">
                    Détails Visuels Caractéristiques (À modéliser dans Blender / 3D) :
                  </h4>
                  <ul className="space-y-2">
                    {activeSpot.streetViewElements.map((el, i) => (
                      <li key={i} className="flex items-start gap-2.5 text-sm text-[#FAF6F0]">
                        <span className="w-5 h-5 rounded-full bg-[#E05A2B]/25 text-[#E05A2B] flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">
                          {i + 1}
                        </span>
                        <span>{el}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Gameplay Integration + OpenStreetMap Tags */}
                <div className="p-4 rounded-xl bg-[#1C1613] border border-[#F4A236]/30 space-y-2">
                  <div className="text-xs font-bold uppercase text-[#F4A236]">
                    Traduction en Level Design dans le Jeu :
                  </div>
                  <p className="text-sm text-[#D6C7B8] leading-relaxed">
                    {activeSpot.gameDesignUsage}
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-2">
                    {activeSpot.osmTags.map((tag) => (
                      <span
                        key={tag}
                        className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[11px] font-mono-num text-[#D6C7B8]"
                      >
                        OSM: {tag}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: GAMEPLAY IDEAS */}
          {activeTab === 'gameplay' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {GAMEPLAY_IDEAS_MALAGASY.map((idea, idx) => (
                  <div
                    key={idx}
                    className="p-5 rounded-2xl bg-[#2A211C] border border-white/10 space-y-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="w-8 h-8 rounded-xl bg-[#E05A2B]/20 border border-[#E05A2B]/40 flex items-center justify-center text-[#E05A2B] font-display font-bold">
                        0{idx + 1}
                      </span>
                      <h4 className="text-base sm:text-lg font-display font-bold text-white">
                        {idea.title}
                      </h4>
                    </div>
                    <p className="text-sm text-[#D6C7B8] leading-relaxed">
                      {idea.description}
                    </p>
                  </div>
                ))}
              </div>

              {/* Playable Lines Switcher inside the modal */}
              <div className="p-5 rounded-2xl bg-[#1C1613] border border-white/10 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-base font-display font-bold text-white">
                      Testez ces 3 Biomes Malgaches directement dans le Simulateur 3D :
                    </h4>
                    <p className="text-xs text-[#D6C7B8]">
                      Cliquez sur une ligne ci-dessous pour changer immédiatement la carte 3D et le paysage.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {TAXIBE_LINES.map((l) => {
                    const active = l.id === selectedLine.id;
                    return (
                      <div
                        key={l.id}
                        className={`p-4 rounded-xl border flex flex-col justify-between transition ${
                          active
                            ? 'bg-[#2A211C] border-[#F4A236]'
                            : 'bg-[#2A211C]/50 border-white/10'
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
                            <span className="text-xs font-mono-num text-[#F4A236]">
                              Tarif : {l.fareAriary} Ar
                            </span>
                          </div>
                          <h5 className="font-display font-bold text-white mt-2">
                            {l.name}
                          </h5>
                          <p className="text-xs text-[#D6C7B8] mt-1 leading-relaxed">
                            {l.description}
                          </p>
                        </div>

                        <button
                          onClick={() => {
                            onSelectLineAndPlay(l);
                            onClose();
                          }}
                          className="mt-4 w-full py-2 rounded-lg bg-[#E05A2B] hover:bg-[#c94a1e] text-xs font-bold uppercase text-white transition cursor-pointer"
                        >
                          {active ? 'Ligne Active — Reprendre' : `Jouer sur la Ligne ${l.number}`}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: GOOGLE MAPS -> 3D PIPELINE STEP BY STEP */}
          {activeTab === 'pipeline' && (
            <div className="space-y-5">
              <div className="p-5 rounded-2xl bg-[#2A211C] border border-white/10 space-y-4">
                <h3 className="text-lg font-display font-bold text-white">
                  Guide Pratique : Comment reproduire le paysage exact de Madagascar depuis Google Maps ?
                </h3>
                <p className="text-sm text-[#D6C7B8] leading-relaxed">
                  Plutôt que de modéliser chaque colline d’Antananarivo à la main, voici le pipeline utilisé par les studios de jeux de course et de simulation pour transformer les données géographiques de Madagascar en niveau 3D :
                </p>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-2">
                  <div className="p-4 rounded-xl bg-[#1C1613] border border-white/10 space-y-2">
                    <span className="text-xs font-mono-num text-[#E05A2B] font-bold">
                      ÉTAPE 1 • RELIEF (DEM)
                    </span>
                    <h4 className="font-display font-bold text-white text-sm">
                      Heightmap SRTM 30m de Madagascar
                    </h4>
                    <p className="text-xs text-[#D6C7B8] leading-relaxed">
                      Récupérez la carte d’élévation de la NASA (SRTM) ou via le plugin <strong>BlenderGIS</strong> autour de <code>-18.91, 47.52</code>. Vous obtenez instantanément la colline abrupte du Rova d’Analamanga et la cuvette du Lac Anosy.
                    </p>
                  </div>

                  <div className="p-4 rounded-xl bg-[#1C1613] border border-white/10 space-y-2">
                    <span className="text-xs font-mono-num text-[#F4A236] font-bold">
                      ÉTAPE 2 • ROUTES OSM
                    </span>
                    <h4 className="font-display font-bold text-white text-sm">
                      Splines Routières OpenStreetMap
                    </h4>
                    <p className="text-xs text-[#D6C7B8] leading-relaxed">
                      Importez les vecteurs routiers OSM d’Analakely, 67Ha et la RN7. Convertissez ces courbes en <em>Road Mesh</em> avec trottoirs rouges/blancs et ajoutez un shader de décalcomanie pour les nids-de-poule (<em>lavaka</em>).
                    </p>
                  </div>

                  <div className="p-4 rounded-xl bg-[#1C1613] border border-white/10 space-y-2">
                    <span className="text-xs font-mono-num text-[#34A853] font-bold">
                      ÉTAPE 3 • KIT MODULAIRE
                    </span>
                    <h4 className="font-display font-bold text-white text-sm">
                      Kit Architectural « Trano Gasy »
                    </h4>
                    <p className="text-xs text-[#D6C7B8] leading-relaxed">
                      En observant Google Street View, créez seulement <strong>8 bâtiments modulaires</strong> : 3 maisons hautes en brique rouge à varangue en bois, 2 bâtiments à arcades d’Analakely, 1 kiosque Taxibe, 1 étal de marché et le Jacaranda violet.
                    </p>
                  </div>

                  <div className="p-4 rounded-xl bg-[#1C1613] border border-white/10 space-y-2">
                    <span className="text-xs font-mono-num text-[#8A5CF5] font-bold">
                      ÉTAPE 4 • AMBIANCE SONORE
                    </span>
                    <h4 className="font-display font-bold text-white text-sm">
                      Voix du Receveur & Radio Gasy
                    </h4>
                    <p className="text-xs text-[#D6C7B8] leading-relaxed">
                      Enregistrez une vingtaine de cris d’arrêts en malgache (<em>« Anosy Analakely e! »</em>, <em>« Mijanona eo anoloana! »</em>, <em>« Mandrosoa any aoriana! »</em>) et le double tape sur la tôle pour donner vie au Taxibe.
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-xl bg-[#2E8B57]/15 border border-[#2E8B57]/40">
                <div className="flex items-center gap-3">
                  <Volume2 className="w-5 h-5 text-[#34A853]" />
                  <p className="text-xs sm:text-sm text-[#FAF6F0]">
                    <strong>Astuce :</strong> Dans le simulateur 3D derrière cette fenêtre, ralentissez à moins de <strong>12 km/h</strong> dans les zones vertes des arrêts pour voir la porte coulissante s’ouvrir et entendre le <em>« Kapoka roa »</em> du receveur !
                  </p>
                </div>
                <button
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl bg-[#2E8B57] hover:bg-[#257347] text-xs font-bold uppercase text-white transition cursor-pointer"
                >
                  Essayer en 3D Maintenant
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
