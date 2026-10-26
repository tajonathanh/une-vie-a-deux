'use strict';

const { areConditionsMet } = require('./conditionChecker');

// Années écoulées par tour selon l'âge ; doublé si un joueur est mort.
function yearStep(age, bothAlive) {
  let step;
  if (age < 6) step = 6 - age;
  else if (age < 18) step = 2;
  else if (age < 22) step = 1;
  else if (age < 30) step = 2;
  else if (age < 60) step = 2;
  else step = 3;
  return bothAlive ? step : step * 2;
}

function deathProbability(age, sante) {
  if (age < 60) return 0;
  const p = 0.01 * 1.1 ** (age - 60) * (1.5 - sante / 100);
  return Math.min(1, Math.max(0, p));
}

// 20 % : mort absurde éligible (texte brut, rendu par l'appelant) ; sinon cause par défaut.
function pickDeathCause(defaultCause, deaths, ctx, random = Math.random) {
  if (random() < 0.2) {
    const ok = deaths.filter((d) => areConditionsMet(d.conditions, ctx));
    if (ok.length) return ok[Math.floor(random() * ok.length)].text;
  }
  return defaultCause;
}

module.exports = { yearStep, deathProbability, pickDeathCause };
