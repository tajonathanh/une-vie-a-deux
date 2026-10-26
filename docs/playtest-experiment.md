# Expérience de playtest : 3 hypothèses, 5 duos

Ce document complète [playtest.md](playtest.md) (préparation générale et questionnaire). Ici, on ne cherche pas « est-ce que ça plaît ? » mais à **vérifier trois hypothèses** écrites avant la première séance. Principe : on regarde ce que les gens **font**, pas ce qu'ils disent aimer.

## Les 3 hypothèses (à ne pas modifier pendant les séances)

Une hypothèse est jugée avec deux sources : les **chiffres du jeu** (traces anonymes de la partie, voir plus bas) et la **feuille d'observation**. Il faut les deux pour conclure ; un seul signal ne suffit pas.

### H1 : « la tranche 18-29 ans traîne »

- **Chiffres** : dans la section « Observation (30 jours) » de `/stats?key=…` (ou `npm run analyze -- --live`), regarder la part du temps par tranche d'âge. Les 18-29 ans représentent environ 24 % des tours d'une partie (12 tours sur ~51, un tour par an) ; la simulation leur attribue déjà 37 % des décisions. Si leur part de temps dépasse **35 %**, la tranche pèse trop.
- **Observation** : colonne « ennui » de la feuille aux âges 18-29 (bâillements, regard ailleurs, téléphone, « ça dure », « encore ? »).
- **Confirmée** si les deux vont dans le même sens (part > 35 % ET au moins 3 duos sur 5 notent de l'ennui à ces âges). **Infirmée** si la part reste sous 27 % et que l'ennui est noté aussi souvent ailleurs. Sinon : non tranchée.

### H2 : « les événements à deux produisent les rires »

- **Chiffres** : aucun chiffre ne mesure le rire ; les traces servent seulement à retrouver *quel* événement était affiché (type « duo » ou « event », tour, âge) grâce à l'heure notée.
- **Observation** : compter les rires de la colonne « rire », séparés en deux : événements à deux (les deux joueurs répondent) et événements solo.
- **Confirmée** si les événements à deux donnent au moins **1,5 fois plus de rires par événement** que les solos, sur l'ensemble des duos. **Infirmée** si c'est égal ou moindre.

### H3 : « le mode fantôme ennuie le joueur mort »

- **Chiffres** : dans la section d'observation, regarder les abandons par tour (la courbe monte-t-elle juste après les premières morts ?) et la part de temps des tranches 60 ans et plus.
- **Observation** : après la mort d'un joueur, noter chez lui les hésitations, les regards au téléphone ou ailleurs, les « j'attends » et la durée avant qu'il ne s'anime à nouveau (colonne « ennui » ou « hésitation »).
- **Confirmée** si, dans au moins 3 duos où quelqu'un est mort avant la fin, le joueur fantôme montre de l'ennui ou décroche. **Infirmée** s'il reste engagé (rires, commentaires, actions rapides) dans la majorité des cas.

## Ce que montrent les outils (et leurs limites)

- `/stats?key=…` : taux de complétion, nombre de contenus jamais vus, temps de décision par tranche d'âge (0-5, 6-17, 18-29, 30-59, 60-79, 80+), abandons par tour, faux choix. Fenêtre de 30 jours, **toutes les parties publiques mélangées** : pendant les séances, les chiffres incluent aussi des inconnus.
- `npm run analyze -- --live` : même analyse en ligne de commande, avec le détail par événement.
- La simulation (`npm run simulate`) estime une partie médiane à environ 18-19 minutes : c'est la référence à comparer au chronomètre.
- Chaque trace porte son **heure de début** (`startedAt`, en millisecondes depuis 1970) : pour retrouver une partie, rapproche l'heure de début notée sur la feuille et la durée. `npm run analyze -- --live --list` (ou `--sim f.json`, `--file f.jsonl`) liste une ligne par partie, triée par heure de début (heure locale) : début, relation, fin, tours, minutes, nombre de décisions.
- Les traces sont envoyées une seule fois, à la fin de la partie : attends la fin avant de consulter les chiffres.

## Protocole pour 5 duos

Un duo = deux personnes qui se connaissent (couple, amis, famille). Varier les relations d'un duo à l'autre si possible. Pas de joueurs de l'entourage du projet qui connaissent déjà le jeu.

**Avant la séance**
1. Lis les trois hypothèses. Ne les explique pas aux joueurs.
2. Imprime la feuille d'observation (une par duo) et prends un stylo, plus un chronomètre ou la montre du téléphone.
3. Vérifie que la vraie URL du jeu répond : <https://une-vie-a-deux.onrender.com> (le premier chargement peut être lent si le serveur dormait ; ouvre-la une fois avant).
4. Chaque joueur a son propre appareil, de préférence un téléphone. Pièces séparées ou dos à dos, sans voir l'écran de l'autre.

**Pendant la séance**
1. Joue sur **le vrai site**, jamais en local : c'est ce qui enregistre les traces.
2. Dis seulement : « Jouez comme vous le feriez chez vous. Je ne peux pas vous aider, c'est volontaire. » Rien d'autre.
3. **Observateur silencieux** : tu ne réponds pas aux questions (« Je ne sais pas, fais comme tu le sens »), tu ne souffles rien, tu ne réagis pas aux choix. Si on te demande de l'aide, note-le comme une confusion et laisse le joueur se débrouiller. Intervenir seulement en cas de panne technique (écran blanc, connexion perdue) et le noter.
4. Lance le chronomètre à la création de la partie. Note l'heure d'horloge de début.
5. Écris à chaque moment marquant l'**heure d'horloge**, l'écran ou l'événement (quelques mots du texte, plus l'âge affiché) et ce que tu vois : un rire, une hésitation, une confusion, de l'ennui. Recopie mot pour mot une phrase marquante (verbatim). Ne fais pas d'interprétation sur place.
6. À l'écran de fin, arrête le chronomètre et note l'heure de fin. Note aussi si quelqu'un est mort avant la fin et à quel âge.
7. Ne fais pas jouer une seconde fois le même duo ; une autre partie fausserait les mesures (effet d'apprentissage).

**Après la séance (10 minutes, joueurs séparés si possible)**
Pose les cinq questions ouvertes de la feuille, dans l'ordre, sans suggérer de réponse. Écris ce qu'ils disent sans les corriger. Évite « As-tu aimé ? » : on demande de raconter, pas de noter. Les questions de [playtest.md](playtest.md) (formulaire) peuvent venir ensuite, après les questions ouvertes.

**Après les 5 duos**
1. Ouvre `/stats?key=…` (ou lance `npm run analyze -- --live`) et relève : part du temps par tranche, abandons, complétion.
2. Retrouve chaque partie avec `npm run analyze -- --live --list` : rapproche l'**heure de début** notée sur la feuille de la colonne `début` et vérifie avec la durée, puis rapproche les moments de la feuille des traces (tour, âge, genre de décision).
3. Pour chaque hypothèse, applique sa règle de jugement et inscris : confirmée, infirmée ou non tranchée.

## Feuille d'observation (une page A4, à imprimer)

**Duo** : ______________ **Relation** : ______________ **Date** : ___________ **Appareils** : ____________

**Début** : ____ h ____ **Fin** : ____ h ____ **Durée chrono** : ____ min **Mort avant la fin ?** non / oui : qui ____, âge ____

Coche la colonne qui correspond (R = rire, H = hésitation, C = confusion, E = ennui). Une ligne par moment marquant.

| Heure | Écran / événement (âge) | R | H | C | E | Ce qui est dit (verbatim) |
|-------|-------------------------|---|---|---|---|---------------------------|
|  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |

**Questions ouvertes après la partie** (note les réponses mot pour mot)

1. Raconte-moi la partie, comme si je n'y étais pas.
2. Raconte-moi un moment où tu as ri ou été surpris(e).
3. Raconte-moi un moment où tu as hésité, ou où tu ne savais pas quoi faire.
4. À quel moment as-tu eu envie que ça aille plus vite, ou que ça s'arrête ?
5. Si tu devais décrire ce jeu à un ami, que lui dirais-tu ?

(Écris les réponses au dos de la feuille.)
