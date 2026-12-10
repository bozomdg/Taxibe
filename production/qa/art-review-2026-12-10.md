# Revue de direction artistique : phase 3 (monde ouvert, mini-carte, itinéraire, rendu)

Date : 2026-12-10. Rédigée par la direction artistique (agent art-director) à la demande du coordinateur, pendant que l'utilisateur dort.

Base de jugement : il n'existe pas de bible artistique écrite (`design/` n'en contient pas). Le jugement s'appuie donc sur l'identité visée et sur la cohérence interne des images. L'identité visée : Tana réelle (brique rouge, latérite, pavés, collines, poussière, pollution, marchands), lumière chaude, simulation exigeante. Je n'ai pas joué : seules les captures et les mesures fournies ont été examinées.

## Pièces examinées

- `production/qa/evidence/2026-12-10-phase3/` : captures 01 à 15, plus la 16 (c'est l'ancienne 05, avant la correction du relief).
- Galerie hors dépôt (`shots-galerie2`, dans le scratchpad) : 01-jour-poursuite, 03-jour-drone, 04-pluie-poursuite, 06-brouillard-poursuite, 07-nuit-a-pied-devant-la-maison. Pour la tache des phares : 10-nuit-drone et zoom-drone-tache.
- Rappels des phases précédentes : 2026-12-09-moteur/03-vue-moteur, 2026-12-08-hud/11-arret-a-quai, 2026-12-09-phase2/03-maison-nuit et 05-fatigue-paupieres. Je n'ai ouvert aucun fichier « visages ».
- Mesures de l'IA fournies par le coordinateur (Edge headless, 2 min de jeu).
- Corrections annoncées par le coordinateur après le début de la revue, et prises en compte :
  - relief de la placette (la 05 a été remplacée ; je n'ai pas revu la nouvelle) ;
  - salut « Bonne soirée » de 18 h à 5 h ;
  - message du receveur effacé après 7 s réelles. Il reste sur les captures uniquement parce que l'essai avance image par image ; je ne le compte pas comme un défaut.

## Verdict

| Axe | Note actuelle | Note visée après les corrections de la section 4 |
|---|---|---|
| Graphisme | 7,5 / 10 | 9 |
| Fonctionnalités | 8 / 10 | 9 |
| IA sur la route | 8 / 10 | 9 |

Aucun axe n'atteint 9 aujourd'hui. Aucun ne demande de refonte : ce qui manque, ce sont des réglages, des conditions d'affichage et des valeurs. Le chemin vers 9 tient en une quinzaine de corrections, toutes petites.

## 1. Graphisme : 7,5 / 10

### Ce qui porte l'identité

- **08/09 et galerie 01 : la meilleure image de la série, à garder comme référence.** On y voit la lumière rasante orange et rose, les pavés et les trottoirs de latérite, les sachets dans le caniveau. Il y a aussi les poteaux et les fils, l'étal coloré, les collines bâties au fond et le taxi-be avec sa galerie chargée. C'est Tana, et la lumière est chaude.
- **03/04, la ruelle, est juste.** Maisons de brique à varangue de bois, toits pentus, pavés gris, fils au-dessus de la rue, montée vers la placette : le relief raconte la ville haute.
- **Galerie 04 et 06 : pluie et brouillard au crépuscule réussis.** La perspective atmosphérique est rose-beige, les collines sont en silhouette, les lampadaires allumés. Les météos restent dans la même famille de couleurs : la direction tient.
- **HUD (01 et toutes les autres) : cohérent et bien hiérarchisé.** Panneaux sombres translucides, texte crème, et un accent orange réservé à la ligne, à l'argent et à la consigne. La vitesse est le plus gros chiffre de l'écran, c'est le bon ordre.
- **Ombres de contact (08 contre 09) : écart discret mais réel**, au pied du taxi-be, sous les auvents et sous les étals. C'est le bon dosage pour 0,35 ms : à garder. La plaque arrière s'assombrit un peu en 08 ; c'est l'effet normal d'un post-traitement, négligeable.
- **Phares (12 contre 13) : la correction marche.** Avec l'atténuation au carré de la distance, la tache d'environ 120 px devient un rectangle d'environ 50 px.

### Ce qui fait baisser la note (du plus gênant au moins gênant)

1. **Nuit, pleins phares (15).** La camionnette blanche de devant redevient une tache aveuglante, plus grande qu'en 12. La chaussée proche vire au blanc et le haut du tableau de bord prend un liseré de bloom. Même en codes (13, 14, galerie 10), elle reste un rectangle blanc sans détail : on la lit comme une source de lumière, pas comme un véhicule.
2. **Feux arrière du taxi-be éteints la nuit (12, 13).** En vue de derrière, le joueur voit l'arrière en permanence. Les blocs rouges ont la même teinte qu'en plein jour (08), sans aucun halo. Les feux de recul, eux, s'allument (2026-12-08-hud/11) : le mécanisme existe déjà.
3. **Jacarandas (01, 06, 07).** Chaque arbre est un bloc facetté violet saturé sur un tronc noir ; on le prend pour un champignon ou un rocher. En 01, il occupe le coin haut droit, à hauteur de caméra. C'est le seul élément en « low poly » à faces plates dans un monde texturé PBR : il casse le style à l'endroit même où il devrait signer Tana.
4. **Rétroviseur gauche (10, 11, 14, 15).** C'est un aplat dégradé bleu pâle et beige, identique de jour et de nuit. À 21 h (14, 15), c'est le rectangle le plus clair du cockpit.
5. **Volumes sans texture.** Les panneaux et la boîte gris clair du garage « GARAGE · PIÈCES » (10, 11), la cabane grise au centre droit de 08 et de la galerie 03. À côté des façades texturées, on dirait des maquettes non finies.
6. **Fenêtres (08, galerie 03, galerie 07).** Toutes sont allumées, toutes du même jaune, dès 17:30. Vu du drone, cela fait un damier de cartes jaunes.
7. **Sol au premier plan, à pied (galerie 07, et phase 2, 03-maison-nuit).** Bruit pixelisé à gros grains, très contrasté. À hauteur d'homme, c'est le défaut le plus « technique » de la série.
8. **Répétition.** La même maison est posée en miroir des deux côtés de la ruelle (03, 04). Dans la même image (07), l'enseigne « Quincaillerie » figure sur les deux trottoirs.
9. **Marquage au sol.** La double ligne jaune centrale (01, 06, 07) est un code nord-américain. À Tana, le marquage, quand il existe, est blanc (normes françaises) et souvent effacé ; il n'y en a pas sur les pavés.
10. **Arbres « sucette » (04, galerie 07).** Tronc long et fin, couronne facettée vert sombre. Même remarque de style que pour les jacarandas, en moins visible.
11. **Ruelle et placette vides (03, 04, 05).** Aucun marchand, aucun piéton, pas de linge. Les « marchands » de l'identité sont sur la ligne, pas dans le nouveau quartier.

### Réserve juridique (ne compte pas dans la note)

- **Étoile Mercedes** sur le moyeu du volant (10, 11, 14, 15) et sur la calandre (2026-12-09-moteur/03). C'est une marque déposée : il faudra la remplacer par un emblème générique si le jeu est diffusé. La décision revient à l'utilisateur.

## 2. Fonctionnalités : 8 / 10

### Acquis

- **HUD exigé par la mission : complet et lisible sur toutes les captures.** Il affiche l'heure et le jour, l'argent, les places (« 0/18 places »), le prochain arrêt et sa distance, la consigne d'itinéraire et la mini-carte. On y lit aussi la vitesse, le rapport, le régime, la surface et la pente, l'état du moteur, la faim, la soif, la vessie, la fatigue et la progression du tour.
- **Une profondeur rare pour un jeu web.** Boîte manuelle avec embrayage et starter ; moteur à 10 pièces qui s'usent (moteur/03) ; survie ; sommeil avec sauvegarde et paupières qui tombent (phase 2/05) ; marche à pied ; maison, pompes et garages ; météo ; jour et nuit ; demi-tour automatique ; reprise d'une sauvegarde faite dans la ruelle.
- **Itinéraire.** Le calcul donne un vrai plus court chemin, demi-tours compris. La consigne est lisible et tutoie le joueur comme le fait le receveur. La capture 01 est exemplaire : « À gauche dans 30 m, dans la ruelle », flèche ↖, tracé orange sur la mini-carte.

### Défauts : tous dans la fonction livrée à cette phase

1. **Flèche contraire au texte (06).** La consigne dit « À droite dans 10 m, sur la ligne » et la flèche pointe vers la gauche (←).
   - Cause : la flèche tourne selon la direction du point de manœuvre (`App.tsx` l. 745, `rotate(-nav.angle)`), et non selon la manœuvre elle-même. À 10 m du carrefour, ce point, qui est sur l'axe de la ligne, se trouve à gauche du cap.
   - Même origine en 04 : « Tu es arrivé » avec une flèche ↑.
2. **Destination jamais effacée (07).** Après « Tu es arrivé », la consigne devient « Demi-tour au terminus dans 1,5 km », « vers Placette de la ruelle ». L'itinéraire renvoie le joueur vers la placette en passant par le terminus.
3. **Progression de ligne instable dans la ruelle (03 contre 04).**
   - En 03, à l'entrée de la ruelle : la carte passe à « 67 Ha Nord (Terminus) 1512 m », le compteur à 9769 / 11281 m, et la barre orange est presque pleine.
   - En 04, tout revient à « Ampefiloha 149 m » et 1507 m.
   - Le sens de marche est déduit du cap ; il bascule quand la caisse est perpendiculaire à la ligne.
4. **Sous-titre tronqué (01 à 07).** On lit « vers Placette de la ruelle · N :… » ; la fin (« N : changer ») est coupée par `max-w-[210px]` (`App.tsx` l. 741) et par `truncate` (l. 752).
5. **Consignes de démarrage contradictoires (galerie 01, 04, 06).**
   - L'aide orange dit « maintiens X + C puis I » (`App.tsx` l. 77).
   - Le receveur dit « maintiens C (starter) et I (démarreur) » (`TaxibeCanvas3D.tsx` l. 1471).
   - Une troisième variante existe (l. 1982).
   - Pendant les 7 s du message du receveur, le joueur lit deux procédures différentes.
6. **Aides du volant affichées à pied (galerie 07, phase 2).** L'aide « Moteur froid : maintiens X + C puis I » et le panneau de conduite restent à l'écran pendant la marche.

### Souhaits

- **Mini-carte (02, 04).** La ruelle (environ 40 m) n'y fait qu'une quinzaine de pixels, et la placette se lit mal. Proposition : zoom ×2 sous 15 km/h ou dès qu'on quitte la ligne, et placette dessinée en disque plein crème.
- **Nom d'arrêt tronqué** (« Ampefiloha (RNM & Immeuble … ») : autoriser deux lignes ou une forme courte.
- **Guillemet fermant orphelin** (galerie 01) : mettre des espaces fines insécables à l'intérieur des « … ».
- **Orthographe** : « taxibe » (l. 1471) et « taxi-be » (l. 1626) cohabitent ; choisir une forme.

## 3. IA sur la route : 8 / 10

### Acquis (mesures fournies)

- **Sûreté.** 0 face-à-face à moins de 15 m dans la même voie, 0 sortie de chaussée, 0 superposition avec le taxi-be, 0 choc payé, aucun véhicule bloqué plus de 8 s.
- **Comportement lisible.** Derrière le taxi-be arrêté, la voiture :
  - freine progressivement (31 → 13 → 7 → 0 km/h) et s'arrête à 8 m centre à centre ;
  - met le clignotant et attend que la voie d'en face soit libre ;
  - double à environ 17 km/h et se rabat 20 m devant.
  Quand une voiture arrive en face, elle abandonne puis reprend 6 s plus tard. C'est exactement ce qu'un joueur doit pouvoir anticiper.
- **Volume.** Sur 2 min : 14 dépassements, 12 rabattements terminés, 1 renoncement. Le trafic vit sans s'emmêler.
- **À l'image.** En 07, le taxi-be d'en face reste dans sa voie ; en 13, la voiture de devant a ses phares allumés la nuit. Rien d'aberrant sur aucune capture.

### Ce qui manque pour atteindre 9

1. **Le carrefour de la ruelle n'est pas couvert par la mesure.** On ne sait pas comment le trafic réagit quand le taxi-be sort de la ruelle : cède-t-il, freine-t-il, s'arrête-t-il sur le carrefour ? C'est la nouveauté de la phase : il faut une mesure et une capture.
2. **Les 3 échantillons à moins de 1 m** sont mesurés avec une longueur de 4,5 m pour tous les véhicules, scooters compris. Ce peuvent être de faux positifs ou de vrais frôlements : il faut les re-mesurer avec les vraies boîtes orientées.
3. **Comportement uniforme et poli.** Mêmes réglages pour tous, pas de klaxon, rabattement large (20 m), marge de dépassement prudente (70 m + 3,5 s × v, soit environ 100 m à 30 km/h). C'est sûr, mais ce n'est pas encore Tana.
4. **Pluie et nuit non mesurées.** Rien n'indique que les distances de sécurité s'allongent sous la pluie, alors que les captures 01 à 07 sont toutes sous la pluie.
5. **Les 13 clignotants comptés ne se voient sur aucune capture.** Une capture d'un véhicule de l'IA qui clignote au moment de déboîter suffit à le prouver.

## 4. Corrections classées par gain (chacune petite, sans refonte)

| # | Où, à l'écran | Quoi changer | Axe |
|---|---|---|---|
| 1 | Boîte de consigne (06, 04, 05) | Choisir l'icône d'après `nav.kind` (exposer `kind` et `dist` dans la télémétrie) :<br>• à plus de 150 m : flèche ↑ ;<br>• virage à gauche : −90° ; à droite : +90° ;<br>• demi-tour : pictogramme demi-tour ;<br>• arrivée : drapeau ou coche.<br>L'angle ne sert plus à l'icône. `App.tsx` l. 742-748. | Fonctionnalités |
| 2 | Boîte de consigne (07) | Effacer la destination quand `kind === 'arrive'` et `dist < 15` depuis 3 s : `navIndex = -1`, `nav = null`, message « Itinéraire terminé. ». À placer là où `navTimer` est géré dans `TaxibeCanvas3D.tsx`. | Fonctionnalités |
| 3 | Carte « Prochain arrêt » et barre de progression (03) | Hors de la ligne (`curStreet !== 0`), geler l'abscisse et le sens de la ligne à leur valeur d'entrée au carrefour. À la sortie, prendre le sens donné par la manœuvre (gauche ou droite et côté de la ruelle, comme `planRoute` le fait déjà, `streets.ts` l. 427-429), pas le cap. | Fonctionnalités |
| 4 | Nuit : pleins phares (15) et codes (13, 14) | • Pleins phares : intensité au plus 1,3 × celle des codes, cône plus étroit (−30 %), portée plus longue (×1,6), au lieu d'une simple hausse d'intensité.<br>• Bloom : relever le seuil pour qu'une carrosserie blanche éclairée à 25 m ne le franchisse plus, force −30 %.<br>• Carrosseries blanches : si elles sont à #FFFFFF, plafonner leur albédo vers #E0E0E0.<br>Critère de réussite : en 15, on doit lire le hayon et les feux de la camionnette. | Graphisme |
| 5 | Arrière du taxi-be la nuit (12, 13) | Allumer les feux arrière dès que les phares sont allumés : émissif rouge #FF2A12, intensité ≈ 2, ≈ 5 au freinage, petit halo (≈ 30 % de celui des lampadaires). Réutiliser la commande des feux de recul. | Graphisme |
| 6 | Jacarandas (01, 06, 07) | • Couronne en lavande-bleu moins saturé (≈ #9A8BD3) ; la teinte actuelle est proche du #8A5CF5 de la palette de données (`madagascarData.ts` l. 404).<br>• ±8 % de teinte et de valeur par instance.<br>• Couronne en 3 ou 4 lobes décalés au lieu d'un seul bloc.<br>• Un disque de pétales violets au sol sous chaque arbre (opacité ≈ 0,5) : c'est l'image de Tana en novembre.<br>• Troncs à 3 m au moins du bord de chaussée, pour que la caméra ne traverse plus la couronne.<br>Fichiers : `tanaCity.ts` `buildJacarandaTemplates` (l. 460), `malagasyWorld.ts` `createJacarandaTree` (l. 1017). | Graphisme |
| 7 | Rétroviseur gauche (10, 11, 14, 15) | Multiplier sa couleur par le facteur de jour déjà calculé pour le ciel (`applyDaylight`), ou en faire un matériau métallique éclairé (metalness 1, rugosité 0,1) sur l'environnement de la scène. Critère : il doit être noir-bleu à 21 h. | Graphisme |
| 8 | Aide en bas à droite et message du receveur (galerie 01, 07) | Une seule procédure de démarrage, la même dans `App.tsx` l. 77 et dans `TaxibeCanvas3D.tsx` l. 1471 et 1982. Masquer l'aide « Moteur froid » et le panneau de conduite quand on est à pied. | Fonctionnalités |
| 9 | Sous-titre de la consigne (01 à 07) | Passer `max-w-[210px]` à `max-w-[280px]`, ou mettre « N : changer » sur sa propre ligne. `App.tsx` l. 741 et 752. | Fonctionnalités |
| 10 | Fenêtres (08, galerie 03) | Allumage par fenêtre ou par instance, selon un hachage :<br>• 35 à 55 % des fenêtres allumées la nuit ;<br>• allumage étalé sur environ 40 min de jeu après le coucher du soleil ;<br>• teinte entre #FFC46B et #FFE3A8.<br>Dans `applyDaylight` (vitrines). | Graphisme |
| 11 | Garage et cabanes grises (10, 11, 08) | Leur appliquer un matériau existant de `pbrMaterials.ts` (enduit sali ou tôle peinte), avec la bande de salissure au pied déjà utilisée sur les façades. | Graphisme |
| 12 | Sol à pied (galerie 07) | Vérifier le filtrage de la texture de terre : pas de `NearestFilter` en dehors du filtre PS2 optionnel, anisotropie 8, contraste du bruit divisé par deux. | Graphisme |
| 13 | Ligne centrale (01, 06, 07) | Blanc cassé #E8E2D0 à 70 % d'opacité, une seule ligne, tirets de 3 m espacés de 7 m. Rien sur les pavés ni dans la ruelle. | Graphisme |
| 14 | IA : carrefour de la ruelle | Ajouter au banc un passage du taxi-be qui sort de la ruelle en pleine circulation, et mesurer les arrêts, les cédez-le-passage et les véhicules arrêtés sur le carrefour, avec une capture. Re-mesurer les contacts à moins de 1 m avec les vraies boîtes orientées. | IA |
| 15 | IA : caractère des conducteurs | • Au spawn, varier par conducteur : temps inter-véhicules 1,0 à 1,8 s, vitesse désirée ±15 %, accélération 1,0 à 2,0 m/s².<br>• Coup de klaxon court (0,3 s) d'un véhicule arrêté derrière le taxi-be depuis plus de 3 s, au plus un toutes les 8 s.<br>• Sous la pluie : temps inter-véhicules ×1,3, vitesse désirée ×0,85.<br>• Rabattement à 10-12 m pour les scooters et les taxi-be. | IA |

Effet attendu sur les notes :
- corrections 1 à 3, 8 et 9 : les fonctionnalités passent à 9 ;
- corrections 4 à 7, puis 10 à 13 : le graphisme passe à 9 ;
- corrections 14 et 15 : l'IA passe à 9.

## 5. Bugs visibles pour un joueur, et simples souhaits

### Bugs : le joueur les voit et peut être induit en erreur

| Gravité | Défaut | Preuve |
|---|---|---|
| Bloquant | Flèche vers la gauche avec « À droite » | 06 |
| Bloquant | Destination non effacée : renvoi vers la placette par le terminus | 07 |
| Bloquant | Prochain arrêt et progression qui basculent sur le trajet retour dans la ruelle | 03 contre 04 |
| Bloquant | Véhicule blanc entièrement cramé en pleins phares | 15 |
| Majeur | Feux arrière du taxi-be éteints la nuit | 12, 13 |
| Majeur | Rétroviseur clair en pleine nuit | 14, 15 |
| Majeur | Deux procédures de démarrage affichées en même temps | galerie 01, 04, 06 |
| Mineur | Aide « Moteur froid » et panneau de conduite affichés à pied | galerie 07, phase 2/03 |
| Mineur | Sous-titre de consigne tronqué (« N :… ») | 01 à 07 |
| Mineur | « Tu es arrivé » avec une flèche ↑ | 04 |
| Mineur | Sol pixelisé au premier plan, à pied | galerie 07 |

### Souhaits : identité et finition, pas des bugs

- **Végétation** : jacarandas (style, couleur, pétales au sol) et arbres « sucette ».
- **Fenêtres et volumes** : fenêtres allumées au hasard, volumes gris texturés.
- **Variantes de maisons dans la ruelle** : teinte de brique ±6 % ; un quart des maisons en enduit chaulé ou ocre ; volets bleus (#2F5D8A) ou verts (#3E6B4A).
- **Enseignes** : les tirer d'une liste de 8 à 10 (épicerie, hotely, pharmacie, coiffure, transfert d'argent mobile…).
- **Vie dans la ruelle** : un étal et deux ou trois marchands sur la placette, un fil à linge.
- **Marquage au sol** : blanc, ou absent.
- **Mini-carte et carte d'arrêt** : mini-carte zoomée hors de la ligne, noms d'arrêt sur deux lignes.
- **Ville vue du drone (galerie 03)** : la densifier, ou peindre les bas-fonds plats en rizières (carrés verts et eau, diguettes).
- **Pluie en vue de derrière (01, 03 à 07)** : traits plus fins et plus transparents (opacité ≈ 0,3), teintés par le ciel.
- **IA plus « Tana »** : voir la correction 15.

## 6. Réserves

- **Logo Mercedes** sur le volant et la calandre : marque déposée, à remplacer avant toute diffusion publique. Décision de l'utilisateur.
- **Placette.** Selon le coordinateur, le relief est corrigé : les maisons reposent sur la latérite et le terrain est borné à 0,3 m au-dessus de la plaine. Je n'ai pas revu la nouvelle 05 ; l'ancienne (16) montrait bien des maisons « inondées » par la plaine.
- **IA.** Ni le carrefour, ni la pluie, ni la nuit ne sont mesurés, et les 3 contacts à moins de 1 m ne sont pas tranchés.
- **Limites de la revue.** Elle porte sur des captures fixes, sans avoir joué. La fluidité, la lisibilité en mouvement, le son et la sensation de conduite ne sont pas jugés.

## Revue 2

Pièces : `production/qa/evidence/2026-12-10-phase3/revue-2/`, captures 01 à 10. S'y ajoutent les corrections et les mesures transmises par le coordinateur (Edge headless, build du 2026-12-10, aucune erreur console).

### Notes

| Axe | Revue 1 | Revue 2 | 9/10 atteint ? |
|---|---|---|---|
| Graphisme | 7,5 | 8,5 | **Non** : il manque la colline de 05 (voir plus bas) |
| Fonctionnalités | 8 | 9 | **Oui** |
| IA sur la route | 8 | 9 | **Oui** |

**Verdict : 9/10 atteint sur deux axes sur trois.** Le graphisme passe à 9 dès que la colline de 05 est corrigée. La couleur des feux arrière est à corriger en même temps (mineur).

### Corrections vérifiées sur les images

- **Consigne (01)** : « À gauche dans 30 m, dans la ruelle » s'affiche avec une flèche vers la gauche. Le sous-titre est complet (« vers Placette de la ruelle · N : changer »).
- **Progression dans la ruelle (02, 04)** : la progression reste à 1511 m et la carte affiche « Ampefiloha 145 m » ; plus de bascule.
- **Après le demi-tour (03)** : le message « Demi-tour par la ruelle, cap sur 67 Ha Nord (Terminus) » s'affiche, avec le terminus à 1 472 m. La consigne n'est plus active : la destination est bien effacée.
- **Nuit en codes (06)** : la camionnette se lit (caisse, vitres sombres) ; nos feux arrière sont allumés ; « Bonne soirée » s'affiche à 21:07.
- **Nuit en pleins phares (07)** : la camionnette est claire mais garde sa forme et ses vitres ; ce n'est plus une tache. Le rétroviseur gauche est sombre.
- **À pied (08)** : le bloc de conduite et l'aide « Moteur froid » sont masqués, le sol est fin et les fenêtres s'allument en décalé.
- **09, 10** :
  - une seule procédure de démarrage (« X et C, puis I »), identique chez le receveur et dans l'aide ;
  - cabane en tôle ;
  - la peinture reste juste au crépuscule.
- **Marquage (01 à 04)** : ligne centrale en tirets blancs.
- **Jacarandas (02, 03, 04)** : lavande, en lobes, avec un tapis de pétales au sol.

### Point soumis : la colline brune de 05

**Oui, c'est un défaut. Gravité : majeur.** Elle occupe le quart haut droit de l'image, le seul de la série où le ciel est mangé par une masse unie.

Ce qui ne va pas :
- C'est une surface lisse, brune et uniforme, sans texture, sans herbe, sans maison ni arbre.
- Sa pente est très raide et elle s'élève juste derrière la première rangée de maisons, si bien qu'elle se lit comme une bâche ou un mur, pas comme une colline.
- Les autres collines de la ligne (09, 10) sont bâties et texturées ; celle-ci tranche avec elles.

Corrections, au choix et toutes petites :
1. Lui appliquer le matériau de terrain des autres collines (latérite et herbe) avec une variation de teinte.
2. Y semer les maisons et les arbres instanciés comme sur les autres pentes.
3. Si elle n'est qu'un fond, réduire sa pente ou la reculer d'au moins 150 m pour qu'elle passe dans la brume.

Critère de réussite : en 05, le ciel doit redevenir visible au-dessus des toits de droite, ou la pente doit être couverte de bâti comme en 10.

### Défauts restants, classés

**Bloquant**
- Aucun.

**Majeur**
- Colline brune lisse et trop proche (05) : voir ci-dessus.

**Mineur**
- Feux arrière orange plutôt que rouges (06). On peut les confondre avec des clignotants. Viser un rouge #FF2A12.
- Jacarandas encore facettés de près : en 01, la couronne remplit le coin haut droit à hauteur de caméra. Couleur et pétales sont justes ; reculer les troncs ou réduire la couronne de 20 % près de la chaussée.
- Fenêtres toutes allumées à 17:33 (10). L'allumage en décalé se voit à 21 h (08), pas au crépuscule : faire démarrer le décalage au coucher du soleil.
- À pied (08), la ligne « Moteur coupé · Manuelle » et le bouton « Klaxon » restent affichés.
- Enseigne « Quincaillerie » répétée sur les deux trottoirs (03).
- Pluie en vue de derrière (04) : traits épais et opaques.

**Pour l'IA**
- Il reste un face-à-face lent lors d'un renoncement de dépassement (les deux freinent, 4,4 m au minimum). C'est plausible à Tana ; pas un défaut à corriger.
- L'optique du clignotant ne se lit pas en 05. Les mesures montrent que le clignotant est actif. Une capture prise dans la phase allumée suffira comme preuve ; ce n'est pas un défaut de comportement.

**Souhaits maintenus** (ne comptent pas dans la note)
- Conducteurs aux réglages variés, et klaxon quand ils sont bloqués derrière le taxi-be.
- Marchands sur la placette.
- Rizières dans les bas-fonds.

### Justification des notes

- **Fonctionnalités : 9.** Les quatre défauts de la fonction livrée sont corrigés et visibles comme tels : la flèche, l'effacement de la destination, la progression gelée, le sous-titre. S'y ajoutent la procédure de démarrage unique et le bloc de conduite masqué à pied. Ce qui reste est cosmétique.
- **IA : 9.**
  - Le carrefour de la ruelle est désormais mesuré : 4,25 m d'écart minimal par temps sec, 5,01 m sous la pluie, 4,0 m entre voitures.
  - Les contacts ont été re-mesurés avec les vraies boîtes orientées : 0 contact, 1,9 m au minimum sur 2 min.
  - Un vrai défaut a été trouvé et corrigé : l'accrochage au renoncement de dépassement.
  - Le rabattement est visible à l'image (05).
  - Il manque surtout du caractère (souhait), pas de la justesse.
- **Graphisme : 8,5.** Les quatre défauts majeurs de la revue 1 sont réglés : la nuit, les feux, le rétroviseur, les volumes gris. Les deux identitaires aussi : le jacaranda et le marquage. La colline de 05 est le seul défaut majeur nouveau ; les feux orange et les fenêtres du crépuscule sont mineurs.

### Réserves maintenues

- Étoile Mercedes sur le volant (07) et sur la calandre : marque déposée, à trancher par l'utilisateur avant toute diffusion.
- La nouvelle capture de la placette après correction du relief ne fait pas partie de ce lot : je ne l'ai pas revue.

## Revue 3

J'ai examiné deux nouvelles captures du dossier `revue-2/` : `11-colline-corrigee.png` et `12-nuit-feux-arriere-rouges.png`.

- **Colline (11, même endroit et même instant que 05) : défaut corrigé.**
  - La masse brune a disparu et le ciel est dégagé au-dessus des toits de droite.
  - Les collines du fond sont bâties et arborées, à la même échelle que celles de 09 et 10.
  - Le placement des collines (pied à 89 m au moins de la route) supprime la cause, pas seulement ce point de vue.
- **Feux arrière (12) : défaut corrigé.** Les deux veilleuses se lisent rouges et non plus orange ; on ne les confond plus avec des clignotants. L'intensité de 1,2 suffit sans créer de halo.
- **À pied** : le bouton Klaxon est masqué. Garder la ligne des voyants est un bon choix : l'état du moteur sert quand on le laisse tourner.

**Note du graphisme : 9/10. Verdict : 9/10 atteint sur les trois axes** (graphisme 9, fonctionnalités 9, IA sur la route 9).

Mineurs restants, qui n'empêchent pas le 9 : jacaranda facetté de près, fenêtres toutes allumées à 17 h 33, enseigne en double, pluie en traits épais. Ce sont les premiers candidats pour une passe de finition.

Réserve maintenue : l'étoile Mercedes sur le volant et la calandre, à trancher par l'utilisateur avant toute diffusion.
