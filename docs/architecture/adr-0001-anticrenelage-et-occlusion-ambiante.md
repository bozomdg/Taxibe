# ADR-0001 : Anticrénelage SMAA et occlusion ambiante n8ao dans le post-traitement

## Status

Proposed

> **Qui peut passer ce statut à `Accepted` : l'utilisateur, ou `technical-director`
> sur sa confirmation explicite.** Aucun autre agent, aucun skill seul.

## Date

2026-12-10

## Last Verified

2026-12-10

## Decision Makers

Claude (rôle technical-director), à la demande de l'utilisateur : « utilise des autres
bibliothèques pour améliorer le jeu », avec un objectif de 9/10 en graphisme. En attente
de l'acceptation de l'utilisateur.

## Summary

Les bords de l'image 3D du taxi-be étaient crénelés (les cibles de rendu de
l'EffectComposer n'ont pas de MSAA) et la scène manquait d'ombres de contact. On ajoute
le SMAAPass de three.js et l'occlusion ambiante de n8ao 2.0.2 à demi-résolution, que le
joueur peut couper et qui se coupe seule si le GPU passe sous 40 images/s.

## Engine Compatibility

| Field | Value |
|-------|-------|
| **Engine** | Web : Vite 7.3.7, three 0.187.0 |
| **Domain** | Rendering |
| **Layer** | Presentation |
| **Knowledge Risk** | MEDIUM : three r177 à r187 sont postérieures à la date de coupure du modèle |
| **References Consulted** | `docs/engine-reference/web/VERSION.md`, `docs/engine-reference/web/threejs.md` (rien sur le post-traitement), sources de n8ao 1.10.3, 2.0.1 et 2.0.2 (`src/N8AOPass.js`, `src/compat.js`) lues dans les paquets npm |
| **Post-Cutoff APIs Used** | Cibles de rendu de three r187 (`WebGLRenderTarget.textures`), que n8ao 2.0.2 est le seul à gérer |
| **Verification Required** | Rendu sans erreur console ; réglage « Ombres de contact » ; repli sous 40 i/s ; filtre PS2 toujours brut et crénelé ; coût mesuré à chaque montée de three ou de n8ao |

> Risque MEDIUM : à revalider à chaque montée de version de three.

## ADR Dependencies

| Field | Value |
|-------|-------|
| **Depends On** | None |
| **Enables** | None |
| **Blocks** | None |
| **Ordering Note** | Une montée de three en 0.188 attend une version de `postprocessing` qui l'accepte (voir Risks) |

## Context

### Problem Statement

L'objectif graphique de la mission est 9/10. Deux défauts visibles le bloquaient :

- **Crénelage** : l'option `antialias` du renderer ne s'applique qu'au canevas, pas aux
  cibles de l'EffectComposer. Les poteaux, les fils, les toits et les bords des véhicules
  « marchaient en escalier ».
- **Image plate** : sans ombres de contact, les maisons, les étals et le taxi-be semblaient
  posés sur le sol au lieu d'y reposer.

### Current State

Avant : `RenderPass → UnrealBloomPass (½ rés.) → OutputPass (ACES, sRGB) → filtre PS2
(optionnel)`. Un GTAOPass et un MSAA 4x hors écran avaient été retirés plus tôt pour leur
coût : ils doublaient le coût géométrique et le fillrate.

### Constraints

- Un seul fichier HTML (vite-plugin-singlefile) : chaque bibliothèque alourdit le
  téléchargement.
- three 0.187 : n8ao 1.10.3 plante dans `setupRenderTarget` (TypeError : son
  `get texture()` de compatibilité renvoie un tableau).
- Cible : un GPU de portable de milieu de gamme (classe GTX 1060).
- Le filtre PS2 doit rester brut et crénelé : c'est voulu.
- Pas de migration vers un autre moteur ni vers une autre chaîne de post-traitement.

### Requirements

- Lisser tous les bords, y compris ceux des passes de post-traitement.
- Assombrir les recoins et les contacts au sol.
- Pas plus de 2 ms de plus par image sur une GTX 1060 en 1600×900.
- Pouvoir couper l'effet (réglage du joueur), et le couper seul sur un GPU trop lent.
- Ne pas changer le rendu du filtre PS2.

## Decision

1. **Occlusion ambiante : `N8AOPass` de n8ao 2.0.2** (version exacte), à la place du
   `RenderPass`. Elle rend la scène elle-même, puis assombrit les recoins.
   - Réglages : `halfRes`, qualité `Low` (16 échantillons, 4 de débruitage),
     `aoRadius` 2, `distanceFalloff` 1, `intensity` 2,2.
   - `gammaCorrection` à `false`, car l'OutputPass convertit déjà en sRGB.
   - `autoDetectTransparency` à `false` (voir la mesure plus bas).
2. **Anticrénelage : `SMAAPass`** de `three/examples/jsm`, déjà livré avec three, en fin
   de chaîne.
3. **Repli automatique** : si le temps d'image moyen (moyenne glissante) dépasse 25 ms
   pendant 3 s, après 5 s de jeu (le temps de compiler les shaders), l'AO est coupée.
   Elle revient quand le joueur recoche le réglage.
4. **Réglage du joueur** « Ombres de contact » : actif par défaut, enregistré dans le
   navigateur.
5. **Filtre PS2** : il coupe l'AO et le SMAA, et le `RenderPass` reprend le rendu de la
   scène.

**Mesure qui a fixé le point 1 :** avec la détection automatique des transparences, n8ao
parcourt toute la scène à chaque image. Comme il y voit des vitres, il la redessine deux
fois de plus. Sur une GTX 1060, dans Edge (ANGLE D3D11), en 1600×900, sur la même vue
et avec la même météo :

| Chaîne | ms par rendu |
|---|---|
| AO coupée | 23,8 |
| AO avec détection auto des transparences | 68,1 |
| AO sans détection (retenu) | 24,2 |

Le surcoût retenu est de 0,35 ms, dans le bruit de mesure.

### Architecture Diagram

```
                 ┌──────────────── filtre PS2 coché ou AO coupée ────────────────┐
scène ──► N8AOPass (scène + AO ½ rés.) ─┐                                       │
     └──► RenderPass (seulement si AO inactive) ◄───────────────────────────────┘
                                        ▼
                          UnrealBloomPass (½ rés.)
                                        ▼
                          OutputPass (ACES, sRGB)
                                        ▼
                    SMAAPass (inactive sous le filtre PS2)
                                        ▼
                          ShaderPass PS2 (optionnelle)
```

### Key Interfaces

- `TaxibeCanvas3D` : prop `ambientOcclusion?: boolean` (vrai par défaut).
- `App.tsx` : case `data-act="ao"` dans Menu > Réglages, et clé `localStorage`
  `taxibe-ao` (`'0'` = coupée).
- Point d'essai : `window.game.state.ao`, vrai quand l'AO est réellement rendue.
- `src/n8ao.d.ts` : types minimaux du paquet, livré sans déclarations.

### Implementation Guidelines

- Le code doit garder `aoPass.autoDetectTransparency = false`. Il ne doit jamais
  activer `transparencyAware` sans mesurer le coût d'une image avant et après.
- Le code doit laisser `gammaCorrection` à `false` tant qu'un OutputPass suit dans la
  chaîne.
- Le `RenderPass` doit rester dans la chaîne : le filtre PS2 et le repli en dépendent.
- Toute nouvelle vitre derrière laquelle on veut voir les ombres de contact doit avoir
  `depthWrite: false`, comme le pare-brise.
- Toute montée de version de n8ao ou de three doit être suivie d'une mesure de l'AO
  active puis coupée.

## Alternatives Considered

### Alternative 1 : GTAOPass de three.js
- **Description** : l'occlusion ambiante livrée avec three, en pleine résolution.
- **Pros** : aucune dépendance ajoutée.
- **Cons** : déjà essayée et retirée pour son coût ; un rendu des normales en plus.
- **Estimated Effort** : faible.
- **Rejection Reason** : trop lourde pour la machine cible.

### Alternative 2 : SSAOPass ou SAOPass
- **Description** : les anciennes passes d'AO de three.
- **Pros** : aucune dépendance.
- **Cons** : elles redessinent la scène avec un matériau de normales, et l'image est
  bruitée sans gros débruitage.
- **Estimated Effort** : faible.
- **Rejection Reason** : plus chères et moins propres que n8ao à demi-résolution.

### Alternative 3 : migrer vers la chaîne `postprocessing` (pmndrs)
- **Description** : `EffectComposer` de pmndrs, `N8AOPostPass` et `SMAAEffect`.
- **Pros** : effets fusionnés en moins de passes.
- **Cons** : il faut réécrire le bloom, l'OutputPass et le filtre PS2.
- **Estimated Effort** : élevé.
- **Rejection Reason** : trop de risque pour le gain ; on pourra y revenir dans un
  ADR à part.

### Alternative 4 : MSAA sur les cibles du composer (`samples: 4`)
- **Description** : anticrénelage matériel des cibles hors écran.
- **Pros** : la meilleure qualité sur la géométrie.
- **Cons** : il double le fillrate et ne lisse pas les passes qui suivent.
- **Estimated Effort** : faible.
- **Rejection Reason** : déjà retiré pour son coût.

### Alternative 5 : FXAA
- **Description** : anticrénelage d'une seule passe.
- **Pros** : le moins cher.
- **Cons** : il floute les textures et les panneaux écrits.
- **Estimated Effort** : faible.
- **Rejection Reason** : le SMAA lisse mieux pour un coût proche.

### Alternative 6 : n8ao 1.10.3 ou 2.1.1
- **Description** : une autre version du même paquet.
- **Pros** : la 1.10.3 est la plus éprouvée.
- **Cons** : la 1.10.3 plante avec three 0.187. La 2.1.1 n'avait que 5 jours.
- **Estimated Effort** : nul.
- **Rejection Reason** : la 2.0.2 ne diffère de la 2.0.1 que par le correctif pour
  three r187.

## Consequences

### Positive
- Les bords sont lisses dans toutes les vues, sauf sous le filtre PS2, comme voulu.
- Les maisons, les étals, la galerie du toit et le taxi-be ont des ombres de contact.
- Le coût mesuré de l'AO est négligeable sur la machine cible.

### Negative
- Le fichier HTML passe de 1 457,64 kB à 1 678,65 kB (gzip : de 448 à 570 kB).
  n8ao en prend environ 140 kB, dont 87 kB de bruit bleu.
- Derrière une vitre qui écrit la profondeur (les vitres latérales du taxi-be), l'AO ne
  se voit pas.

### Neutral
- `postprocessing` 6.39.6 est installé comme dépendance de n8ao, mais il est
  entièrement retiré du bundle (0 octet).
- Revue d'art du 2026-12-10 : le bloom passe à force 0,25, rayon 0,4, seuil 1,0. Avec
  l'AO, l'ancien réglage faisait baver les phares et les vitres éclairées. Les phares
  et la peinture des véhicules ont été corrigés à part (`TaxibeCanvas3D.tsx`,
  `matCarPaint`), sans toucher à cette chaîne.

## Risks
- **Transparences** : la fumée et les particules sans écriture de profondeur prennent
  l'AO de ce qui est derrière elles. L'intensité 2,2 la garde discrète ; si un artefact
  gêne, marquer l'objet ou revoir l'intensité.
- **Montée de three** : la plage de `postprocessing` 6.39.6 est
  `>= 0.168.0 < 0.188.0`. three 0.188 attend une version de `postprocessing` qui
  l'accepte, ou l'option `overrides` de npm.
- **Faux repli** : une longue scène lourde peut couper l'AO. Le joueur la recoche, et le
  repli attend à nouveau 5 s avant de juger.
- **Écart avec le jeu réel** : les mesures viennent d'Edge headless sur une seule
  machine. Il faut mesurer aussi sur un GPU intégré.

## GDD Requirements Addressed

Fondamental, aucune exigence de GDD (mode `minimal` : `design/game-brief.md` ne fixe pas
de budget de rendu). Cette décision sert la mission : un graphisme validé à 9/10 par la
direction artistique.

## Performance Implications
- **CPU** : inchangé ; le parcours de la scène à chaque image est supprimé par
  `autoDetectTransparency = false`.
- **GPU** : +0,35 ms par rendu mesurés (GTX 1060, 1600×900).
- **Memory** : environ 30 Mo de VRAM de plus en 1600×900 (estimation, non mesurée) :
  la cible de rendu de n8ao en RGBA16F avec sa profondeur, ses cibles à demi-résolution
  et les deux cibles du SMAA.
- **Load Time** : +221 kB dans le HTML ; les shaders se compilent à la première image.
- **Network** : aucun ; le jeu reste un seul fichier.

## Migration Plan

C'est fait dans ce changement : `TaxibeCanvas3D.tsx` (chaîne et repli), `App.tsx` (case
du réglage), `src/n8ao.d.ts`, et `package.json` (`n8ao` 2.0.2 et `postprocessing`
6.39.6, versions exactes).

**Rollback plan** : retirer `aoPass` et `smaaPass` de la chaîne. Le `RenderPass` reprend
alors seul le rendu de la scène. Ensuite, `npm uninstall n8ao postprocessing` et
supprimer `src/n8ao.d.ts`.

## Validation Criteria
- `npx tsc --noEmit -p .` est propre et `npm run build` réussit.
- La scène de la phase 3 (carrefour, ruelle, placette, sortie) se joue dans Edge
  headless sans erreur console.
- L'AO active ajoute moins de 2 ms par rendu par rapport à l'AO coupée sur la même vue
  (mesuré : +0,35 ms).
- Les captures de `production/qa/evidence/2026-12-10-phase3/` montrent des bords
  lisses et des ombres de contact.

## Related
- Code : `src/components/TaxibeCanvas3D.tsx` (chaîne de post-traitement, repli,
  `ambientOcclusionRef`), `src/App.tsx` (réglage « Ombres de contact »),
  `src/n8ao.d.ts`.
- Paquets : n8ao 2.0.2 (licence ISC), postprocessing 6.39.6 (licence Zlib).
