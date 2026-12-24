# Une vie à deux

Simulation de vie pour deux joueurs, en français. Node 20, Express 5, Socket.io, client sans framework dans `public/`. Fonctionnement et architecture : `README.md`. Format du contenu : `docs/contenu.md`.

## Commandes

- `npm start` : serveur sur http://localhost:3001 (`PORT` pour changer)
- `npm test` : toute la suite, environ 20 s
- `node --test test/<fichier>.test.js` : un seul fichier

## Règles

- Le serveur décide de tout. Le client n'envoie que des intentions et ne contient aucune règle de jeu.
- `serializeState` ne révèle jamais à un joueur la réponse duo ni la file d'événements de l'autre.
- Le jeton d'un joueur ne passe jamais dans `state_update`.
- Événements, actions, badges et morts sont du JSON dans `server/data/`. Un contenu invalide empêche le serveur de démarrer.
- Aucun prénom, IP, code de partie ou jeton dans les statistiques.
- Les tests n'écrivent jamais dans `server/runtime/` et n'appellent jamais le vrai Upstash.
- Tous les textes du jeu sont en français.

## Avant de dire que c'est fini

Pour un changement visible en jeu (serveur, client ou contenu), suivre le skill `verify`. Un push sur `main` peut déclencher un déploiement Render.
