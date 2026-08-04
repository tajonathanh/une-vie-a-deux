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

## État de vie

Chaque partie contient notamment `age`, `stress`, `intelligence`, `reputation`, `etudes`, `metier`, `mariage`, `enfants`, `entreprise` et `traits`. Cet état est envoyé au client sous `lifeState` et peut être utilisé immédiatement dans les conditions JSON.

## Limite actuelle

Les parties sont conservées en mémoire : un redémarrage du serveur les efface. La prochaine évolution structurante sera une persistance durable.
