# Une vie à deux

Simulation de vie coopérative en temps réel pour deux joueurs, construite avec Node.js, Express et Socket.io.

## Lancer le projet

```bash
npm install
npm start
```

Ouvre ensuite `http://localhost:3001` dans deux onglets ou navigateurs : un joueur crée la partie et l’autre la rejoint avec le code affiché.

## Tester

Le test démarre deux clients Socket.io, joue plusieurs étapes et vérifie notamment que les doubles clics sur l’avancement n’appliquent pas deux transitions.

```bash
npm test
```

## Architecture serveur

- `server/index.js` : API Socket.io et état envoyé au client.
- `server/gameStore.js` : parties en mémoire, étapes actives, progression d’âge et application des effets d’état.
- `server/gameLogic.js` : calcul des statistiques, fins et badges.
- `server/services/eventLoader.js` : chargement et validation des événements JSON.
- `server/services/conditionChecker.js` : vérification des conditions d’un événement.
- `server/services/eventEngine.js` : sélection des événements compatibles et pondérés.
- `server/data/` : contenu du jeu, organisé par catégories.

Le serveur reste la seule source de vérité : le client envoie des intentions et n’effectue aucun calcul de règle de jeu.

## Événements JSON

Chaque fichier JSON de `server/data/` décrit un événement. Le moteur charge automatiquement tous les fichiers `.json` des sous-dossiers.

```json
{
  "id": "mon_evenement",
  "slot": "jobs",
  "title": "Un titre",
  "description": "Le contexte de l'événement.",
  "category": "jobs",
  "conditions": {
    "age": { "min": 18 },
    "stress": { "max": 70 },
    "traits": { "includes": "humour" }
  },
  "probabilities": { "weight": 2 },
  "choices": [
    {
      "id": "choix_a",
      "title": "Faire un choix",
      "description": "Son résumé côté joueur.",
      "effects": { "bonheur": 3, "argent": -2 },
      "stateEffects": { "metier": "freelance", "stress": 2 },
      "nextEvents": ["evenement_suivant"]
    }
  ],
  "nextEvents": []
}
```

Les conditions peuvent utiliser l’âge, les statistiques, le stress, l’intelligence, la réputation, les études, le métier, la relation, le mariage, les enfants, l’entreprise, les traits et l’historique des choix.

`effects` modifie les statistiques de jeu. `stateEffects` modifie l’état de vie partagé. Lorsqu’un même `nextEvents` est choisi par les deux joueurs, il remplace l’étape suivante si ses conditions sont remplies.

## Étapes à perspectives

Par défaut, une étape est symétrique : les deux joueurs voient le même titre, la même description, et choisissent dans la même liste `choices`. Une étape peut aussi être **à perspectives** : deux mini-scènes séparées (rôles `p1` / `p2`), chacune avec son propre texte et — pour les étapes normales de la timeline — ses propres options, qui se rejoignent ensuite dans un seul résultat. Les rôles sont assignés aléatoirement aux deux joueurs à chaque fois que l'étape devient active (pas fixé pour toute la partie).

```json
{
  "id": "tentation_couple",
  "slot": "tentation",
  "title": "Quelqu'un d'autre attire l'attention de l'un de vous.",
  "description": "Une tentation extérieure vous oblige à redéfinir vos limites.",
  "category": "relationships",
  "conditions": {},
  "probabilities": { "weight": 1 },
  "perspectives": {
    "p1": {
      "title": "Quelqu'un vous fait tourner la tête, ces derniers temps.",
      "description": "...",
      "choices": [ { "id": "transparence", "title": "...", "description": "...", "effects": { "complicite": 7 } } ]
    },
    "p2": {
      "title": "Votre partenaire semble ailleurs, ces derniers temps.",
      "description": "...",
      "choices": [ { "id": "confrontation", "title": "...", "description": "...", "effects": { "complicite": 6 } } ]
    }
  },
  "nextEvents": []
}
```

- `title`/`description` à la racine restent obligatoires : c'est le résumé neutre utilisé dans l'historique, les badges et les highlights (aucun des deux joueurs ne les voit pendant la partie si une perspective existe).
- `choices` à la racine devient optionnel dès qu'il y a `perspectives`.
- Chaque perspective doit avoir `title` + `description` ; ses `choices` sont optionnels — s'ils sont omis, ce rôle hérite des `choices` de la racine (cas d'un événement aléatoire : narration différente, mais aucun choix à faire, le hasard tranche pour tout le monde).
- Un joueur ne peut jamais valider un id d'option qui n'existe que dans la perspective de l'autre.

## État de vie

Chaque partie contient notamment `age`, `stress`, `intelligence`, `reputation`, `etudes`, `metier`, `mariage`, `enfants`, `entreprise` et `traits`. Cet état est envoyé au client sous `lifeState` et peut être utilisé immédiatement dans les conditions JSON.

## Limite actuelle

Les parties sont conservées en mémoire : un redémarrage du serveur les efface. La prochaine évolution structurante sera une persistance durable.

## Contenu

47 événements répartis sur les 12 étapes de la timeline (`server/data/`), avec plusieurs variantes tirées au hasard par étape selon le type de relation (couple / fratrie / amis) pour que chaque partie soit différente. Ton et univers façon simulation de vie décalée : mésaventures financières, tentations, engagements, épreuves et un grand bilan final — chaque étape a au moins 2 à 6 variantes possibles.
