'use strict';

const { areConditionsMet } = require('./conditionChecker');

function getCompatibleEvents(events, playerState) {
  return events.filter((event) => areConditionsMet(event.conditions, playerState));
}

function selectWeightedEvent(events, random = Math.random) {
  const totalWeight = events.reduce((total, event) => total + (event.probabilities?.weight || 1), 0);
  let cursor = random() * totalWeight;

  for (const event of events) {
    cursor -= event.probabilities?.weight || 1;
    if (cursor < 0) return event;
  }

  return events[events.length - 1] || null;
}

function getCompatibleOptions(options, playerState) {
  return options.filter((option) => areConditionsMet(option.conditions || {}, playerState));
}

// Comme selectWeightedEvent, mais pour choisir UNE option parmi plusieurs
// (utilisé par les événements aléatoires : les joueurs ne choisissent rien,
// c'est le hasard qui décide quelle variante de l'événement se produit).
function selectWeightedOption(options, random = Math.random) {
  const totalWeight = options.reduce((total, option) => total + (option.weight || 1), 0);
  let cursor = random() * totalWeight;

  for (const option of options) {
    cursor -= option.weight || 1;
    if (cursor < 0) return option;
  }

  return options[options.length - 1] || null;
}

// Tire jusqu'à `count` événements pondérés par `weight`, sans doublon ; les
// déjà vus sont exclus sauf s'ils sont répétables. `candidates` est déjà filtré.
function drawEvents(candidates, count, seen, random = Math.random) {
  const pool = candidates.filter((e) => e.repeatable || !seen.includes(e.id));
  const picked = [];
  while (picked.length < count && pool.length) {
    let cursor = random() * pool.reduce((t, e) => t + e.weight, 0);
    let i = pool.findIndex((e) => (cursor -= e.weight) < 0);
    if (i < 0) i = pool.length - 1;
    picked.push(pool.splice(i, 1)[0]);
  }
  return picked;
}

module.exports = {
  getCompatibleEvents,
  selectWeightedEvent,
  getCompatibleOptions,
  selectWeightedOption,
  drawEvents,
};