# Playtest : « Une vie à deux »

Objectif : voir 2 ou 3 duos jouer une partie complète, mesurer la durée réelle et noter ce qui coince.

Pour tester des hypothèses précises avec 5 duos (feuille d'observation imprimable, protocole, règles de jugement), voir [playtest-experiment.md](playtest-experiment.md).

## Durée estimée (simulation)

`npm run playtest -- --games 20 --seed 1` : des bots jouent 20 parties et on applique des temps de réflexion humains (événement 8-20 s, action 3-8 s, « Vieillir » 2 s ; le tour coûte le plus lent des deux joueurs).

| p10 | p50 | p90 |
|-----|-----|-----|
| 27,0 min | 29,8 min | 33,4 min |

Cible : 15-25 min. L'estimation est pessimiste (les bots font toujours leurs 3 actions), à comparer avec la durée chronométrée en vrai.

## Préparer la session

- 2 à 3 duos, chacun avec 2 appareils (téléphones de préférence, c'est le cas d'usage réel).
- Les deux joueurs d'un duo sont dans des pièces séparées, ou assis dos à dos sans regarder l'écran de l'autre.
- Les duos jouent en parallèle sur la vraie URL du jeu, chacun avec sa propre partie. Le lien d'invitation sert à rejoindre : ne l'explique pas à l'oral.
- Ne donne aucune consigne de jeu : ils doivent se débrouiller avec l'écran « Comment jouer ».
- Lance un chronomètre à la création de la partie, arrête-le à l'écran de fin. Note l'heure des pauses.

## À observer

- Confusions : où ils hésitent, ce qu'ils demandent à voix haute, boutons ou lien d'invitation non trouvés.
- Attentes : combien de temps un joueur attend l'autre sur « Vieillir ».
- Rires et réactions : quels événements font réagir, quels moments les enthousiasment.
- Abandons : à quel tour (ou quel âge) quelqu'un décroche, regarde ailleurs ou veut arrêter.
- Mobile : texte trop petit, clavier qui cache un champ, boutons ratés.

## Questionnaire (à coller dans Google Forms)

1. Combien de temps as-tu eu l'impression de jouer ? (réponse courte, en minutes)
2. Quel est ton moment préféré de la partie ? (paragraphe)
3. Quel moment t'a paru confus ou ennuyeux ? (paragraphe)
4. Rejouerais-tu avec la même personne ? (Oui / Peut-être / Non)
5. Ta note globale sur 10 ? (échelle linéaire 1 à 10)
6. Une seule chose à changer ? (paragraphe)
