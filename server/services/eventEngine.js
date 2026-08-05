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

function getSlotCandidates(events, slot, relationType, playerState) {
  const compatible = getCompatibleEvents(
    events.filter((event) => event.slot === slot),
    { ...playerState, relation: relationType },
  );
  return compatible.filter((event) => !event.relationTypes || event.relationTypes.includes(relationType));
}

function selectEventForSlot(events, slot, relationType, playerState, random = Math.random) {
  return selectWeightedEvent(getSlotCandidates(events, slot, relationType, playerState), random);
}

function getCompatibleEventById(events, eventId, relationType, playerState) {
  return getCompatibleEvents(
    events.filter((event) => event.id === eventId),
    { ...playerState, relation: relationType },
  ).find((event) => !event.relationTypes || event.relationTypes.includes(relationType)) || null;
}

module.exports = {
  getCompatibleEvents,
  selectWeightedEvent,
  getCompatibleOptions,
  selectWeightedOption,
  getSlotCandidates,
  selectEventForSlot,
  getCompatibleEventById,
};