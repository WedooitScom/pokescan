# PokéScan

Appli locale pour scanner des cartes Pokémon à la webcam, afficher leur fiche et leur prix, et les ranger dans une librairie. Utilisateur unique (Nicolas), sur Mac. Interface et commentaires en français.

## Lancer

- `npm start` (ou `npm run dev` pour le rechargement auto du serveur), puis http://localhost:4173
- La clé `ANTHROPIC_API_KEY` vit dans `.env` (jamais commitée). Sans clé, seul le mode manuel marche.

## Architecture

- `server.js` : serveur HTTP Node sans aucune dépendance (Node 18+, `fetch` natif). Écoute uniquement sur 127.0.0.1.
  - `POST /api/identify` : envoie la photo à l'API Claude (vision), renvoie `{is_card, name, language, number, set_total, hp, confidence}`.
  - `GET /api/search?name=&localId=&total=&lang=` : cherche dans TCGdex, filtre sur le numéro, classe par score (numéro + taille du set).
  - `GET /api/card/:id?lang=` : fiche complète TCGdex.
  - `/api/library` (GET, POST), `/api/library/:id` (PATCH, DELETE), `POST /api/library/refresh`, `GET /api/library.csv`.
- `index.html` : toute l'interface, un seul fichier, JS vanilla sans build. DOM construit avec le helper `el()` et `textContent` (pas de `innerHTML` avec des données externes).
- `data/library.json` et `data/images/` : la librairie et les photos, créés au premier lancement, hors git.

## Règles du projet

- Zéro dépendance npm et pas d'étape de build, sauf demande explicite.
- Les données de TCGdex et de l'IA ne sont jamais injectées comme HTML.
- La clé API reste côté serveur, jamais dans le navigateur.

## Points connus à vérifier

- Webcam et appel à l'IA n'ont pas encore été testés en conditions réelles : premier chantier.
- Prix par variante (`pickPrices` dans `server.js`) : interprétation des champs TCGdex. Clés Cardmarket simples = annonce principale, clés `-holo` = version foil (reverse sur les séries modernes). Clés TCGplayer : `normal`, `holofoil`, `reverse-holofoil`. À confronter au site Cardmarket.
- Recherche par nom : TCGdex écrit `Dracaufeu-ex` avec un tiret, d'où les essais successifs dans `searchCards`.
- L'état de la carte est enregistré mais ne change pas le prix.

## Idées pour la suite

- Scan en continu (détection automatique quand une carte est stable dans le cadre).
- Historique de la valeur de la collection.
- Cartes gradées (PSA) et premières éditions.
