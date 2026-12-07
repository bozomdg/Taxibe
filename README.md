# Taxibe Madagascar — Simulation 3D solo & multijoueur

Simulation de conduite d'un taxibe (bus-taxi malgache) dans Antananarivo, avec moteur Three.js
et mode multijoueur peer-to-peer via WebRTC.

## Lancer en local

```bash
npm install
npm run dev
```

Accède au jeu sur :

- **Même machine** : http://127.0.0.1:5173
- **Autre appareil sur le même Wi-Fi** : http://`<ton-IP-LAN>`:5173
  (récupère l'IP avec `ipconfig` sous Windows ; autorise le port 5173 dans le pare-feu Windows si Windows te le demande au premier lancement)

## Les lignes

| Ligne | Trajet | Longueur | Billet |
|---|---|---|---|
| **119** | 67 Ha Nord ↔ lac Anosy ↔ Ankatso | 11,3 km | 600 Ar |
| **194** | Mahamasina ↔ Andohalo ↔ Ankatso | 3,4 km | 600 Ar |
| **D** | Soarano ↔ Talatamaty ↔ aéroport d'Ivato | 17,9 km | 1 000 Ar |
| **RN7** | Tana ↔ Antsirabe, en raccourci | 2,4 km | 1 000 Ar |

Les lignes 119, 194 et D suivent les vraies rues : le tracé GPS est dans `src/engine/tanaGeo.ts`, les arrêts dans `src/data/madagascarData.ts`.

## Commandes

| | Clavier | Manette (PlayStation, ou mêmes places sur Xbox) |
|---|---|---|
| Tourner | ← → ou Q D | Stick gauche |
| Accélérer | ↑ ou Z | R2, dosé |
| Freiner, puis marche arrière à l'arrêt | ↓ ou S | L2, dosé |
| Monter, descendre un rapport | boîte automatique | ✕, ○ |
| Klaxon | Espace ou H | □ |
| Caméra | bouton à l'écran | △ |
| Bière, cigarette, toka gasy | 1, 3, 2 | ←, ↑, → |
| Frein à main | Maj ou B | – |

Branche la manette et appuie sur une de ses touches : le navigateur ne la montre qu'après. La boîte est automatique tant qu'on ne touche pas à ✕ ou ○. Ensuite, on passe les rapports soi-même et un « M » s'affiche devant le rapport. ○ en 1re ou à l'arrêt la rend automatique.

## Règles du jeu

Elles sont les mêmes en solo et à plusieurs.

- **Recette :** chaque passager qui monte paie son billet. Repartir avant la fin de l'arrêt annule la montée.
- **Accidents :** on peut rouler sur le trottoir et renverser les gens. La facture monte avec la vitesse : 29 000 Ar pour une personne touchée à 40 km/h, 59 000 Ar à 60 km/h. Une voiture cognée ne se paie que si on est en tort.
- **Dette :** ce que la caisse ne peut pas payer devient une dette. La moitié de la recette la rembourse, et elle grossit de 5 % à chaque terminus. Au-delà de 150 000 Ar, toute la recette est saisie. L'onglet « Dette » du garage permet de rembourser, ou d'emprunter 20 000 Ar tant que la dette, prêt compris, ne dépasse pas 60 000 Ar.
- **Police :** elle fouille et laisse repartir sans rien prendre si tout est en règle. Amendes : 20 000 Ar si on est ivre, 15 000 Ar après un accident grave, 30 000 Ar de plus si on a fui et qu'elle nous rattrape. On lui échappe en la semant ou en tenant une minute.
- **Gasoil :** le plein coûte 6 000 Ar, aux stations du bord de route.

## Mode multijoueur (jusqu'à 8 joueurs par partie)

- **Même Wi-Fi (`npm run dev`)** : le serveur qui envoie la page relaie aussi la partie. Si la page s'ouvre, le multijoueur passe, même sans internet.
- **Version publiée** : chacun chez soi, sur n'importe quel réseau. Les navigateurs se relient directement (WebRTC via [PeerJS](https://peerjs.com/), mise en relation par le broker public `0.peerjs.com`). Si c'est impossible (données mobiles, box fermée), les messages passent au bout de 7 s par un serveur public, chiffrés avec le code de la partie.
- **Limite du secours** : c'est le serveur MQTT de test de HiveMQ, gratuit et sans garantie. Pour ouvrir le jeu à beaucoup de monde, prendre un relais TURN à soi et l'ajouter aux `iceServers` de `peerClient.ts`.
- **Topologie** : étoile hôte-autoritaire. Le joueur qui crée la partie est l'hôte, les autres se connectent à lui.

### Flux de jeu

1. Un joueur clique **« Créer une partie »**, puis **« Copier le lien »**, et envoie ce lien aux autres.
2. Les autres ouvrent le lien : le code est déjà rempli, il reste à cliquer **« Rejoindre »**. On peut aussi coller le lien ou taper le code à 6 caractères dans « Rejoindre une partie ».
3. L'hôte clique **« Démarrer la course »** → tout le monde entre dans la simulation en même temps.
4. Le lien marche encore après le départ : le retardataire, ou celui qui a perdu le réseau, entre dans la partie en cours.
5. Tout le monde voit la même rue : mêmes voitures, mêmes piétons, et les arrêts, les accidents et les poursuites des autres. Un passager monte dans le premier taxibe arrivé.
6. Klaxon, chat et quitter sont dans le panel **« Multi »** en haut à droite.

### Possibilités multijoueur

| Possibilité | Comment ? |
|---|---|
| **Même machine (deux fenêtres)** | Ouvre l'URL dans 2 onglets ou 2 fenêtres (incognito pour l'une) |
| **Même Wi-Fi / hotspot** | `npm run dev` puis partage ton `http://<IP-LAN>:5173` (à 8, préfère une box : un partage de connexion limite le nombre d'appareils) |
| **Depuis internet, dev temporaire** | Tunnel Cloudflare : `cloudflared tunnel --url http://127.0.0.1:5173` |
| **Depuis internet, dev temporaire (bis)** | Tunnel ngrok : `ngrok http 5173` |
| **Déploiement permanent GitHub Pages** | `git push` sur `main` → le workflow déploie automatiquement sur `https://<user>.github.io/Taxibe/` |
| **Déploiement permanent drag-and-drop** | `npm run build` puis dépose `dist/index.html` sur [Netlify Drop](https://app.netlify.com/drop), Vercel, Cloudflare Pages, etc. |

## Autoradio Spotify

En bas à droite (écran d'ordinateur) : le lecteur officiel de Spotify, avec une playlist malgache au départ. Colle le lien d'une autre playlist et clique « Mettre » : elle est retenue. Replier la radio ne coupe pas la musique. Sans être connecté à [open.spotify.com](https://open.spotify.com) dans le même navigateur, Spotify ne joue que des extraits.

## Carte réelle de Tana (bêta)

Bouton **« Carte réelle de Tana »** dans le menu : conduite libre dans le vrai Centre-ville (Analakely · Anosy · Mahamasina), sur environ 2 × 2,3 km. On y trouve les rues, les bâtiments, le lac Anosy, les parcs et la voie ferrée issus d'OpenStreetMap, plus le relief réel (SRTM 30 m).

- **Commandes :** ZQSD/WASD ou flèches pour conduire, `Maj`/`X` pour le frein à main, `R` pour revenir sur la route, `M` pour la carte (un clic dessus y téléporte le bus), `C` pour la caméra, `H` pour le klaxon.
- **Google Maps :** les liens « Google Maps » et « Street View » du HUD ouvrent la position exacte du bus, pour comparer. Les données de la carte elles-mêmes viennent d'OpenStreetMap, car les conditions de Google Maps interdisent d'en extraire les données.
- **Régénérer un secteur :** `node scripts/fetch-osm-sector.mjs centre-ville` réécrit `src/data/sectors/centre-ville.json`. Les réponses brutes des API sont mises en cache dans `node_modules/.cache/taxibe-sectors/` ; ajoutez `--refresh` pour retélécharger.
- **Ajouter un secteur :**
  1. Ajoutez une entrée (bbox + point de départ) dans `SECTORS` de `scripts/fetch-osm-sector.mjs` et lancez le script.
  2. Déclarez le secteur dans `src/engine/realMap/sectors.ts`.
- **Limites v1 :** tunnels fermés (Ambohidahy, Ambanidia), pas encore de trafic ni de passagers. La hauteur des bâtiments est estimée quand OSM ne la donne pas.
- **Attribution :** © contributeurs OpenStreetMap (ODbL) ; relief SRTM (NASA) via OpenTopoData.

## Déployer sur GitHub Pages (automatique au push)

Le fichier `.github/workflows/deploy.yml` déploie ton site dès que tu pousses sur `main`.

**Une seule config manuelle à faire** (une fois seulement), dans les paramètres du dépôt GitHub :

1. Va dans **Settings → Pages**.
2. Sous **Source**, choisis **« GitHub Actions »**.
3. Pousse ton code :
   ```bash
   git add .
   git commit -m "Ajout du multijoueur WebRTC"
   git push
   ```
4. L'onglet **Actions** du dépôt montrera le build en cours. Une fois terminé, le jeu est en ligne sur `https://<ton-user>.github.io/Taxibe/`.

## Architecture technique

### Stack
- React 19 + Vite 7
- TypeScript strict
- Three.js (WebGL) pour le monde 3D
- Tailwind CSS v4 pour l'UI
- `vite-plugin-singlefile` → bundle en un seul fichier HTML (~0,7 Mo gzippé)
- PeerJS 1.5 (WebRTC DataChannel) pour le multijoueur

### Protocole réseau
- **Snapshots à 10 Hz** : position, cap, vitesse et freinage du taxibe, son modèle et sa peinture, ses passagers, la montée en cours, la poursuite de police et les gens qu'il a renversés
- **Monde partagé** : chaque voiture et chaque passage piéton obéit au joueur le plus proche, qui envoie son état ; les passants suivent l'horloge de l'hôte
- **Interpolation exponentielle** côté réception + extrapolation linéaire bornée à 400 ms
- **Fanout en étoile** : clients → hôte → tous les autres
- **Rate limit** : 4 événements/s/joueur côté hôte (klaxon, chat)
- **Sanitation** : pseudo tronqué à 16 caractères, chat à 160
- **Protocole versionné** (`PROTOCOL_VERSION` dans `src/net/protocol.ts`) : un joueur resté sur une ancienne version est refusé, il doit recharger la page

### Fichiers clés
```
src/
  net/
    protocol.ts        # types de messages, constantes, helpers
    peerClient.ts      # session de jeu (hôte, invités)
    lan.ts             # relais par le serveur de dev, même Wi-Fi
    relay.ts           # secours de la version publiée, par un serveur public, chiffré
    useSession.ts      # hook React
  components/
    MultiplayerMenu.tsx # menu principal + lobby + panel en jeu
    TaxibeCanvas3D.tsx  # scène Three.js et boucle de jeu
  engine/
    ghostTaxibe.ts     # taxibe des autres joueurs
    traffic.ts         # conduite des voitures, seules ou suivies à distance
    boarding.ts        # montée et descente des passagers
    roadEvents.ts      # chocs, factures, amendes, poursuites
    wallet.ts          # caisse, dette, atelier
```

## Dépannage multijoueur

Ouvre la console navigateur (**F12 → onglet Console**) : le client réseau affiche des logs orange `[taxibe-net]` pour chaque étape (connexion broker, canal de données ouvert, erreurs).

| Symptôme | Cause probable | Remède |
|---|---|---|
| « Serveur de jeu injoignable » | Pas d'internet, ou les deux serveurs publics en panne | Vérifier la connexion internet, réessayer plus tard |
| « Partie introuvable pour l'instant, nouvel essai… » | L'hôte est sorti un instant de la page, ou le code est faux | Attendre : on entre dès que l'hôte revient, pendant 30 s |
| « L'hôte ne répond pas » | Faute de frappe, ou l'hôte a quitté | Demander un nouveau lien, l'hôte doit garder la page ouverte |
| « Hôte déconnecté » | L'hôte a fermé son onglet ou perdu internet | S'il est revenu, cliquer « Rejoindre » ; sinon, créer une nouvelle partie |
| Les autres taxibe ont un peu de retard | La partie passe par le serveur de secours (environ une demi-seconde) | Se mettre sur le même Wi-Fi, ou changer de connexion |
| Impossible d'accéder depuis le téléphone | Pare-feu Windows | PowerShell admin : `New-NetFirewallRule -DisplayName "Vite 5173" -Direction Inbound -LocalPort 5173 -Protocol TCP -Action Allow` |
