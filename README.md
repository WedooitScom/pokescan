# PokéScan

Scanne une carte Pokémon à la webcam, récupère sa fiche et son prix, et la range dans une librairie locale.

## Installation (2 minutes)

1. Ouvre le dossier du projet dans un terminal.
2. Vérifie Node : `node -v` doit afficher 18 ou plus.
3. Crée une clé API sur https://console.anthropic.com, puis copie `.env.example` en `.env` et colle la clé :

   ```
   ANTHROPIC_API_KEY=ta_clé_ici
   ```

4. Lance :

   ```
   npm start
   ```

5. Ouvre http://localhost:4173 dans Chrome ou Safari et autorise la caméra.

## Utilisation

- Carte dans le cadre pointillé, bien à plat, puis bouton **Scanner** ou barre d'espace.
- Si plusieurs cartes correspondent, clique sur la bonne.
- Choisis variante (normale, holo, reverse), état et quantité, puis **Ajouter à la librairie**.
- Onglet **Librairie** : valeur totale, filtre, actualisation des prix, export CSV (séparateur `;`, s'ouvre direct dans Excel).
- Scan raté : la recherche manuelle (nom + numéro) fait le même boulot sans IA.

## Astuces

- La webcam du Mac a une mise au point fixe : tiens la carte à 25-30 cm. Si le texte du bas est flou, sélectionne ton iPhone dans la liste des caméras (Caméra de continuité), c'est nettement meilleur.
- Les holos reflètent : incline légèrement la carte ou éteins la lampe du dessus.

## Réglages (dans `.env`)

| Variable | Défaut | Rôle |
|---|---|---|
| `ANTHROPIC_API_KEY` | (vide) | Clé pour la lecture de la carte |
| `CLAUDE_MODEL` | `claude-haiku-5-5` | Passe à `claude-sonnet-5-5` si la lecture se trompe trop souvent |
| `PORT` | `4173` | Port local |

## Où sont les données

- `data/library.json` : la librairie (fiche complète de chaque carte + prix au moment du scan).
- `data/images/` : la photo webcam de chaque carte.

Sauvegarder le dossier `data` suffit à tout sauvegarder.

## Limites à connaître

- Les prix viennent de TCGdex (Cardmarket en euros, TCGplayer en dollars) : ce sont des moyennes pour une carte brute, pas une cote pour ton exemplaire. L'état choisi est enregistré mais ne modifie pas le prix.
- Variantes : TCGdex donne un prix principal et un prix « foil » Cardmarket. L'appli prend le principal pour normale (et pour une carte qui n'existe qu'en holo), le foil pour reverse. C'est mon interprétation des champs : la fiche affiche les chiffres bruts, compare avec Cardmarket sur deux ou trois cartes avant de t'y fier.
- La photo part chez Anthropic pour la lecture. Rien d'autre ne sort de ta machine, le serveur n'écoute que sur localhost.
