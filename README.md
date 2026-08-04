# Une vie à deux

Simulation de vie coopérative à 2 joueurs, en temps réel (Node.js + Socket.io).

## Lancer le projet

```bash
npm install
npm start
```

Puis ouvre `http://localhost:3001` dans **deux onglets** (ou deux navigateurs) :
un onglet crée la partie, l'autre rejoint avec le code affiché.

## Pourquoi cette architecture (par rapport au prototype initial)

Le prototype de départ stockait l'état de la partie dans un stockage
partagé et laissait chaque client faire ses propres calculs (avancer
l'étape, tirer le rêve final...). Ça posait deux problèmes : les deux
joueurs pouvaient déclencher la même transition en même temps (double
avancement d'étape), et les choix des options n'avaient en réalité aucun
effet différencié sur les statistiques.

Ici, le **serveur est la seule source de vérité** :

- `server/gameLogic.js` — les règles pures du jeu : étapes, effets par
  option (chaque option a un vrai coût/bénéfice, plus de "peu importe le
  choix, la même stat monte"), fusion des choix divergents, calcul de la
  fin et des badges. Aucune dépendance à Express/Socket.io ici : facile à
  tester isolément.
- `server/gameStore.js` — l'état des parties en mémoire (`Map`), et les
  transitions (`selectOption`, `advanceStage`). Node étant mono-thread,
  chaque transition s'exécute entièrement avant qu'une autre requête ne
  puisse s'intercaler : pas de verrou explicite nécessaire, juste des
  vérifications de phase (`if (game.phase !== 'choosing') return error`)
  qui rendent les appels redondants (double-clic, retry réseau) sans
  effet plutôt que dangereux.
- `server/index.js` — la couche réseau (Socket.io) : reçoit les
  intentions du client (`select_option`, `advance_stage`), appelle le
  store, puis renvoie à **chaque joueur individuellement** un état
  personnalisé (`serializeState`) — notamment pour ne jamais révéler le
  choix de l'autre joueur avant que les deux aient choisi.
- `public/` — le client, purement affichage : il envoie des intentions
  et redessine l'écran à partir de ce que le serveur lui renvoie, sans
  aucun calcul de règle de jeu.

Le client garde `{code, slot, name}` dans `localStorage` pour pouvoir se
reconnecter (`rejoin`) après un rafraîchissement de page.

## Test automatisé

`test-client.js` simule une partie complète avec deux clients Socket.io,
y compris un **triple-clic simultané** sur "passer à la suite" à chaque
étape — pour vérifier qu'une seule transition est bien appliquée :

```bash
npm test
```

## Prochaines étapes suggérées

- Persistance réelle (Postgres/Supabase) à la place de la `Map` en
  mémoire, pour survivre à un redémarrage du serveur.
- Limiter la durée de vie d'une partie abandonnée (nettoyage des parties
  inactives depuis longtemps).
- Portage mobile avec React Native/Expo en gardant `server/` tel quel —
  seul le client change de techno, le contrat Socket.io reste identique.
