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

## Mode multijoueur (jusqu'à 8 joueurs par partie)

- **Technologie** : WebRTC pair-à-pair via [PeerJS](https://peerjs.com/).
- **Signalisation** : broker public gratuit `0.peerjs.com`. **Aucun serveur de jeu à héberger**.
- **Topologie** : étoile hôte-autoritaire. Le joueur qui crée la partie est l'hôte, les autres se connectent à lui.

### Flux de jeu

1. Un joueur clique **« Créer une partie »** → un **code à 6 caractères** est généré.
2. Il partage le code aux autres joueurs.
3. Les autres cliquent **« Rejoindre »**, saisissent le code, attendent dans le lobby.
4. L'hôte clique **« Démarrer la course »** → tout le monde entre dans la simulation en même temps.
5. Chacun voit les autres taxibes en temps réel avec leur pseudo flottant.
6. Klaxon, chat et quitter sont dans le panel **« Multi »** en haut à droite.

### Possibilités multijoueur

| Possibilité | Comment ? |
|---|---|
| **Même machine (deux fenêtres)** | Ouvre l'URL dans 2 onglets ou 2 fenêtres (incognito pour l'une) |
| **Même Wi-Fi / hotspot** | `npm run dev` puis partage ton `http://<IP-LAN>:5173` |
| **Depuis internet, dev temporaire** | Tunnel Cloudflare : `cloudflared tunnel --url http://127.0.0.1:5173` |
| **Depuis internet, dev temporaire (bis)** | Tunnel ngrok : `ngrok http 5173` |
| **Déploiement permanent GitHub Pages** | `git push` sur `main` → le workflow déploie automatiquement sur `https://<user>.github.io/Taxibe/` |
| **Déploiement permanent drag-and-drop** | `npm run build` puis dépose `dist/index.html` sur [Netlify Drop](https://app.netlify.com/drop), Vercel, Cloudflare Pages, etc. |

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
- `vite-plugin-singlefile` → bundle en un seul fichier HTML (~1,1 Mo gzippé)
- PeerJS 1.5 (WebRTC DataChannel) pour le multijoueur

### Protocole réseau
- **Snapshots à 10 Hz** (position route, position latérale, cap, vitesse signée, direction de ligne, freinage, angle de volant)
- **Interpolation exponentielle** côté réception + extrapolation linéaire bornée à 400 ms
- **Fanout en étoile** : clients → hôte → tous les autres
- **Rate limit** : 4 événements/s/joueur côté hôte (klaxon, chat)
- **Sanitation** : pseudo tronqué à 16 caractères, chat à 160
- **Protocole versionné** (`PROTOCOL_VERSION` dans `src/net/protocol.ts`) : incompatibilités rejetées proprement

### Fichiers clés
```
src/
  net/
    protocol.ts        # types de messages, constantes, helpers
    peerClient.ts      # singleton PeerJS avec API session
    useSession.ts      # hook React
  components/
    MultiplayerMenu.tsx # menu principal + lobby + panel en jeu
    TaxibeCanvas3D.tsx  # scène Three.js (modifiée pour accueillir les ghosts)
  engine/
    ghostTaxibe.ts     # rig léger pour afficher les joueurs distants
```

## Dépannage multijoueur

Ouvre la console navigateur (**F12 → onglet Console**) : le client réseau affiche des logs orange `[taxibe-net]` pour chaque étape (connexion broker, canal de données ouvert, erreurs).

| Symptôme | Cause probable | Remède |
|---|---|---|
| « Signalisation injoignable » | Pas d'internet ou `0.peerjs.com` injoignable | Vérifier la connexion internet (le broker est public et public, pas local) |
| « Code de session introuvable » | Faute de frappe, ou l'hôte a quitté | Demander le code exact, vérifier que l'hôte est toujours dans le lobby |
| « Hôte déconnecté » | L'hôte a fermé son onglet ou perdu internet | Un nouvel hôte doit créer une nouvelle partie |
| Rien ne bouge chez l'autre joueur | Pare-feu strict (NAT symétrique) | Utiliser le même réseau, ou passer par un tunnel Cloudflare (STUN public utilisé par défaut, pas de TURN) |
| Impossible d'accéder depuis le téléphone | Pare-feu Windows | PowerShell admin : `New-NetFirewallRule -DisplayName "Vite 5173" -Direction Inbound -LocalPort 5173 -Protocol TCP -Action Allow` |

## Mode solo

Le mode solo reste 100 % identique à avant l'ajout du multijoueur : clique **« Jouer en solo »** dans le menu principal. Le multijoueur est strictement additif — aucune mécanique solo n'a été modifiée.
