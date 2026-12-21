# Format du contenu (`server/data/`)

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

## Événements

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

## Actions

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

## Effets (`effects`)

| Clé | Effet |
|---|---|
| `bonheur`, `sante`, `intelligence`, `apparence`, `celebrite` | ajoute au stat, borné entre 0 et 100 |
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

## Conditions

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

## Placeholders

`{moi}`, `{autre}`, et `{moi.<role>}` / `{autre.<role>}` avec `mere`, `pere`, `conjoint`, `ex`, `patron`, `ami`, `enfant` (le dernier de la liste pour `ex` et `enfant`). Tout autre placeholder est refusé au démarrage. Si le PNJ n'existe pas, l'événement ou l'action n'est pas proposé : mets `pnj.<role>: { "exists": true }` dans les conditions pour que ce soit voulu.

## Flags et compteurs

Une condition sur un flag est refusée au démarrage si aucun contenu ne le pose (sauf `echange_corps` et `mort_pendant_echange`, posés par le moteur). Même règle pour un compteur utilisé par un badge (le compteur `prison` est tenu par le moteur). Chaque événement ou action référencé (`nextEvents`, `notifyOther`), chaque métier d'un effet `metier` et chaque trait d'une condition doivent exister.

## Badges et fin de partie

Les badges sont évalués à la fin de la partie pour chaque joueur, avec les conditions ci-dessus (`argentMax`, `flags`, `compteurs.x`, `duo.flags`, `causeMort`…). Un badge `secret` est masqué (🔒, `???`, `hint` seulement) dans `GET /api/badges`. Le titre du duo vient du premier élément de `duo_titles.json` dont les conditions sont remplies. Score : stats des deux joueurs, 10 × log10 de la fortune, moyenne complicité/confiance, 10 par badge.

