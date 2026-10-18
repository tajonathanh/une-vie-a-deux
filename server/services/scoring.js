'use strict';

// Score d'un joueur : stats + points de fortune (échelle log, 0 si argent <= 0 ou < 1)
function scoreJoueur(p) {
  const fortune = Math.round(Math.log10(Math.max(1, p.argent)) * 10);
  return p.bonheur + p.sante + p.intelligence + p.apparence + fortune;
}

function computeFinalScore({ players, duo, badgeCount }) {
  const base = players.reduce((s, p) => s + scoreJoueur(p), 0);
  return base + Math.round((duo.complicite + duo.confiance) / 2) + 10 * badgeCount;
}

module.exports = { computeFinalScore };
