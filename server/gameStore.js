'use strict';

const { customAlphabet } = require('nanoid');
const {
  ALL_STAGES,
  SLOT_ORDER,
  REL_LABELS,
  getStagesForRelation,
  initialStats,
  computeStageOutcome,
  computeEnding,
  computeBadges,
} = require('./gameLogic');
const { selectEventForSlot, getCompatibleEventById } = require('./services/eventEngine');

// Alphabet sans caractères ambigus (pas de 0/O, 1/I) : plus fiable à se dicter à l'oral.
const genCode = customAlphabet('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 6);

const games = new Map(); // code -> game

function getEventState(game) {
  return {
    ...game.lifeState,
    ...game.stats,
    relation: game.rel,
    historiqueChoix: game.history.flatMap((outcome) => [outcome.optionA.id, outcome.optionB.id]),
  };
}

function getGameStages(game) {
  return getStagesForRelation(game.rel, getEventState(game));
}

function getTotalStages() {
  return SLOT_ORDER.length;
}

function getCurrentStage(game) {
  return game.currentStage || null;
}

function selectNextStage(game) {
  const state = getEventState(game);
  const forcedEventId = game.nextEventId;
  game.nextEventId = null;

  if (forcedEventId) {
    const forcedEvent = getCompatibleEventById(ALL_STAGES, forcedEventId, game.rel, state);
    if (forcedEvent) return forcedEvent;
  }

  const slot = SLOT_ORDER[game.stageIndex];
  return slot ? selectEventForSlot(ALL_STAGES, slot, game.rel, state) : null;
}

function applyStateEffects(lifeState, effects) {
  for (const [key, value] of Object.entries(effects)) {
    if (key === 'traits') {
      const addedTraits = Array.isArray(value) ? value : [value];
      lifeState.traits = [...new Set([...lifeState.traits, ...addedTraits])];
      continue;
    }
    if (typeof value === 'number' && typeof lifeState[key] === 'number') {
      lifeState[key] += value;
    } else if (typeof value === 'boolean' || typeof value === 'string') {
      lifeState[key] = value;
    }
  }
}

function applyChoiceStateEffects(game, optionA, optionB) {
  const effectsA = optionA.stateEffects || {};
  const effectsB = optionB.stateEffects || {};
  const sameChoice = optionA.id === optionB.id;
  const merged = {};

  for (const key of new Set([...Object.keys(effectsA), ...Object.keys(effectsB)])) {
    const valueA = effectsA[key];
    const valueB = effectsB[key];
    if (sameChoice || valueB === undefined) merged[key] = valueA;
    else if (valueA === undefined) merged[key] = valueB;
    else if (typeof valueA === 'number' && typeof valueB === 'number') merged[key] = (valueA + valueB) / 2;
  }

  applyStateEffects(game.lifeState, merged);
}

function createGame(rel, name) {
  let code;
  do {
    code = genCode();
  } while (games.has(code));

  const game = {
    code,
    rel,
    phase: 'waiting', // waiting -> choosing -> outcome -> finished
    stageIndex: 0,
    stats: initialStats(),
    lifeState: {
      age: 8,
      stress: 25,
      intelligence: 50,
      reputation: 50,
      etudes: 'college',
      metier: null,
      mariage: false,
      enfants: 0,
      entreprise: false,
      traits: ['humour'],
    },
    players: {
      A: { name, connected: true },
      B: { name: null, connected: false },
    },
    sockets: { A: null, B: null }, // socket.id courant par slot
    pending: { A: null, B: null },
    lastOutcome: null,
    history: [],
    ending: null,
    badges: [],
    currentStage: null,
    nextEventId: null,
    createdAt: Date.now(),
  };
  game.currentStage = selectNextStage(game);
  games.set(code, game);
  return game;
}

function getGame(code) {
  return games.get(code);
}

function joinGame(code, name) {
  const game = games.get(code);
  if (!game) return { error: 'introuvable' };
  if (game.players.B.joined) return { error: 'complet' };
  if (game.players.B.name) return { error: 'complet' };
  game.players.B = { name, connected: true };
  game.phase = 'choosing';
  return { game, slot: 'B' };
}

function attachSocket(game, slot, socketId) {
  game.sockets[slot] = socketId;
  game.players[slot].connected = true;
}

function markDisconnected(game, slot) {
  if (game.sockets[slot]) {
    game.players[slot].connected = false;
    game.sockets[slot] = null;
  }
}

// Enregistre le choix d'un joueur. Idempotent : un second appel du même
// joueur pour la même étape est ignoré (pas de changement d'avis en cours
// de route, et surtout pas de double-application d'effets).
function selectOption(game, slot, optionId) {
  if (game.phase !== 'choosing') return { error: 'phase_invalide' };
  const stage = getCurrentStage(game);
  if (!stage) return { error: 'etape_introuvable' };
  const valid = stage.options.some((o) => o.id === optionId);
  if (!valid) return { error: 'option_invalide' };
  if (game.pending[slot]) return { error: 'deja_choisi' };

  game.pending[slot] = optionId;

  const otherSlot = slot === 'A' ? 'B' : 'A';
  if (game.pending[otherSlot]) {
    // Les deux ont choisi : on calcule l'issue une seule fois, tout de suite,
    // de façon synchrone (Node est mono-thread : aucune autre requête ne
    // peut s'intercaler ici), donc pas de risque de double calcul.
    const outcome = computeStageOutcome(stage, game.stats, game.pending.A, game.pending.B);
    game.stats = outcome.newStats;
    game.history.push(outcome);
    applyChoiceStateEffects(game, outcome.optionA, outcome.optionB);
    const sharedNextEvent = outcome.optionA.nextEvents?.find((eventId) => outcome.optionB.nextEvents?.includes(eventId));
    game.nextEventId = sharedNextEvent || null;
    game.lastOutcome = outcome;
    game.phase = 'outcome';
  }

  return { game };
}

// Fait avancer la partie à l'étape suivante (ou vers la fin). Protégé par
// une vérification de phase : si les deux joueurs cliquent "suite" au même
// instant, seul le premier appel (traité en un seul tick JS) fait quelque
// chose ; le second est un no-op silencieux.
function advanceStage(game) {
  if (game.phase !== 'outcome') return { error: 'phase_invalide' };

  game.pending = { A: null, B: null };
  game.lastOutcome = null;
  game.stageIndex += 1;
  game.lifeState.age += 5;

  if (game.stageIndex >= SLOT_ORDER.length) {
    game.ending = computeEnding(game.stats);
    game.badges = computeBadges(game.history, game.stats);
    game.phase = 'finished';
  } else {
    game.currentStage = selectNextStage(game);
    if (!game.currentStage) return { error: 'etape_introuvable' };
    game.phase = 'choosing';
  }

  return { game };
}

function relLabel(rel) {
  return REL_LABELS[rel] || rel;
}

module.exports = {
  createGame,
  getGame,
  joinGame,
  attachSocket,
  markDisconnected,
  getGameStages,
  getTotalStages,
  getCurrentStage,
  selectOption,
  advanceStage,
  relLabel,
};
