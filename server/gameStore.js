'use strict';

const { customAlphabet } = require('nanoid');
const {
  REL_LABELS, BODY_STATS, createDuo, buildContext, resolveChoice, applyEffects, killPlayer, updateDuoStatus,
} = require('./gameLogic');
const { loadContent } = require('./services/contentLoader');
const { areConditionsMet } = require('./services/conditionChecker');
const { drawEvents } = require('./services/eventEngine');
const { createPlayer, renderText, canRender } = require('./services/npcs');
const { findAvailableAction } = require('./services/actions');
const { yearStep, deathProbability, pickDeathCause } = require('./services/death');

const ACTIONS_PER_TURN = 3;
const MAX_AGE = 110;
const SLOTS = ['A', 'B'];

// Alphabet sans caractères ambigus (pas de 0/O, 1/I) : plus fiable à se dicter à l'oral.
const genCode = customAlphabet('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 6);

const games = new Map(); // code -> game

// Contenu chargé au premier usage : les tests peuvent injecter le leur avant.
let content = null;
const getContent = () => content || (content = loadContent());
function _setContent(c) { content = c; } // tests uniquement ; null = recharger le vrai contenu

function newPlayer(nom, random) {
  return {
    ...createPlayer(nom, getContent(), random),
    connected: true,
    queue: [], deferred: [], seen: [], actionsLeft: 0, ready: false, results: [],
  };
}

// Un événement est jouable pour ce joueur maintenant (relation, conditions, au moins
// une option valide, textes rendables) ; sinon il bloquerait la file.
function isEligible(event, game, slot) {
  if (event.relationTypes && !event.relationTypes.includes(game.rel)) return false;
  const ctx = buildContext(game, slot);
  if (!areConditionsMet(event.conditions, ctx)) return false;
  if (!event.options.some((o) => areConditionsMet(o.conditions, ctx))) return false;
  const texts = [event.title, event.description, ...event.options.flatMap((o) => [o.t, o.d])];
  return canRender(texts.filter(Boolean), game, slot);
}

const isSoloCandidate = (event, game, slot) =>
  event.target === 'solo' && event.category !== 'chaos' && isEligible(event, game, slot);

function createGame(rel, nom, random = Math.random) {
  let code;
  do {
    code = genCode();
  } while (games.has(code));

  const game = {
    code,
    rel,
    phase: 'waiting', // waiting -> playing -> finished
    turn: 0,
    duo: null,
    players: { A: newPlayer(nom, random), B: null },
    sockets: { A: null, B: null }, // socket.id courant par slot
    createdAt: Date.now(),
  };
  games.set(code, game);
  return game;
}

function getGame(code) {
  return games.get(code);
}

function joinGame(code, nom, random = Math.random) {
  const game = games.get(code);
  if (!game) return { error: 'introuvable' };
  if (game.players.B) return { error: 'complet' };
  game.players.B = newPlayer(nom, random);
  game.duo = createDuo(game.rel);
  game.phase = 'playing';
  game.turn = 1;
  startTurn(game, random);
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

// Un mort n'a plus rien à jouer ce tour-ci (les actions de fantôme arrivent plus tard).
function clearTurn(player) {
  player.queue = [];
  player.actionsLeft = 0;
  player.ready = true;
}

function startTurn(game, random = Math.random) {
  const { events, eventsById } = getContent();
  for (const slot of SLOTS) {
    const p = game.players[slot];
    p.results = [];
    if (!p.vivant) { clearTurn(p); p.deferred = []; continue; }
    const deferred = p.deferred.filter((q) => eventsById.has(q.eventId) && isEligible(eventsById.get(q.eventId), game, slot));
    const r = random();
    const count = r < 0.3 ? 0 : r < 0.8 ? 1 : 2;
    const exclude = [...p.seen, ...deferred.map((q) => q.eventId)];
    const drawn = drawEvents(events.filter((e) => isSoloCandidate(e, game, slot)), count, exclude, random);
    p.queue = [...deferred, ...drawn.map((e) => ({ eventId: e.id, from: null }))];
    p.deferred = [];
    p.actionsLeft = ACTIONS_PER_TURN;
    p.ready = false;
  }
}

// "(+5 bonheur, −2000 €)" ; vide si rien n'a bougé.
function deltasSummary(deltas) {
  const parts = Object.entries(deltas)
    .filter(([, v]) => typeof v === 'number' && v !== 0)
    .map(([k, v]) => `${v > 0 ? '+' : '−'}${Math.abs(v)} ${k === 'argent' ? '€' : k}`);
  return parts.length ? ` (${parts.join(', ')})` : '';
}

// Résout un choix/une action pour `slot` : effets, ligne de résultat, moment marquant.
function play(game, slot, choice, title, cause, random) {
  const p = game.players[slot];
  const res = resolveChoice(choice, random);
  const { deltas } = applyEffects(game, slot, res.effects, getContent(), { cause }, random);
  const line = renderText(res.text || title, game, slot) + deltasSummary(deltas);
  p.results.push(line);
  if (res.improbable) p.moments.push({ age: p.age, text: line });
}

// Après des effets : on retire les événements devenus injouables, un mort est prêt
// d'office ; deux morts = fin ; tous prêts = fin de tour.
function settle(game, random) {
  const { eventsById } = getContent();
  for (const slot of SLOTS) {
    const p = game.players[slot];
    if (!p.vivant) { clearTurn(p); continue; }
    p.queue = p.queue.filter((q) => eventsById.has(q.eventId) && isEligible(eventsById.get(q.eventId), game, slot));
  }
  if (SLOTS.every((s) => !game.players[s].vivant)) return finishGame(game);
  if (SLOTS.every((s) => game.players[s].ready)) endTurn(game, random);
}

function answerEvent(game, slot, eventId, choiceId, random = Math.random) {
  if (game.phase !== 'playing') return { error: 'phase_invalide' };
  const p = game.players[slot];
  if (!p.queue.length || p.queue[0].eventId !== eventId) return { error: 'evenement_invalide' };
  const { eventsById } = getContent();
  const event = eventsById.get(eventId);
  const choice = event.options.find((o) => o.id === choiceId);
  if (!choice || !areConditionsMet(choice.conditions, buildContext(game, slot))) return { error: 'option_invalide' };

  p.queue.shift();
  if (!p.seen.includes(eventId)) p.seen.push(eventId);
  play(game, slot, choice, choice.t, event.causeMort || event.title, random);
  if (p.vivant) {
    const next = choice.nextEvents.find((id) => eventsById.has(id) && isEligible(eventsById.get(id), game, slot));
    if (next) p.deferred.push({ eventId: next, from: null });
  }
  settle(game, random);
  return { ok: true };
}

function doAction(game, slot, actionId, random = Math.random) {
  if (game.phase !== 'playing') return { error: 'phase_invalide' };
  const p = game.players[slot];
  if (p.queue.length) return { error: 'evenements_en_attente' };
  if (p.actionsLeft <= 0) return { error: 'plus_d_actions' };
  const action = findAvailableAction(getContent(), game, slot, actionId);
  if (!action) return { error: 'action_invalide' };

  p.actionsLeft -= 1;
  play(game, slot, action, action.title, action.causeMort || action.title, random);
  settle(game, random);
  return { ok: true };
}

function setReady(game, slot, turn, random = Math.random) {
  if (game.phase !== 'playing') return { error: 'phase_invalide' };
  if (turn !== game.turn) return { ok: true }; // clic d'un tour déjà passé
  const p = game.players[slot];
  if (p.queue.length) return { error: 'evenements_en_attente' };
  if (p.ready) return { ok: true };
  p.ready = true;
  settle(game, random);
  return { ok: true };
}

function oldAgeDeath(game, slot, random) {
  const cause = pickDeathCause('mort de vieillesse', getContent().deaths, buildContext(game, slot), random);
  killPlayer(game, slot, renderText(cause, game, slot));
}

function endTurn(game, random = Math.random) {
  if (game.phase !== 'playing') return;
  const bothAlive = SLOTS.every((s) => game.players[s].vivant);
  const years = yearStep(game.players.A.age, bothAlive);
  for (let y = 0; y < years && game.players.A.age < MAX_AGE; y += 1) {
    for (const slot of SLOTS) {
      const p = game.players[slot];
      p.age += 1; // les fantômes vieillissent aussi (affichage)
      if (!p.vivant) continue;
      if (p.prison > 0) p.prison -= 1;
      else { p.argent += p.salaire; p.argentMax = Math.max(p.argentMax, p.argent); }
      if (p.age > 70) p.sante = Math.max(0, p.sante - 2);
      else if (p.age > 40) p.sante = Math.max(0, p.sante - 1);
      if (p.sante <= 0 || random() < deathProbability(p.age, p.sante)) oldAgeDeath(game, slot, random);
    }
  }

  // L'échange de corps ne dure qu'un tour.
  if (game.duo.flags.includes('echange_corps')) {
    const [a, b] = [game.players.A, game.players.B];
    for (const s of BODY_STATS) [a[s], b[s]] = [b[s], a[s]];
    game.duo.flags = game.duo.flags.filter((f) => f !== 'echange_corps');
  }
  updateDuoStatus(game.duo);
  game.turn += 1;

  if (game.players.A.age >= MAX_AGE) {
    for (const slot of SLOTS) killPlayer(game, slot, `a atteint ${MAX_AGE} ans`);
  }
  if (SLOTS.every((s) => !game.players[s].vivant)) return finishGame(game);
  startTurn(game, random);
}

// Fin de partie minimale ; la vraie conclusion (titres, badges...) viendra s'y greffer.
function finishGame(game) {
  game.phase = 'finished';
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
  startTurn,
  answerEvent,
  doAction,
  setReady,
  endTurn,
  finishGame,
  relLabel,
  _setContent,
};
