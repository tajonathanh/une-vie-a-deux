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
  getSlotCandidates,
  selectEventForSlot,
  getCompatibleEventById,
};
