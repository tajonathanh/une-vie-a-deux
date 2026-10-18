'use strict';

const { customAlphabet } = require('nanoid');
const {
  REL_LABELS, BODY_STATS, otherSlot, createDuo, buildContext, resolveChoice, assignPerspectiveMap, applyEffects, killPlayer,
  updateDuoStatus,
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
// `view` = ce que le joueur voit (sa perspective pour un duo, sinon l'événement).
function isEligible(event, game, slot, view = event) {
  if (event.relationTypes && !event.relationTypes.includes(game.rel)) return false;
  const ctx = buildContext(game, slot);
  if (!areConditionsMet(event.conditions, ctx)) return false;
  if (!view.options.some((o) => areConditionsMet(o.conditions, ctx))) return false;
  const texts = [view.title, view.description, ...view.options.flatMap((o) => [o.t, o.d])];
  return canRender(texts.filter(Boolean), game, slot);
}

const isSoloCandidate = (event, game, slot, chaos = false) =>
  event.target === 'solo' && (event.category === 'chaos') === chaos && isEligible(event, game, slot);

const viewOf = (event, map, slot) => (map ? event.perspectives[map[slot]] : event);
const isDuoEligible = (event, game, map) =>
  event.target === 'duo' && SLOTS.every((s) => isEligible(event, game, s, viewOf(event, map, s)));
// Jouable dans au moins une répartition des rôles (une seule si pas de perspectives).
const isDuoCandidate = (event, game) => (event.hasPerspectives
  ? [{ A: 'p1', B: 'p2' }, { A: 'p2', B: 'p1' }].some((m) => isDuoEligible(event, game, m))
  : isDuoEligible(event, game, null));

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
    duoEvent: null, // { eventId, perspectiveMap, answers: { A, B } }
    nextDuoEventId: null,
    seenDuo: [], // événements duo déjà joués dans cette partie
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
    // Chaos : plus il y a de rivalité, plus le monde déraille (max 50 %).
    if (random() < Math.min(0.5, 0.1 * (1 + game.duo.rivalite / 50))) {
      const queued = p.queue.map((q) => q.eventId);
      const pool = events.filter((e) => !queued.includes(e.id) && isSoloCandidate(e, game, slot, true));
      p.queue.push(...drawEvents(pool, 1, p.seen, random).map((e) => ({ eventId: e.id, from: null })));
    }
  }
  drawDuoEvent(game, random);
}

// Un événement duo par tour au plus : la suite forcée d'un duo précédent passe
// avant le tirage (sans dépendre du jet de 30 %).
function drawDuoEvent(game, random) {
  const { events, eventsById } = getContent();
  const forced = eventsById.get(game.nextDuoEventId);
  game.duoEvent = null;
  game.nextDuoEventId = null;
  if (!SLOTS.every((s) => game.players[s].vivant)) return;
  const roll = random();
  let event = forced && isDuoCandidate(forced, game) ? forced : null;
  if (!event && roll < 0.3) [event] = drawEvents(events.filter((e) => isDuoCandidate(e, game)), 1, game.seenDuo, random);
  if (!event) return;
  let map = assignPerspectiveMap(event, random);
  if (map && !isDuoEligible(event, game, map)) map = { A: map.B, B: map.A };
  game.duoEvent = { eventId: event.id, perspectiveMap: map, answers: { A: null, B: null } };
}

// Réaction : un choix de `fromSlot` déclenche un événement chez l'autre.
// Prêt → au tour suivant ; mort → perdu.
function queueReaction(game, fromSlot, eventId) {
  const to = game.players[otherSlot(fromSlot)];
  if (!getContent().eventsById.has(eventId) || !to.vivant) return;
  (to.ready ? to.deferred : to.queue).push({ eventId, from: fromSlot });
}

// nextEvents : solo/réaction → différé du joueur ; duo (parmi `duoIds`) → prochain duo.
function routeNext(game, slot, ids, duoIds = ids) {
  const { eventsById } = getContent();
  const p = game.players[slot];
  const next = ids.find((id) => eventsById.has(id) && ['solo', 'reaction'].includes(eventsById.get(id).target)
    && isEligible(eventsById.get(id), game, slot));
  if (p.vivant && next) p.deferred.push({ eventId: next, from: null });
  const duo = duoIds.find((id) => eventsById.has(id) && eventsById.get(id).target === 'duo');
  if (duo) game.nextDuoEventId = duo;
}

// "(+5 bonheur, −2000 €)" ; vide si rien n'a bougé.
function deltasSummary(deltas) {
  const parts = Object.entries(deltas)
    .filter(([, v]) => typeof v === 'number' && v !== 0)
    .map(([k, v]) => `${v > 0 ? '+' : '−'}${Math.abs(v)} ${k === 'argent' ? '€' : k}`);
  return parts.length ? ` (${parts.join(', ')})` : '';
}

// Applique un choix/une action déjà résolu (`res` de resolveChoice) pour `slot` :
// effets, ligne de résultat, moment marquant, réaction chez l'autre.
function play(game, slot, res, title, cause, random) {
  const p = game.players[slot];
  const { deltas } = applyEffects(game, slot, res.effects, getContent(), { cause }, random);
  const line = renderText(res.text || title, game, slot) + deltasSummary(deltas);
  p.results.push(line);
  if (res.improbable) p.moments.push({ age: p.age, text: line });
  if (res.notifyOther) queueReaction(game, slot, res.notifyOther);
}

// Les deux ont répondu : chacun subit ses effets perso ; les effets duo.* des deux
// choix sont moyennés et appliqués une seule fois.
function resolveDuoEvent(game, random) {
  const { eventsById } = getContent();
  const { eventId, perspectiveMap: map, answers } = game.duoEvent;
  const event = eventsById.get(eventId);
  game.duoEvent = null;
  if (!game.seenDuo.includes(eventId)) game.seenDuo.push(eventId);
  const cause = event.causeMort || event.title;
  const sums = {};
  const shared = {};
  const choices = {};
  for (const slot of SLOTS) {
    const choice = viewOf(event, map, slot).options.find((o) => o.id === answers[slot]);
    const res = resolveChoice(choice, random);
    const own = {};
    for (const [k, v] of Object.entries(res.effects || {})) {
      if (!k.startsWith('duo.')) own[k] = v;
      // duo.dette est stockée du point de vue de A : on retourne celle de B.
      else if (typeof v === 'number') sums[k] = (sums[k] || 0) + (k === 'duo.dette' && slot === 'B' ? -v : v);
      else if (!(k in shared)) shared[k] = v; // non numérique : A prioritaire
    }
    choices[slot] = choice;
    play(game, slot, { ...res, effects: own }, choice.t, cause, random);
  }
  for (const [k, v] of Object.entries(sums)) shared[k] = Math.round(v / 2);
  if (!map) shared['duo.complicite'] = (shared['duo.complicite'] || 0) + (answers.A === answers.B ? 5 : -3);
  applyEffects(game, 'A', shared, getContent(), { cause }, random);
  const common = choices.A.nextEvents.filter((id) => choices.B.nextEvents.includes(id));
  for (const slot of SLOTS) routeNext(game, slot, choices[slot].nextEvents, common);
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
  // Duo devenu injouable pour qui n'a pas encore répondu : abandonné (sinon blocage).
  // shortcut: un mort annule aussi le duo ; Task 11 le résoudra avec une seule réponse.
  const d = game.duoEvent;
  const duoEv = d && eventsById.get(d.eventId);
  if (d && SLOTS.some((s) => d.answers[s] === null
    && (!game.players[s].vivant || !isEligible(duoEv, game, s, viewOf(duoEv, d.perspectiveMap, s))))) {
    game.duoEvent = null;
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
  play(game, slot, resolveChoice(choice, random), choice.t, event.causeMort || event.title, random);
  routeNext(game, slot, choice.nextEvents);
  settle(game, random);
  return { ok: true };
}

function answerDuoEvent(game, slot, choiceId, random = Math.random) {
  if (game.phase !== 'playing') return { error: 'phase_invalide' };
  const d = game.duoEvent;
  if (!d) return { error: 'pas_d_evenement_duo' };
  if (d.answers[slot] !== null) return { error: 'deja_repondu' };
  if (!game.players[slot].vivant) return { error: 'mort' };
  const event = getContent().eventsById.get(d.eventId);
  const choice = viewOf(event, d.perspectiveMap, slot).options.find((o) => o.id === choiceId);
  if (!choice || !areConditionsMet(choice.conditions, buildContext(game, slot))) return { error: 'option_invalide' };

  d.answers[slot] = choiceId;
  if (SLOTS.every((s) => d.answers[s] !== null)) resolveDuoEvent(game, random);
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
  play(game, slot, resolveChoice(action, random), action.title, action.causeMort || action.title, random);
  settle(game, random);
  return { ok: true };
}

function setReady(game, slot, turn, random = Math.random) {
  if (game.phase !== 'playing') return { error: 'phase_invalide' };
  if (turn !== game.turn) return { ok: true }; // clic d'un tour déjà passé
  const p = game.players[slot];
  if (p.queue.length) return { error: 'evenements_en_attente' };
  if (game.duoEvent && game.duoEvent.answers[slot] === null) return { error: 'evenement_duo_en_attente' };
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
  answerDuoEvent,
  queueReaction,
  doAction,
  setReady,
  endTurn,
  finishGame,
  relLabel,
  _setContent,
};
