'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const store = require('../server/gameStore');
const { createLeaderboard } = require('../server/services/leaderboard');

// Classement jetable : les fins de partie n'écrivent jamais dans server/runtime/.
store._setLeaderboard(createLeaderboard(path.join(os.tmpdir(), `lb-${process.pid}.json`)));
store._setStats(require('../server/services/stats').createStats()); // compteurs en mémoire : jamais d'Upstash réel
store._setTraces(require('../server/services/traces').createTraces()); // traces en mémoire : jamais d'Upstash réel

// PRNG déterministe (mulberry32) pour des parties reproductibles.
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ev = (id, extra = {}) => ({
  id, title: id, description: '', category: 'vie', target: 'solo', conditions: {}, weight: 1, repeatable: false, hasPerspectives: false,
  options: [
    { id: 'a', t: 'Choix A', d: '', effects: { bonheur: 5 }, outcomes: null, nextEvents: [], notifyOther: null, conditions: {} },
    { id: 'b', t: 'Choix B', d: '', effects: {}, outcomes: null, nextEvents: [], notifyOther: null, conditions: { argent: { min: 999999 } } },
  ],
  ...extra,
});
const out = [{ weight: 1, text: 'Tu as joué.', effects: { bonheur: 1 } }];

function makeContent(events = []) {
  const actions = [{ id: 'jouer', menu: 'activites', title: 'Jouer', description: '', conditions: {}, outcomes: out }];
  return {
    events, eventsById: new Map(events.map((e) => [e.id, e])),
    actions, actionsById: new Map(actions.map((a) => [a.id, a])),
    jobs: [], jobsById: new Map(), traits: [{ id: 'sportif' }], deaths: [], duoTitles: [], badges: [], names: { prenoms: ['Josiane'] },
  };
}

// Toujours 1 événement solo par tour (r = 0.5) : deux événements identiques répétables.
const busy = () => makeContent([ev('e1', { repeatable: true }), ev('e2', { repeatable: true })]);

function newGame(random = seeded(1)) {
  const game = store.createGame('friends', 'Ana', random);
  return store.joinGame(game.code, 'Bob', random).game;
}

test('join starts turn 1 at age 0 with ≤ 2 events each', () => {
  store._setContent(null); // vrai contenu
  const random = seeded(42);
  const game = store.createGame('couple', 'Ana', random);
  assert.equal(game.phase, 'waiting');
  assert.equal(game.players.B, null);
  assert.deepEqual(store.joinGame('NOPE00', 'Bob', random), { error: 'introuvable' });
  store.joinGame(game.code, 'Bob', random);
  assert.deepEqual(store.joinGame(game.code, 'Eve', random), { error: 'complet' });
  assert.equal(game.phase, 'playing');
  assert.equal(game.turn, 1);
  for (const s of ['A', 'B']) {
    const p = game.players[s];
    assert.equal(p.age, 0);
    assert.ok(p.queue.length <= 2);
    assert.equal(p.actionsLeft, 3);
    assert.equal(p.ready, false);
  }
});

test('answer must match queue head', () => {
  store._setContent(busy());
  const game = newGame(() => 0.5);
  const head = game.players.A.queue[0];
  assert.ok(head);
  assert.deepEqual(store.answerEvent(game, 'A', 'pas_moi', 'a', () => 0.5), { error: 'evenement_invalide' });
  assert.deepEqual(store.answerEvent(game, 'A', head.eventId, 'zzz', () => 0.5), { error: 'option_invalide' });
  assert.deepEqual(store.answerEvent(game, 'A', head.eventId, 'b', () => 0.5), { error: 'option_invalide' });
  const before = game.players.A.bonheur;
  assert.deepEqual(store.answerEvent(game, 'A', head.eventId, 'a', () => 0.5), { ok: true });
  assert.equal(game.players.A.bonheur, Math.min(100, before + 5));
  assert.equal(game.players.A.queue.length, 0);
  assert.equal(game.players.A.results[0], `Choix A (+${game.players.A.bonheur - before} bonheur)`);
});

test('no action before events answered', () => {
  store._setContent(busy());
  const game = newGame(() => 0.5);
  game.players.A.age = 10;
  assert.deepEqual(store.doAction(game, 'A', 'jouer', () => 0.5), { error: 'evenements_en_attente' });
  assert.deepEqual(store.setReady(game, 'A', 1, () => 0.5), { error: 'evenements_en_attente' });
});

test('fourth action rejected', () => {
  store._setContent(makeContent());
  const game = newGame();
  game.players.A.age = 10;
  for (let i = 0; i < 3; i += 1) assert.deepEqual(store.doAction(game, 'A', 'jouer', () => 0.5), { ok: true });
  assert.deepEqual(store.doAction(game, 'A', 'jouer', () => 0.5), { error: 'plus_d_actions' });
  assert.deepEqual(store.doAction(game, 'B', 'nope', () => 0.5), { error: 'action_invalide' });
  assert.equal(game.players.A.results.length, 3);
  assert.match(game.players.A.results[0], /^Tu as joué\./);
});

test('ready twice, stale turn, both same tick → one endTurn', () => {
  store._setContent(makeContent());
  const game = newGame();
  const random = seeded(3);
  assert.deepEqual(store.setReady(game, 'A', 1, random), { ok: true });
  assert.deepEqual(store.setReady(game, 'A', 1, random), { ok: true });
  assert.equal(game.turn, 1);
  store.setReady(game, 'B', 1, random);
  store.setReady(game, 'B', 1, random);
  assert.equal(game.turn, 2);
  assert.equal(game.players.A.age, 6);
  assert.equal(game.players.B.age, 6);
  assert.equal(game.players.A.ready, false);
});

test('ages follow step table', () => {
  store._setContent(makeContent());
  const game = newGame();
  const random = seeded(7);
  const ages = [game.players.A.age];
  while (game.players.A.age < 30) {
    store.setReady(game, 'A', game.turn, random);
    store.setReady(game, 'B', game.turn, random);
    ages.push(game.players.A.age);
  }
  assert.deepEqual(ages, [0, 6, 8, 10, 12, 14, 16, 18, 19, 20, 21, 22, 24, 26, 28, 30]);
});

test('un événement solo non répétable vu par A n\'est jamais tiré pour B ; un répétable si', () => {
  store._setContent(makeContent([ev('e1'), ev('e2')]));
  const game = newGame();
  game.players.A.seen = ['e1'];
  for (let i = 0; i < 30; i++) {
    store.startTurn(game, seeded(i));
    assert.ok(!game.players.B.queue.some((q) => q.eventId === 'e1'));
  }
  store._setContent(makeContent([ev('r1', { repeatable: true })]));
  const g2 = newGame();
  g2.players.A.seen = ['r1'];
  store.startTurn(g2, () => 0.5);
  assert.deepEqual(g2.players.B.queue.map((q) => q.eventId), ['r1']);
});

test('no eligible events still works', () => {
  store._setContent(makeContent([ev('chaos1', { category: 'chaos' }), ev('duo1', { target: 'duo' }), ev('vieux', { conditions: { age: { min: 50 } } })]));
  const game = newGame(() => 0.9); // tirage de 2 événements
  assert.equal(game.players.A.queue.length, 0);
  assert.equal(game.players.B.queue.length, 0);
  store.setReady(game, 'A', 1, () => 0.9);
  store.setReady(game, 'B', 1, () => 0.9);
  assert.equal(game.turn, 2);
});

test('salary paid per year, not in prison', () => {
  store._setContent(makeContent());
  const game = newGame();
  for (const s of ['A', 'B']) Object.assign(game.players[s], { age: 30, salaire: 1000, argent: 0, sante: 80 });
  game.players.B.prison = 5;
  store.endTurn(game, seeded(9));
  assert.equal(game.players.A.age, 32);
  assert.equal(game.players.A.argent, 2000);
  assert.equal(game.players.B.argent, 0);
  assert.equal(game.players.B.prison, 3);
});

test('death mid-turn marks ready; both dead finishes', () => {
  store._setContent(makeContent());
  const game = newGame();
  store.setReady(game, 'B', 1, () => 0.5);
  game.players.A.age = 10;
  game.players.A.sante = 1;
  const c = makeContent(); // action mortelle
  c.actions = [{ id: 'jouer', menu: 'activites', title: 'Jouer', description: '', conditions: {}, outcomes: [{ weight: 1, text: 'Aïe.', effects: { sante: -50 } }] }];
  c.actionsById = new Map(c.actions.map((a) => [a.id, a]));
  store._setContent(c);
  store.doAction(game, 'A', 'jouer', () => 0.5);
  assert.equal(game.players.A.vivant, false);
  assert.equal(game.turn, 2); // A mort = prêt, B déjà prêt → fin de tour
  assert.equal(game.players.A.ready, false); // fantôme : une action au tour 2
  assert.equal(game.players.A.actionsLeft, 1);
  assert.equal(game.players.A.queue.length, 0);
  game.players.B.age = 109;
  game.players.A.age = 109;
  store.endTurn(game, () => 0.99);
  assert.equal(game.phase, 'finished');
  assert.equal(game.players.B.vivant, false);
});

const only = (id, opt, extra = {}) => ev(id, { options: [{ id: 'a', t: 'Seul choix', d: '', effects: {}, outcomes: null, nextEvents: [], notifyOther: null, conditions: {}, ...opt }], ...extra });

test('event with no valid option is never queued', () => {
  store._setContent(makeContent([only('riche', { conditions: { argent: { min: 999999 } } })]));
  const game = newGame(() => 0.9);
  assert.equal(game.players.A.queue.length, 0);
  assert.deepEqual(store.setReady(game, 'A', 1, () => 0.9), { ok: true });
});

test('queued event made unanswerable mid-turn is dropped', () => {
  // Chaque événement pose "fait" et n'est jouable que sans "fait" : répondre au premier invalide le second.
  const opt = { effects: { setFlags: ['fait'] }, conditions: { flags: { not: ['fait'] } } };
  store._setContent(makeContent([only('e1', opt), only('e2', opt)]));
  const game = newGame(() => 0.9);
  const p = game.players.A;
  assert.equal(p.queue.length, 2);
  assert.deepEqual(store.answerEvent(game, 'A', p.queue[0].eventId, 'a', () => 0.9), { ok: true });
  assert.equal(p.queue.length, 0);
  p.age = 10;
  assert.deepEqual(store.doAction(game, 'A', 'jouer', () => 0.5), { ok: true });
  assert.deepEqual(store.setReady(game, 'A', 1, () => 0.5), { ok: true });
});

test('deferred event is not drawn again the same turn', () => {
  // e2 n'est jouable qu'après e1 (flag "go") : au tour 2 il est à la fois différé et tirable.
  store._setContent(makeContent([only('e1', { nextEvents: ['e2'], effects: { setFlags: ['go'] } }), only('e2', {}, { conditions: { flags: { has: ['go'] } } })]));
  const game = newGame(() => 0.9);
  const p = game.players.A;
  assert.deepEqual(p.queue.map((q) => q.eventId), ['e1']);
  store.answerEvent(game, 'A', 'e1', 'a', () => 0.9);
  assert.deepEqual(p.deferred, [{ eventId: 'e2', from: null }]);
  store.setReady(game, 'A', 1, () => 0.9);
  while (game.players.B.queue.length) store.answerEvent(game, 'B', game.players.B.queue[0].eventId, 'a', () => 0.9);
  store.setReady(game, 'B', 1, () => 0.9);
  assert.equal(game.turn, 2);
  assert.deepEqual(p.queue.map((q) => q.eventId), ['e2']);
});

test('age stops at 110', () => {
  store._setContent(makeContent());
  const game = newGame();
  for (const s of ['A', 'B']) Object.assign(game.players[s], { age: 108, sante: 100 });
  game.players.A.vivant = false; game.players.A.fantome = true; // pas de 6 ans
  store.endTurn(game, () => 0.999);
  assert.equal(game.players.B.age, 110);
  assert.equal(game.players.B.causeMort, 'a atteint 110 ans');
  assert.equal(game.phase, 'finished');
});

test('death cause is rendered (no raw placeholder in causeMort)', () => {
  store._setContent(makeContent([ev('fatal', { causeMort: 'Tué par {autre}', options: [{ id: 'a', t: 'Oups', d: '', effects: { mort: 1 }, outcomes: null, nextEvents: [], notifyOther: null, conditions: {} }] })]));
  const game = newGame(() => 0.5);
  store.answerEvent(game, 'A', 'fatal', 'a', () => 0.5);
  assert.equal(game.players.A.vivant, false);
  assert.equal(game.players.A.causeMort, 'Tué par Bob');
});

test('jailed player: only prison events and reactions are drawn', () => {
  const adulte = only('adulte', {}, { repeatable: true });
  const cell = only('cell', {}, { repeatable: true, conditions: { prison: { min: 1 } } });
  const fun = only('fun', {}, { target: 'reaction' });
  store._setContent(makeContent([adulte, cell, fun]));
  const game = newGame(() => 0.9);
  const p = game.players.A;
  while (p.queue.length) store.answerEvent(game, 'A', p.queue[0].eventId, 'a', () => 0.9);
  p.prison = 50;
  p.deferred = [{ eventId: 'fun', from: 'B' }];
  store.setReady(game, 'A', 1, () => 0.9);
  while (game.players.B.queue.length) store.answerEvent(game, 'B', game.players.B.queue[0].eventId, 'a', () => 0.9);
  store.setReady(game, 'B', 1, () => 0.9);
  assert.equal(game.turn, 2);
  assert.ok(p.prison > 0);
  const ids = p.queue.map((q) => q.eventId);
  assert.ok(ids.includes('cell') && ids.includes('fun') && !ids.includes('adulte'), ids.join());
});

test('result lines use French labels and the other player name', () => {
  const e = ev('lab', { repeatable: true, options: [{ id: 'a', t: 'Cadeau', d: '', effects: { 'duo.complicite': 4, 'autre.argent': 500 }, outcomes: null, nextEvents: [], notifyOther: null, conditions: {} }] });
  store._setContent(makeContent([e, { ...e, id: 'lab2' }]));
  const game = newGame(() => 0.5);
  store.answerEvent(game, 'A', game.players.A.queue[0].eventId, 'a', () => 0.5);
  const line = game.players.A.results[0];
  assert.match(line, /complicité/);
  assert.ok(line.includes('Bob'), line);
  assert.doesNotMatch(line, /duo\.|autre\./);
});

test('train de vie : prélevé par tour, pas en prison ni mort', () => {
  store._setContent(makeContent());
  const game = newGame();
  for (const s of ['A', 'B']) Object.assign(game.players[s], { age: 30, salaire: 0, argent: 120000, sante: 80 });
  game.players.B.prison = 5;
  store.endTurn(game, seeded(9));
  assert.equal(game.players.A.argent, 114000);
  assert.ok(game.players.A.results.includes('Train de vie : −6 000 €'));
  assert.equal(game.players.B.argent, 120000);
  assert.equal(game.players.B.results.length, 0);
});

test('train de vie : un mort ne paie rien', () => {
  store._setContent(makeContent());
  const game = newGame();
  for (const s of ['A', 'B']) Object.assign(game.players[s], { age: 30, salaire: 0, argent: 120000, sante: 80 });
  game.players.B.vivant = false;
  store.endTurn(game, seeded(9));
  assert.equal(game.players.B.argent, 120000);
});
