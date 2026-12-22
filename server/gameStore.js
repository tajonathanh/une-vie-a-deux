'use strict';

const { customAlphabet, nanoid } = require('nanoid');
const {
  REL_LABELS, BODY_STATS, otherSlot, createDuo, buildContext, resolveChoice, assignPerspectiveMap, applyEffects, killPlayer,
  updateDuoStatus, rollValue, livingCost,
} = require('./gameLogic');
const { loadContent } = require('./services/contentLoader');
const { areConditionsMet } = require('./services/conditionChecker');
const { drawEvents } = require('./services/eventEngine');
const { createPlayer, renderText, canRender } = require('./services/npcs');
const { findAvailableAction } = require('./services/actions');
const { yearStep, deathProbability, pickDeathCause } = require('./services/death');
const { evaluateBadges } = require('./services/badges');
const { computeFinalScore } = require('./services/scoring');
const leaderboards = require('./services/leaderboard');
const { isOffensive } = require('./services/nameFilter');

const ACTIONS_PER_TURN = 3;
const MAX_AGE = 110;
const SLOTS = ['A', 'B'];
const MAX_GAMES = 500; // garde-fou mémoire d'un serveur public

// Alphabet sans caractères ambigus (pas de 0/O, 1/I) : plus fiable à se dicter à l'oral.
const genCode = customAlphabet('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 6);

const games = new Map(); // code -> game

// Contenu chargé au premier usage : les tests peuvent injecter le leur avant.
let content = null;
const getContent = () => content || (content = loadContent());
function _setContent(c) { content = c; } // tests uniquement ; null = recharger le vrai contenu
let leaderboard = leaderboards.default;
function _setLeaderboard(lb) { leaderboard = lb; } // tests uniquement : jamais d'écriture dans server/runtime/
let stats = require('./services/stats').default;
function _setStats(s) { stats = s; } // tests uniquement : jamais d'Upstash réel
let traces = require('./services/traces').default;
function _setTraces(t) { traces = t; } // tests uniquement : jamais d'Upstash réel

function newPlayer(nom, random) {
  return {
    ...createPlayer(nom, getContent(), random),
    connected: true,
    queue: [], deferred: [], seen: [], actionsLeft: 0, ready: false, results: [], duoReveal: null, enterre: false,
  };
}

// Un événement est jouable pour ce joueur maintenant (relation, conditions, au moins
// une option valide, textes rendables) ; sinon il bloquerait la file.
// `view` = ce que le joueur voit (sa perspective pour un duo, sinon l'événement).
function isEligible(event, game, slot, view = event) {
  // En prison, seuls les événements qui parlent de prison (et les réactions de l'autre) passent.
  if (game.players[slot].prison > 0 && event.target !== 'reaction' && event.conditions.prison === undefined) return false;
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
  if (games.size >= MAX_GAMES) return { error: 'serveur_plein' };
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
    ending: null, // rempli par finishGame
    players: { A: newPlayer(nom, random), B: null },
    sockets: { A: null, B: null }, // socket.id courant par slot
    tokens: { A: nanoid(), B: null }, // secret de reprise par slot, jamais envoyé dans l'état
    left: { A: false, B: false }, // a quitté pour de bon (contrairement à une déconnexion)
    emptySince: null, // date depuis laquelle plus aucun joueur n'est connecté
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
  game.tokens.B = nanoid();
  game.duo = createDuo(game.rel);
  game.phase = 'playing';
  game.turn = 1;
  game.startedAt = Date.now();
  stats.recordStart();
  traces.begin(game);
  startTurn(game, random);
  return { game, slot: 'B' };
}

function attachSocket(game, slot, socketId) {
  game.sockets[slot] = socketId;
  game.players[slot].connected = true;
  game.emptySince = null;
}

function markDisconnected(game, slot) {
  if (game.sockets[slot]) {
    game.players[slot].connected = false;
    game.sockets[slot] = null;
    if (!SLOTS.some((s) => game.sockets[s])) game.emptySince = Date.now();
  }
}

// Départ volontaire et définitif. Un vivant qui part arrête la partie (l'autre est prévenu) ;
// un fantôme est « prêt » d'office, pour que le survivant finisse sa vie.
function leaveGame(game, slot, random = Math.random) {
  markDisconnected(game, slot);
  game.left[slot] = true;
  if (SLOTS.every((s) => !game.players[s] || game.left[s])) {
    traces.flush(game, 'abandoned'); // sans effet si finie ou jamais démarrée
    games.delete(game.code);
  } else if (game.phase === 'playing' && !game.players[slot].vivant) {
    game.players[slot].ready = true;
    settle(game, random);
  }
  return { ok: true };
}

// Une partie sans aucun joueur connecté depuis plus de `ttl` ms est oubliée (finie ou abandonnée).
function sweepGames(now = Date.now(), ttl = 30 * 60 * 1000) {
  for (const [code, game] of games) {
    if (game.emptySince !== null && now - game.emptySince > ttl) {
      traces.flush(game, 'abandoned'); // sans effet si finie (déjà envoyée) ou jamais démarrée
      games.delete(code);
    }
  }
}

// Mort fraîche : plus rien à jouer ce tour-ci ; le survivant aura les funérailles
// en tête de son prochain tour (une seule fois par mort).
function buryDead(game) {
  for (const slot of SLOTS) {
    const p = game.players[slot];
    if (p.vivant || p.enterre) continue;
    Object.assign(p, { queue: [], actionsLeft: 0, ready: true, enterre: true });
    const other = game.players[otherSlot(slot)];
    if (other.vivant) other.deferred.unshift({ eventId: 'funerailles', from: null });
  }
}

function startTurn(game, random = Math.random) {
  const { events, eventsById } = getContent();
  for (const slot of SLOTS) {
    const p = game.players[slot];
    p.results = [];
    p.duoReveal = null; // visible jusqu'ici (y compris après un rejoin), effacé à l'affichage du tour suivant
    // Fantôme : une seule action, aucun événement.
    if (!p.vivant) { Object.assign(p, { queue: [], deferred: [], actionsLeft: 1, ready: game.left[slot] }); continue; }
    const deferred = p.deferred.filter((q) => eventsById.has(q.eventId) && isEligible(eventsById.get(q.eventId), game, slot));
    const r = random();
    const count = r < 0.3 ? 0 : r < 0.8 ? 1 : 2;
    // Aussi exclus : événements déjà vus ou déjà en file chez l'autre joueur (hors répétables, gardés par drawEvents).
    const exclude = [...p.seen, ...game.players[otherSlot(slot)].seen, ...game.players[otherSlot(slot)].queue.map((q) => q.eventId), ...deferred.map((q) => q.eventId)];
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
  let event = forced && isDuoCandidate(forced, game) && (forced.repeatable || !game.seenDuo.includes(forced.id)) ? forced : null;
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
const LABELS = {
  sante: 'santé', celebrite: 'célébrité', argent: '€', 'duo.complicite': 'complicité', 'duo.confiance': 'confiance',
  'duo.rivalite': 'rivalité', 'duo.dette': '€ de dette', 'autre.argent': '€ pour {autre}', prison: 'an(s) de prison', enfants: 'enfant(s)',
};
const label = (k) => LABELS[k] || (k.startsWith('autre.') ? `${LABELS[k.slice(6)] || k.slice(6)} de {autre}` : k);

function deltasSummary(deltas, game, slot) {
  const parts = Object.entries(deltas)
    .filter(([, v]) => typeof v === 'number' && v !== 0)
    .map(([k, v]) => `${v > 0 ? '+' : '−'}${Math.abs(v)} ${renderText(label(k), game, slot)}`);
  return parts.length ? ` (${parts.join(', ')})` : '';
}

// Applique un choix/une action déjà résolu (`res` de resolveChoice) pour `slot` :
// effets, ligne de résultat, moment marquant, réaction chez l'autre.
function play(game, slot, res, title, cause, random, source) {
  const p = game.players[slot];
  const { deltas } = applyEffects(game, slot, res.effects, getContent(), { cause: renderText(cause, game, slot), source }, random);
  const line = renderText(res.text || title, game, slot) + deltasSummary(deltas, game, slot);
  p.results.push(line);
  if (res.improbable) p.moments.push({ age: p.age, text: line });
  if (res.notifyOther) queueReaction(game, slot, res.notifyOther);
}

// Les vivants ont répondu : chacun subit ses effets perso ; les effets duo.* des deux
// choix sont moyennés et appliqués une seule fois. Si l'un est mort, seul le survivant
// compte (rien pour le mort, duo.* non moyennés, ni bonus ni malus).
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
  const slots = SLOTS.filter((s) => game.players[s].vivant);
  const solo = slots.length === 1;
  for (const slot of slots) {
    const choice = viewOf(event, map, slot).options.find((o) => o.id === answers[slot]);
    const res = resolveChoice(choice, random);
    const own = {};
    for (const [k, raw] of Object.entries(res.effects || {})) {
      const v = k.startsWith('duo.') ? rollValue(k, raw, random) : raw;
      if (!k.startsWith('duo.')) own[k] = v;
      // duo.dette est stockée du point de vue de A : on retourne celle de B.
      else if (typeof v === 'number') sums[k] = (sums[k] || 0) + (k === 'duo.dette' && slot === 'B' ? -v : v);
      else if (!(k in shared)) shared[k] = v; // non numérique : A prioritaire
    }
    choices[slot] = choice;
    play(game, slot, { ...res, effects: own }, choice.t, cause, random);
  }
  for (const [k, v] of Object.entries(sums)) shared[k] = solo ? v : Math.round(v / 2);
  if (!map && !solo) shared['duo.complicite'] = (shared['duo.complicite'] || 0) + (answers.A === answers.B ? 5 : -3);
  const complBefore = game.duo.complicite;
  // shortcut: cause rendue du point de vue de A, même si l'effet partagé tue B ; à séparer si un duo.* mortel apparaît.
  applyEffects(game, 'A', shared, getContent(), { cause: renderText(cause, game, 'A') }, random);
  if (!solo) {
    const agree = answers.A === answers.B;
    const lines = (getContent().duoReveals || {})[agree ? 'accord' : 'desaccord'] || [];
    const pick = Math.floor(Math.random() * lines.length); // texte seulement : ne pas décaler le hasard du moteur
    const complicite = game.duo.complicite - complBefore; // variation réellement appliquée (bornes comprises)
    for (const slot of slots) {
      game.players[slot].duoReveal = {
        title: renderText(viewOf(event, map, slot).title, game, slot),
        mine: renderText(choices[slot].t, game, slot),
        other: renderText(choices[otherSlot(slot)].t, game, slot),
        agree,
        line: lines.length ? renderText(lines[pick], game, slot) : '',
        complicite,
      };
    }
  }
  const common = solo ? [] : choices.A.nextEvents.filter((id) => choices.B.nextEvents.includes(id));
  for (const slot of slots) routeNext(game, slot, choices[slot].nextEvents, common);
}

// Après des effets : le duo se résout dès que tous les vivants ont répondu, on retire
// les événements devenus injouables, un mort frais est prêt d'office ; deux morts = fin ;
// tous prêts = fin de tour.
function settle(game, random) {
  const { eventsById } = getContent();
  const alive = (s) => game.players[s].vivant;
  const d = game.duoEvent;
  if (d) {
    const duoEv = eventsById.get(d.eventId);
    // Devenu injouable pour un vivant qui n'a pas répondu : abandonné (sinon blocage).
    if (SLOTS.some((s) => d.answers[s] === null && alive(s) && !isEligible(duoEv, game, s, viewOf(duoEv, d.perspectiveMap, s)))) {
      game.duoEvent = null;
    } else if (SLOTS.some(alive) && SLOTS.every((s) => d.answers[s] !== null || !alive(s))) resolveDuoEvent(game, random);
  }
  for (const slot of SLOTS) {
    const p = game.players[slot];
    if (p.vivant) p.queue = p.queue.filter((q) => eventsById.has(q.eventId) && isEligible(eventsById.get(q.eventId), game, slot));
  }
  buryDead(game);
  if (!SLOTS.some(alive)) return finishGame(game, random);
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

  traces.record(game, slot, { k: 'event', id: eventId, c: choiceId });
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

  traces.record(game, slot, { k: 'duo', id: d.eventId, c: choiceId });
  d.answers[slot] = choiceId;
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

  traces.record(game, slot, { k: 'action', id: actionId, c: null }); // c : l'issue tirée n'est pas exposée par resolveChoice
  p.actionsLeft -= 1;
  play(game, slot, resolveChoice(action, random), action.title, action.causeMort || action.title, random, 'action');
  if (!p.vivant) p.ready = true; // fantôme : une action puis prêt d'office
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
  traces.record(game, slot, { k: 'ready', id: null, c: null });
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
  const paidYears = { A: 0, B: 0 }; // années libres et vivantes : seules elles coûtent le train de vie
  for (let y = 0; y < years && game.players.A.age < MAX_AGE; y += 1) {
    for (const slot of SLOTS) {
      const p = game.players[slot];
      p.age += 1; // les fantômes vieillissent aussi (affichage)
      if (!p.vivant) continue;
      if (p.prison > 0) p.prison -= 1;
      else { p.argent += p.salaire; p.argentMax = Math.max(p.argentMax, p.argent); paidYears[slot] += 1; }
      if (p.age > 70) p.sante = Math.max(0, p.sante - 2);
      else if (p.age > 40) p.sante = Math.max(0, p.sante - 1);
      if (p.sante <= 0 || random() < deathProbability(p.age, p.sante)) oldAgeDeath(game, slot, random);
    }
  }

  // Train de vie : un seul prélèvement par tour (sur l'argent après salaire).
  const costs = {};
  for (const slot of SLOTS) {
    const p = game.players[slot];
    costs[slot] = p.vivant ? livingCost(p.argent, paidYears[slot]) : 0;
    p.argent -= costs[slot];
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
  buryDead(game);
  if (SLOTS.every((s) => !game.players[s].vivant)) return finishGame(game, random);
  startTurn(game, random);
  for (const slot of SLOTS) { // après startTurn, qui vide les résultats
    if (costs[slot] > 0) game.players[slot].results.push(`Train de vie : −${costs[slot].toLocaleString('fr-FR')} €`);
  }
}

const momentText = (m) => (typeof m === 'string' ? m : m.text);

function obituary(p, content, random) {
  const moments = p.moments.filter((m) => !m.mort);
  const m = moments.length ? moments[Math.floor(random() * moments.length)] : null;
  return {
    nom: p.nom, age: p.ageMort ?? p.age, causeMort: p.causeMort, metier: content.jobsById.get(p.metier)?.label ?? null,
    argent: p.argent, casier: p.casier, enfants: p.enfants, moment: m && momentText(m),
  };
}

// Fin de partie : nécrologies, titre du duo, badges, score et classement. Idempotente
// (un seul ajout au classement).
function finishGame(game, random = Math.random) {
  game.phase = 'finished';
  if (game.ending) return;
  traces.flush(game, 'finished');
  const content = getContent();
  const { A, B } = game.players;
  const badges = {};
  const obituaries = {};
  for (const slot of SLOTS) {
    const p = game.players[slot];
    badges[slot] = evaluateBadges(content.badges, { ...buildContext(game, slot), causeMort: p.causeMort });
    obituaries[slot] = obituary(p, content, random);
  }
  const titleCtx = { duo: game.duo, age: Math.max(A.age, B.age) };
  const t = content.duoTitles.find((d) => areConditionsMet(d.conditions, titleCtx)) || content.duoTitles.at(-1);
  const score = computeFinalScore({ players: [A, B], duo: game.duo, badgeCount: badges.A.length + badges.B.length });
  let rankInfo = null;
  try {
    rankInfo = leaderboard.addScore({ names: [A.nom, B.nom].map((n) => (isOffensive(n) ? 'Joueur' : n)), rel: game.rel, score, date: new Date().toISOString() });
  } catch (err) {
    console.error('[leaderboard] ajout impossible :', err.message);
  }
  game.ending = { obituaries, duoTitle: t ? { title: t.title, desc: t.desc } : null, badges, score, rankInfo };
  stats.recordFinish({ turns: game.turn, minutes: Math.round((Date.now() - (game.startedAt ?? Date.now())) / 6000) / 10 });
}

// Rejouer : mêmes noms, mêmes sockets, nouvelle vie pour les deux.
function replay(game, random = Math.random) {
  if (game.phase !== 'finished') return { error: 'phase_invalide' };
  if (SLOTS.some((s) => game.left[s])) return { error: 'partenaire_parti' };
  for (const slot of SLOTS) {
    const { nom, connected } = game.players[slot];
    game.players[slot] = { ...newPlayer(nom, random), connected };
  }
  Object.assign(game, { phase: 'playing', turn: 1, duo: createDuo(game.rel), duoEvent: null, nextDuoEventId: null, seenDuo: [], ending: null, startedAt: Date.now() });
  stats.recordStart();
  traces.begin(game);
  startTurn(game, random);
  return { ok: true };
}

module.exports = {
  createGame,
  getGame,
  joinGame,
  attachSocket,
  markDisconnected,
  leaveGame,
  sweepGames,
  MAX_GAMES,
  startTurn,
  answerEvent,
  answerDuoEvent,
  doAction,
  setReady,
  endTurn,
  finishGame,
  replay,
  getContent,
  getTopScores: (n) => leaderboard.getTop(n),
  initLeaderboard: () => leaderboard.init(),
  flushLeaderboard: () => leaderboard.flush(),
  initStats: () => stats.init(),
  flushStats: () => stats.flush(),
  flushTraces: () => traces.flushAll(),
  readTraces: (days) => traces.readDays(days),
  publicLives: () => stats.publicLives(),
  statsReport: (days) => stats.report(days),
  _setContent,
  _setLeaderboard,
  _setStats,
  _setTraces,
};
