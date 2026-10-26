# Une vie à deux

Simulation de vie à la BitLife pour deux joueurs, en ligne, en français (Node.js, Express, Socket.io). Chacun vit sa propre vie année après année, en même temps que l'autre : événements, actions libres, événements partagés (duo), coups bas entre joueurs, prison, mort, mode fantôme, fin de partie avec titre de duo et badges. La durée visée est de 15 à 25 minutes (environ 35 à 45 tours), non chronométrée à ce jour.

## Lancer le projet

```bash
npm install
npm start
```

Ouvre `http://localhost:3001` dans deux onglets ou deux navigateurs : un joueur crée la partie (couple, fratrie ou amis), l'autre la rejoint avec le code à 6 caractères. La page Collection liste tous les badges ; les badges débloqués sont gardés dans le `localStorage` de chaque appareil.

## Tester

```bash
npm test   # node --test "test/**/*.test.js"
```

Les tests couvrent le chargeur de contenu (fixtures valides et cassées dans `test/fixtures/`), les conditions, la mort, les actions, les badges, le score, le classement, les PNJ, la logique de jeu, et un test e2e où deux bots jouent une vie entière jusqu'à la mort des deux. Le test e2e vérifie aussi qu'un double `ready` n'avance pas deux tours.

## Déployer (Render gratuit)

1. Créez une base Upstash Redis gratuite ; copiez l'URL REST et le token.
2. Poussez `main` sur `github.com/tajonathanh/jeu-test` ; sur Render, *New → Blueprint*, choisissez le dépôt.
3. Collez les deux valeurs Upstash dans le tableau de bord Render : `UPSTASH_REDIS_REST_URL` et `UPSTASH_REDIS_REST_TOKEN`.
4. Créez un moniteur HTTP UptimeRobot sur `https://<app>.onrender.com/healthz`, toutes les 5 min.

Sans ces variables, le classement retombe sur `server/runtime/leaderboard.json`.

## Déroulement d'une partie

Les deux joueurs ont toujours le même âge. Un tour fait avancer le temps de 6 ans à la naissance (0 → 6), puis de 2 ans (6–17), 1 an (18–29), 2 ans (30–59) et 3 ans (60+). Si un joueur est mort, le pas est doublé. La partie s'arrête quand les deux sont morts ou à 110 ans.

À chaque tour, chaque joueur :

1. répond à ses événements (0 à 2 événements solo tirés au sort, plus les réactions et suites en attente, plus parfois un événement de chaos) ;
2. répond à l'événement duo du tour, s'il y en a un (30 % de chance par tour, les deux joueurs répondent en même temps) ;
3. fait jusqu'à 3 actions dans les menus (activités, travail, amour, argent, crime, santé, et le menu « autre joueur ») ;
4. clique sur « Vieillir » ; le tour avance quand les deux sont prêts.

En prison, le menu est remplacé par les actions du menu `prison`, et seuls les événements dont les `conditions` contiennent la clé `prison` sont tirés (les réactions passent toujours). Un joueur mort devient fantôme : une seule action par tour, du menu `fantome`, via `do_action`. Les salaires sont des euros par an, versés à chaque année écoulée hors prison.

## Architecture serveur

- `server/index.js` : API Socket.io (`create_game`, `join_game`, `rejoin`, `answer_event`, `answer_duo_event`, `do_action`, `ready`, `replay`) et `GET /api/badges` (catalogue public, secrets masqués).
- `server/gameStore.js` : parties en mémoire, tours, files d'événements et de réactions, événement duo, fin de tour, fin de partie.
- `server/gameLogic.js` : contexte de conditions (`buildContext`), résolution des choix, application des effets, mort.
- `server/services/contentLoader.js` : charge et valide tout le contenu au démarrage.
- `server/services/eventLoader.js` : lecture des événements (récursive dans `server/data/events/`).
- `server/services/conditionChecker.js` : opérateurs de conditions.
- `server/services/eventEngine.js` : tirage pondéré, sans doublon sauf `repeatable`.
- `server/services/actions.js` : menus ouverts et actions disponibles. Âge minimum des menus : activités 6, travail 6, santé 6, autre 6, crime 12, amour 14, argent 18.
- `server/services/npcs.js` : PNJ (mère et père à la naissance) et placeholders.
- `server/services/death.js` : pas d'années, probabilité de mort, morts absurdes.
- `server/services/badges.js`, `scoring.js`, `leaderboard.js` : badges, score, top 10 dans `server/runtime/leaderboard.json` (ignoré par git).
- `public/` : client (aucune règle de jeu, il envoie des intentions).

Le serveur seul décide. Un intent invalide (mauvaise phase, id inconnu, 4e action) renvoie `{ error }` sans changer l'état. Un contenu invalide empêche le serveur de démarrer, avec un message précis.

## Contenu (`server/data/`)

Tout est du JSON. `events/` est lu récursivement (un fichier = un objet ou une liste d'objets), `actions/*.json` aussi.

| Fichier | Forme |
|---|---|
| `events/**/*.json` | événements (voir ci-dessous) |
| `actions/*.json` | actions, une liste par menu |
| `jobs.json` | `{ id, label, salaire }` (salaire en € par an) |
| `traits.json` | `{ id, label, description }` (un trait tiré au hasard à la naissance) |
| `deaths.json` | `{ id, text, conditions? }` (mort absurde, 20 % des morts) |
| `duo_reveals.json` | `{ accord: [...], desaccord: [...] }`, au moins une ligne par liste, placeholders `{moi}`/`{autre}` ; affichées après un événement duo |
| `duo_titles.json` | `{ conditions, title, desc }`, le premier qui correspond gagne, le dernier doit avoir des `conditions` vides |
| `badges.json` | `{ id, icon, name, description, hint?, secret, conditions }` |
| `names.json` | `{ "prenoms": [...] }` pour les PNJ |

Les `id` sont uniques par type. L'événement `funerailles` est obligatoire (joué par le survivant après une mort).

### Événements

```json
{
  "id": "date_mere_autre",
  "title": "Le dîner chez la mère de {autre}",
  "description": "{moi} est invité, et {autre.mere} a l'air très contente de le voir.",
  "category": "chaos",
  "target": "solo",
  "conditions": { "age": { "min": 18 }, "autre.pnj.mere": { "exists": true } },
  "probabilities": { "weight": 2 },
  "repeatable": false,
  "relationTypes": ["couple", "friends"],
  "causeMort": "Mort d'un dîner trop tendu",
  "choices": [
    {
      "id": "assumer",
      "title": "Assumer",
      "description": "Résumé affiché au joueur.",
      "conditions": { "argent": { "min": 100 } },
      "effects": { "bonheur": 5, "argent": -100, "setFlags": ["drague_la_mere"] },
      "notifyOther": "reaction_dragueur",
      "nextEvents": ["autre_evenement"]
    }
  ]
}
```

- Obligatoires : `id`, `title`, `description`, `category` (texte libre), `choices`. Un choix a `id`, `title`, `description` et `effects` ou `outcomes`.
- `target` : `solo` (défaut), `duo` (les deux joueurs répondent), `reaction` (atteignable seulement par `notifyOther` ou `nextEvents`). Les événements solo de `category: "chaos"` sont tirés à part : un par tour au plus, avec 10 % de chance à rivalité 0 jusqu'à 30 % à rivalité 100.
- `probabilities.weight` (ou `weight`) : poids du tirage, 1 par défaut. `repeatable` : peut revenir dans la même partie. `relationTypes` : limite à `couple`, `siblings` ou `friends`. `causeMort` : cause affichée si l'événement tue (sinon le titre).
- `conditions` de l'événement et de chaque choix : l'événement n'apparaît que si au moins un choix est jouable.
- `nextEvents` : événements à enchaîner. Un solo ou une réaction part chez le joueur au tour suivant ; pour un duo, la suite n'est retenue que si les deux joueurs l'ont listée.
- `notifyOther` : met en file une réaction chez l'autre joueur (s'il est vivant), au tour suivant s'il est déjà prêt.
- `outcomes` (dans un choix ou une action) : `[{ "weight", "text", "effects", "notifyOther"? }]`, un résultat tiré selon les poids.
- Duo avec `perspectives` : `{ "p1": { title, description, choices? }, "p2": { ... } }`, les rôles sont tirés au sort. Chaque rôle doit avoir `title` et `description`, et ses `choices` ou ceux de la racine. Les effets `duo.*` des deux choix sont moyennés, les autres s'appliquent à chacun. Sans `perspectives`, deux réponses identiques donnent +5 complicité, sinon −3.

### Actions

```json
{
  "id": "braquage_banque",
  "menu": "crime",
  "title": "Braquer une banque",
  "description": "Gros coup, gros risques. ⚠️ 5 % de mourir",
  "conditions": { "age": { "min": 18 }, "prison": 0 },
  "outcomes": [
    { "weight": 2, "text": "{moi} repart avec 80 000 €.", "effects": { "argent": 80000 } },
    { "weight": 5, "text": "Arrêté en sortant.", "effects": { "prison": 8 } },
    { "weight": 0.5, "text": "Ça a mal tourné.", "effects": { "mort": 1 } }
  ]
}
```

Menus valides : `activites`, `travail`, `amour`, `argent`, `crime`, `sante`, `autre`, `prison`, `fantome`. Une action sans condition remplie, ou dont un `{placeholder}` n'a pas de PNJ, n'est pas proposée. Le menu `autre` n'apparaît que si l'autre joueur est vivant.

### Effets (`effects`)

| Clé | Effet |
|---|---|
| `bonheur`, `sante`, `intelligence`, `apparence`, `celebrite` | ajoute au stat, borné à 0–100 |
| `duo.complicite`, `duo.confiance`, `duo.rivalite` | idem sur le duo |
| `autre.<stat>` | idem pour l'autre joueur (ignoré s'il est mort) |
| `argent`, `autre.argent` | euros, peut devenir négatif |
| `duo.dette` | euros, positif = l'autre te doit |
| `duo.statut` | remplace le statut du duo (`normal`, `amis_enfance`, `couple`, `maries`, `separes`) |
| `setFlags`, `setDuoFlags` | listes de flags posés sur le joueur ou le duo |
| `addPnj`, `removePnj` | un rôle de PNJ (`mere`, `pere`, `conjoint`, `ex`, `patron`, `ami`, `enfant`) ; retirer un conjoint le range dans les `ex` |
| `compteurs` | `{ "nom": +n }` |
| `prison` | années ajoutées ou retirées ; une valeur positive ajoute 1 au casier et au compteur `prison` |
| `metier` | id de `jobs.json` ou `null` ; fixe le salaire |
| `etudes`, `enfants` | remplace les études, ajoute des enfants |
| `mort` | probabilité de mort (`0.03` = 3 %) |
| `echangeCorps` | échange les 4 stats corporels pendant un tour |

Une valeur numérique peut être `"risky"` : tirage de −12 à +18 (×1000 pour `argent`, `autre.argent` et `duo.dette`). Une clé inconnue est refusée au démarrage. La santé à 0 tue. Un effet de chaos ne doit pas tuer directement l'autre joueur.

### Conditions

Un objet `{ chemin: opérateur }`, toutes les entrées doivent être vraies. Le chemin lit le contexte du joueur concerné :

- ses champs à la racine : `age`, `bonheur`, `sante`, `intelligence`, `apparence`, `celebrite`, `argent`, `argentMax`, `etudes`, `metier`, `salaire`, `casier`, `prison`, `enfants`, `traits`, `flags`, `compteurs.<nom>`, `pnj.<role>`, `relation` (`couple`, `siblings`, `friends`) ;
- `autre.<champ>` : les mêmes champs pour l'autre joueur (`autre.pnj.conjoint`, `autre.age`…) ;
- `duo.<champ>` : `complicite`, `confiance`, `rivalite`, `dette` (du point de vue du joueur), `fache`, `statut`, `flags` ;
- pour badges et morts absurdes seulement : `causeMort`, `ageMort`.

Opérateurs :

| Type | Opérateurs |
|---|---|
| nombre | `3`, `{ min, max, equals }` |
| texte | `"valeur"`, `["a","b"]` (parmi), `{ equals, not, oneOf, contains }` |
| liste (`flags`, `traits`) | `{ has: [...] }` (tous), `{ not: [...] }` (aucun), `includes`, `allOf`, `anyOf`, `noneOf` |
| existence | `{ exists: true }` / `{ exists: false }` |

`contains` cherche une sous-chaîne dans un texte (ex. `causeMort`), pas dans une liste. `min` et `max` sont faux sur une valeur absente.

### Placeholders

`{moi}`, `{autre}`, et `{moi.<role>}` / `{autre.<role>}` avec `mere`, `pere`, `conjoint`, `ex`, `patron`, `ami`, `enfant` (le dernier de la liste pour `ex` et `enfant`). Tout autre placeholder est refusé au démarrage. Si le PNJ n'existe pas, l'événement ou l'action n'est pas proposé : mets `pnj.<role>: { "exists": true }` dans les conditions pour que ce soit voulu.

### Flags et compteurs

Une condition sur un flag est refusée au démarrage si aucun contenu ne le pose (sauf `echange_corps` et `mort_pendant_echange`, posés par le moteur). Même règle pour un compteur utilisé par un badge (le compteur `prison` est tenu par le moteur). Chaque événement ou action référencé (`nextEvents`, `notifyOther`), chaque métier d'un effet `metier` et chaque trait d'une condition doivent exister.

### Badges et fin de partie

Les badges sont évalués à la fin de la partie pour chaque joueur, avec les conditions ci-dessus (`argentMax`, `flags`, `compteurs.x`, `duo.flags`, `causeMort`…). Un badge `secret` est masqué (🔒, `???`, `hint` seulement) dans `GET /api/badges`. Le titre du duo vient du premier élément de `duo_titles.json` dont les conditions sont remplies. Score : stats des deux joueurs, 10 × log10 de la fortune, moyenne complicité/confiance, 10 par badge.

## Limite actuelle

Les parties sont en mémoire : un redémarrage du serveur les efface. Le classement est écrit sur disque, ou dans Upstash Redis si configuré. Pendant un déploiement Render, l'ancienne et la nouvelle instance peuvent brièvement coexister : un score enregistré sur l'ancienne dans cette fenêtre peut être perdu.

## Statistiques

Un compteur anonyme note, par jour (UTC) et au total : parties lancées, parties finies, tours et minutes jouées. Jamais de prénom, d'IP, de code de partie ni de jeton. Les compteurs sont dans Upstash Redis si configuré (`uvad:stats:YYYY-MM-DD` et `uvad:stats:total`), sinon en mémoire seulement. L'accueil affiche « N vies vécues » (parties finies × 2) à partir de 10. Page privée : définir `STATS_KEY` (sur Render, variable d'environnement), puis ouvrir `/stats?key=<STATS_KEY>` ; sans clé configurée ou avec une mauvaise clé, la page répond 404.

## Garde-fous (serveur public)

- Une partie sans aucun joueur connecté depuis 30 min est supprimée (ménage toutes les 5 min), et le serveur refuse au-delà de 500 parties.
- `create_game` et `join_game` renvoient un `token` secret ; `rejoin` exige `{ code, slot, token }` (le prénom ne suffit plus). Le jeton n'apparaît jamais dans `state_update`.
- Par socket : 20 événements par seconde au plus (sinon « trop de clics »). Paquets limités à 16 Ko.
- Par IP : 10 créations de partie par 10 min. L'IP vient de l'en-tête `cf-connecting-ip`, posé par Cloudflare devant Render et impossible à falsifier depuis l'extérieur ; `x-forwarded-for` ne doit pas servir (le client peut y ajouter une fausse IP). En local, sans cet en-tête, c'est l'adresse du socket.
