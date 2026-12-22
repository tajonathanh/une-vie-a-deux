# Une vie à deux

Une simulation de vie à la BitLife pour deux joueurs, en ligne et en français. Chacun vit sa propre vie année après année, sur son propre écran, en même temps que l'autre. Il y a des événements à choix, des actions libres, des événements partagés où les deux répondent sans voir le choix de l'autre, des coups bas entre joueurs, la prison, la mort, un mode fantôme, et en fin de partie un titre de duo et des badges. Une partie vise 15 à 25 minutes (35 à 45 tours environ).

Jouer : https://une-vie-a-deux.onrender.com (hébergé sur l'offre gratuite de Render, le premier chargement peut prendre une trentaine de secondes)

![Une vie à deux](public/og-image.png)

<p>
  <img src="docs/screenshots/mobile/home-360-after.png" alt="Accueil" width="220">
  <img src="docs/screenshots/mobile/year-360-after.png" alt="Un tour de jeu" width="220">
  <img src="docs/screenshots/mobile/final-360-after.png" alt="Fin de partie" width="220">
</p>

Stack : Node.js 20, Express 5, Socket.io, Upstash Redis (optionnel), Render.

## Lancer le projet

```bash
npm install
npm start
```

Ouvre `http://localhost:3001` dans deux navigateurs, ou dans une fenêtre normale et une fenêtre privée (deux onglets du même navigateur partagent la même session). Un joueur crée la partie (couple, fratrie ou amis), l'autre la rejoint avec le code à 6 caractères. La page Collection liste tous les badges ; ceux qu'on a débloqués restent dans le `localStorage` de l'appareil.

## Tester

```bash
npm test   # node --test "test/**/*.test.js"
```

Les tests couvrent le chargeur de contenu (avec des fixtures valides et cassées dans `test/fixtures/`), les conditions, la mort, les actions, les badges, le score, le classement, les PNJ et la logique de jeu. Un test de bout en bout fait jouer deux bots jusqu'à la mort des deux, et vérifie au passage qu'un double `ready` ne fait pas avancer deux tours.

GitHub Actions lance ces tests à chaque push et à chaque pull request.

Les scripts `npm run simulate`, `coverage`, `analyze` et `playtest` simulent des parties, mesurent quels événements sortent et analysent les traces de playtest. Les rapports d'équilibrage sont dans [`docs/reports/`](docs/reports/).

## Déroulement d'une partie

Les deux joueurs ont toujours le même âge. Un tour fait passer de 0 à 6 ans à la naissance, puis avance de 2 ans entre 6 et 17 ans, d'1 an entre 18 et 29, de 2 ans entre 30 et 59 et de 3 ans à partir de 60. Le pas double si un joueur est mort. La partie s'arrête quand les deux sont morts, ou à 110 ans.

À chaque tour, chaque joueur :

1. répond à ses événements : 0 à 2 événements solo tirés au sort, les réactions et suites en attente, et parfois un événement de chaos ;
2. répond à l'événement duo du tour s'il y en a un (30 % de chance par tour), en même temps que l'autre ;
3. fait jusqu'à 3 actions dans les menus (activités, travail, amour, argent, crime, santé et le menu « autre joueur ») ;
4. clique sur « Vieillir ». Le tour avance quand les deux sont prêts.

En prison, le menu `prison` remplace les autres, et seuls les événements dont les `conditions` contiennent la clé `prison` sont tirés (les réactions passent toujours). Un joueur mort devient fantôme : il a une seule action par tour, dans le menu `fantome`, via `do_action`. Les salaires sont en euros par an, versés à chaque année écoulée hors prison.

On peut quitter à tout moment, et ce départ est définitif. L'autre joueur est prévenu. Si celui qui part était un fantôme, le survivant finit sa vie normalement ; sinon la partie s'arrête là. Une simple coupure de connexion ne compte pas comme un départ : la place reste réservée et la partie reprend au retour du joueur.

## Architecture serveur

Le serveur décide de tout. Le client dans `public/` ne contient aucune règle de jeu et n'envoie que des intentions. Une intention invalide (mauvaise phase, id inconnu, 4e action) renvoie `{ error }` sans changer l'état. Un contenu invalide empêche le serveur de démarrer, avec un message qui dit où est l'erreur.

- `server/index.js` : API Socket.io (`create_game`, `join_game`, `rejoin`, `answer_event`, `answer_duo_event`, `do_action`, `ready`, `replay`, `leave_game`) et `GET /api/badges` (catalogue public, badges secrets masqués).
- `server/gameStore.js` : parties en mémoire, tours, files d'événements et de réactions, événement duo, fin de tour et fin de partie.
- `server/gameLogic.js` : contexte des conditions (`buildContext`), résolution des choix, application des effets, mort.
- `server/services/contentLoader.js` : charge et valide tout le contenu au démarrage.
- `server/services/eventLoader.js` : lit les événements, récursivement, dans `server/data/events/`.
- `server/services/conditionChecker.js` : opérateurs de conditions.
- `server/services/eventEngine.js` : tirage pondéré, sans doublon sauf pour les événements `repeatable`.
- `server/services/actions.js` : menus ouverts et actions disponibles. Âge minimum des menus : 6 ans pour activités, travail, santé et autre, 12 pour crime, 14 pour amour, 18 pour argent.
- `server/services/npcs.js` : PNJ (la mère et le père à la naissance) et placeholders.
- `server/services/death.js` : pas d'années, probabilité de mort, morts absurdes.
- `server/services/badges.js`, `scoring.js`, `leaderboard.js` : badges, score et top 10 dans `server/runtime/leaderboard.json` (ignoré par git).

## Contenu

Tous les événements, actions, métiers, traits, morts, badges et titres de duo sont des fichiers JSON dans `server/data/`. Le format (champs, effets, conditions, placeholders, règles de validation) est décrit dans [`docs/contenu.md`](docs/contenu.md).

## Garde-fous du serveur public

- Une partie sans joueur connecté depuis 30 min est supprimée (le ménage passe toutes les 5 min), et le serveur refuse les nouvelles parties au-delà de 500.
- `create_game` et `join_game` renvoient un `token` secret, et `rejoin` exige `{ code, slot, token }` : le prénom ne suffit pas. Le jeton n'apparaît jamais dans `state_update`.
- Chaque socket est limité à 20 événements par seconde (au-delà, « trop de clics ») et à des paquets de 16 Ko.
- Chaque IP peut créer 10 parties par 10 min. L'IP vient de l'en-tête `cf-connecting-ip`, posé par Cloudflare devant Render, que l'extérieur ne peut pas falsifier. `x-forwarded-for` n'est pas utilisé, parce que le client peut y ajouter une fausse IP. En local, sans cet en-tête, c'est l'adresse du socket qui compte.

## Statistiques

Un compteur anonyme note, par jour (UTC) et au total, les parties lancées, les parties finies, les tours et les minutes jouées. Il n'enregistre jamais de prénom, d'IP, de code de partie ni de jeton. Les compteurs sont dans Upstash Redis s'il est configuré (`uvad:stats:YYYY-MM-DD` et `uvad:stats:total`), sinon seulement en mémoire. L'accueil affiche « N vies vécues » (parties finies × 2) à partir de 10.

Pour la page privée, définis `STATS_KEY` (une variable d'environnement sur Render) et ouvre `/stats?key=<STATS_KEY>`. Sans clé configurée, ou avec une mauvaise clé, la page répond 404.

## Limites actuelles

Les parties sont en mémoire, donc un redémarrage du serveur les efface. Le classement est écrit sur disque, ou dans Upstash Redis s'il est configuré. Pendant un déploiement Render, l'ancienne et la nouvelle instance peuvent coexister quelques instants, et un score enregistré sur l'ancienne à ce moment-là peut être perdu.

## Déployer sur Render (gratuit)

1. Crée une base Upstash Redis gratuite et copie l'URL REST et le token.
2. Sur Render, choisis *New → Blueprint* et sélectionne ce dépôt (`render.yaml` décrit le service).
3. Colle les deux valeurs Upstash dans le tableau de bord Render : `UPSTASH_REDIS_REST_URL` et `UPSTASH_REDIS_REST_TOKEN`. Sans elles, le classement retombe sur `server/runtime/leaderboard.json`.
4. Crée un moniteur HTTP UptimeRobot sur `https://<app>.onrender.com/healthz`, toutes les 5 min, pour garder l'instance éveillée.

## Licence

[MIT](LICENSE)
