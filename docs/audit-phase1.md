# Audit de la phase 1 : état du jeu et rétro-ingénierie

Audit du 2026-12-09, fait avant la phase 2 de la mission « simulateur de vie ». La mission fait du jeu un simulateur de vie et de conduite en taxi-be, dans l'esprit de My Summer Car et avec une identité malgache, en 7 phases. Le document décrit le code du commit `184304f`, et les numéros de ligne cités renvoient à ce commit.

La phase 2 (horloge, jour et nuit, fatigue, sommeil, maison, sauvegarde) a été livrée ensuite. Ce document garde l'état et le plan d'avant cette livraison. Il n'est pas mis à jour au fil des phases.

## En bref

- **Ce qui marche déjà :** le jeu simule bien la conduite et la survie : boîte manuelle, suspension sur 4 roues, lavaka, usure des pièces, faim et soif, mode à pied, trafic qui suit et dépasse, météo. Cinq bancs de test sur six passent entièrement.
- **Ce qui manque :** tout ce qui fait passer le temps (horloge, nuit, fatigue, sommeil, maison) et le monde ouvert.
- **Le plus gros chantier :** le monde ouvert. Chaque ligne est une seule route, un « ruban », et la physique, le décor, le trafic et la marche à pied reposent dessus.
- **My Summer Car (MSC) :** REA ne sait pas extraire ses modèles ni sa logique. Ses mécaniques viennent donc de sources publiques.

## 1. Ce que REA sait faire sur un jeu Unity

- **Version :** rea-agents 7.0.0, avec 274 outils.
- **Ce qui marche :** la lecture des noms de types et de méthodes d'un programme .NET, comme le code C# d'un jeu Unity.
- **Ce qui ne marche pas :** les fichiers de scène Unity (level0 à level3, sharedassets, resources.assets). Sa documentation le dit : « No decryption or SerializedFile object decoding is provided ». REA ne donne donc aucun modèle 3D, aucune texture, aucune animation et aucune logique PlayMaker, l'outil avec lequel MSC programme son comportement.
- **Pas configuré :** Ghidra, IDA et Kuna. Ils ne servent pas pour du code .NET de toute façon.

## 2. My Summer Car

REA ne peut lire que des noms. Le comportement de MSC est dans la logique PlayMaker de ses scènes, qu'il ne lit pas. Le projet s'inspire donc des mécaniques documentées publiquement et ne reprend ni code ni ressource de MSC.

**Ce qui est documenté publiquement :**
- **Six besoins qui montent seuls :** faim, soif, stress, vessie, fatigue, saleté. Chacun monte à son rythme, par cycles d'environ 45 s ([gamepressure](https://www.gamepressure.com/my-summer-car/character-attributes/z1c7c4), [Nexus Mods](https://www.nexusmods.com/mysummercar/mods/310/)).
- **Fatigue :** on ne peut dormir que si l'on est assez fatigué. Trop de fatigue fait s'évanouir, sans tuer ([gamepressure](https://www.gamepressure.com/my-summer-car/character-attributes/z1c7c4)).
- **Sommeil :** seulement dans le lit, sur le canapé ou sur la banquette arrière de la voiture, en maintenant une touche ([gamepressure](https://www.gamepressure.com/my-summer-car/how-to-sleep/z8c7e9)).
- **Données des mods :** les statistiques du joueur et l'usure des pièces sont stockées dans PlayMaker, et les mods les lisent avec MSCLoader ([overtake.gg](https://www.overtake.gg/threads/modloader-modding-getting-wear-values.143307/)).

Le jeu a déjà la faim, la soif, le stress et la vessie, plus l'ivresse. Il manque la fatigue.

## 3. État du projet

**Existant et fonctionnel**
- **Conduite :** boîte manuelle, embrayage, starter, démarreur, calage, température. [driveCheck](../tools/driveCheck.ts) passe 17 vérifications sur 18 (l'échec est détaillé plus bas).
- **Suspension et lavaka :** [lavakaCheck](../tools/lavakaCheck.ts) passe 13 sur 13.
- **Mécanique :** vue moteur, 10 pièces, garages, usure. [maintenanceCheck](../tools/maintenanceCheck.ts) passe 45 sur 45.
- **Survie :** faim, soif, stress, ivresse, vessie, mort. [survivalCheck](../tools/survivalCheck.ts) passe 29 sur 29.
- **Mode à pied :** vue à la première personne avec le corps visible, limitée à 7 m de chaque côté de la route ([onFoot.ts](../src/engine/onFoot.ts), ligne 18).
- **Interactions :** capot (E), épicerie, pompe et garage (F), porte du bus (Entrée), pipi (U), doigt (G), jerrican (6).
- **Trafic :**
  - comportement : distance de sécurité, freinage progressif, dépassements, ralentissement aux lavaka et aux arrêts ;
  - véhicules : tous les types demandés existent déjà, avec 2CV, 4L, taxi-be concurrents, pick-up, scooters et charrettes à zébus ([malagasyVehicles.ts](../src/engine/malagasyVehicles.ts), ligne 31).
- **Le reste :** piétons et ragdoll (10 sur 10), pollution (tout passe), météo à 6 états, argent en ariary, achats.

**Existant mais incomplet**
- **Jour et nuit :** il n'y a que deux réglages fixes au menu, « Coucher de soleil » et « Midi », sans nuit ni horloge. Le réglage est figé à une quarantaine d'endroits dans 7 fichiers. Le changer reconstruit toute la scène ([TaxibeCanvas3D.tsx](../src/components/TaxibeCanvas3D.tsx), ligne 4016).
- **Voyageurs :** les montées, les descentes et le demi-tour au terminus marchent. Mais les voyageurs ne sont qu'un nombre (6 au départ, [TaxibeCanvas3D.tsx](../src/components/TaxibeCanvas3D.tsx), ligne 1227), sans destination ni place. La capacité (18, 15 ou 22 places) et le tarif de la ligne existent.
- **Navigation :** le HUD donne le prochain arrêt, sa distance et la progression sur la ligne. Il n'y a pas de carte. Le panneau « GPS » montre les coordonnées du prochain arrêt en texte et la position réelle de l'appareil.
- **Galerie de toit :** elle est décorative. Le poids du chargement est fixe : 320 kg avec galerie, 120 kg sans ([vehiclePhysics.ts](../src/engine/vehiclePhysics.ts), ligne 506).
- **HUD :** il manque l'heure, la fatigue et la mini-carte. L'argent, les passagers, les places, la destination et l'état du véhicule sont déjà affichés.
- **Trafic la nuit :** seuls les feux stop s'allument, il n'y a pas de phares.

**Existant mais défectueux**
- **Patinage des roues :** [driveCheck](../tools/driveCheck.ts) échoue sur « effort au sol limité par l'adhérence ». Le patinage ne dépasse pas 1 % à 13,6 km/h. L'échec existait avant l'audit.
- **Test manquant :** [onFoot.ts](../src/engine/onFoot.ts) renvoie à un test tools/onFootCheck.ts qui n'existe pas.

**Absent**
- Horloge, nuit, fatigue (bâillements, flou, micro-sommeils, endormissement au volant) et sommeil.
- Maison avec extérieur, intérieur, lit, portes et stationnement.
- Carrefours, réseau de rues et itinéraire libre, pour le joueur comme pour le trafic.
- Mini-carte et calcul d'itinéraire.
- Voyageurs avec une destination et une place.
- Bagages qu'on peut prendre, déplacer, tourner et poser, et coffre.
- Sauvegarde de partie.
- Commande unique pour lancer les tests : les bancs se lancent à la main.

## 4. Le principal obstacle : le ruban

Chaque ligne est une seule route, calculée comme une courbe :
- **Pas de boucle ni de croisement :** la route ne peut pas s'écarter de plus de 56° de son axe ([tanaGeo.ts](../src/engine/tanaGeo.ts), ligne 189).
- **Pas de virage à 90° :** la position du taxi-be est mesurée par rapport à la route. L'écart latéral va jusqu'à 9,6 m, le bord du trottoir ([vehiclePhysics.ts](../src/engine/vehiclePhysics.ts), ligne 1038). L'angle avec la route est bloqué à environ 54° (même fichier, ligne 1035). **On ne peut donc pas tourner dans un carrefour.** Le seul virage complet est le demi-tour automatique au terminus.
- **Tout est placé le long de la route :** le décor, le trafic, les arrêts et les lavaka. Cela représente environ 240 appels dans 10 fichiers.

**Option A, retenue : un réseau de rubans.**
- **Principe :** chaque rue reste un ruban, donc la physique, le décor et le trafic actuels servent tels quels. Chaque rue est placée dans le monde avec sa position et son orientation.
- **Carrefours :** le taxi-be y roule librement le temps de tourner, puis il suit la rue choisie.
- **Limite :** pas de conduite hors route, comme aujourd'hui.
- **Départ :** un carrefour et une rue, puis on étend.

**Option B, écartée : un monde libre.**
- **Avantage :** on peut rouler hors route, dans les rizières ou les terrains.
- **Coût :** il faut réécrire le cœur de la physique, du décor, du trafic et de la marche, donc les 240 appels, avec un gros risque de casser ce qui marche.

## 5. Plan de développement

Chaque phase réutilise l'existant et ajoute le minimum qui marche. Chaque phase est prouvée par un banc de test ou des captures d'écran.

**Phase 2 : temps, fatigue, sommeil, maison**
- **Horloge :** l'heure et le jour, avec une vitesse réglable. Le choix du menu devient l'heure de départ (17 h 30 ou 12 h) : rien n'est retiré.
- **Jour et nuit :** les valeurs figées suivent l'heure à chaque image : lumières, brouillard, ciel, fenêtres ([pbrMaterials.ts](../src/engine/pbrMaterials.ts), ligne 739). La scène n'est plus reconstruite.
- **Nuit :** elle devient vraiment sombre. Les phares du taxi-be existent déjà. Le trafic reçoit des phares en matériaux lumineux plutôt qu'en vraies lampes, pour garder les FPS.
- **Fatigue :** elle s'ajoute à [survival.ts](../src/engine/survival.ts), comme les autres besoins. Les effets montent par paliers : bâillements, flou, direction moins précise, micro-sommeils d'environ une seconde, puis endormissement au volant. La fatigue seule ne tue pas.
- **Sommeil :** maintenir E près du lit, seulement si l'on est assez fatigué. L'écran passe au noir et l'heure avance, ainsi que la faim, la soif et la vessie.
- **Maison :** une maison des Hautes Terres (brique, balcon en bois, toit de tôle) près du départ de la ligne. Elle a un portail, une porte qui s'ouvre et une pièce avec un lit.
  - On se gare au bord de la route, car la physique ne va pas au-delà de 9,6 m.
  - Les murs bloquent le joueur grâce aux collisions existantes ([collision2d.ts](../src/engine/collision2d.ts)).
- **HUD :** l'heure et une jauge de fatigue.
- **Pas prévu :** dormir dans le taxi-be, comme sur la banquette dans MSC. C'est facile à ajouter.

**Phase 3 : monde ouvert, mini-carte, navigation**
- **Monde ouvert :** l'option A, en commençant par un carrefour.
- **Mini-carte :** les rues, le taxi-be, les arrêts, la maison, les garages et les pompes.
- **Itinéraire :** le plus court chemin entre les rues, avec une flèche de direction.

**Phase 4 : voyageurs**
- **Voyageurs individuels :** le compteur devient une liste. Chaque voyageur a une destination, une place et un paiement.
- **Montées et descentes :** chacun descend à son arrêt. On monte jusqu'à la capacité plus 2 strapontins, comme aujourd'hui. Le receveur encaisse le tarif existant.
- **HUD :** les places libres et les prochaines descentes.

**Phase 5 : bagages**
- **Manipulation :** prendre (E), porter, tourner et poser. Les bagages se rangent sur la galerie et à l'arrière, et les collisions empêchent qu'ils se chevauchent.
- **Poids :** le vrai poids remplace la valeur fixe. Sur le toit, il remonte le centre de gravité, ce qui change la suspension, l'accélération, le freinage et le roulis.
- **Pas de Rapier :** il ajouterait environ 2 Mo (estimation) à un fichier de jeu de 1,4 Mo. Les collisions existantes suffisent pour poser des objets.

**Phase 6 : trafic et physique**
- **Carrefours :** le trafic gère la priorité, l'arrêt, le choix de direction et l'insertion. Le suivi et les dépassements actuels restent.
- **Correction :** le patinage des roues.

**Phase 7 : tests et performances**
- **Tests :** une commande qui lance tous les bancs, et le test du mode à pied qui manque.
- **Performances :** la vue rue fait environ 1 100 à 1 360 draw calls et 3,7 à 4 millions de triangles, mesurés dans un navigateur sans écran, donc sans FPS. Le monde ouvert devra n'afficher que les rues proches.

## 6. Décisions prises le 2026-12-09

1. **Monde ouvert :** l'option A, le réseau de rubans.
2. **Durée d'une journée :** une heure de jeu dure 5 minutes réelles, donc une journée de 5 h à 21 h dure environ 1 h 20. Le réglage est `CLOCK.realSecondsPerHour` dans [gameClock.ts](../src/engine/gameClock.ts).
3. **Sauvegarde :** automatique au coucher (heure, jour, argent, besoins, inventaire, pièces, état et position du taxi-be). On reprend avec « Continuer la partie sauvegardée » au menu.
4. **MSC :** le projet s'inspire de ses mécaniques documentées publiquement, sans reprendre ni code ni ressource.

## Limites de l'audit

- Les FPS n'ont pas été mesurés dans un vrai navigateur.
- L'analyse de MSC est volontairement limitée aux sources publiques et à ce que REA sait lire.
- Même avec l'option A, le monde ouvert reste le plus gros chantier.
