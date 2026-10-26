'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const store = require('../server/gameStore');
store._setStats(require('../server/services/stats').createStats()); // compteurs en mémoire : jamais d'Upstash réel
store._setTraces(require('../server/services/traces').createTraces()); // traces en mémoire : jamais d'Upstash réel
const { killPlayer, assignPerspectiveMap } = require('../server/gameLogic');

const opt = (id, extra = {}) => ({ id, t: `Choix ${id}`, d: '', effects: {}, outcomes: null, nextEvents: [], notifyOther: null, conditions: {}, ...extra });
const ev = (id, options, extra = {}) => ({
  id, title: id, description: '', category: 'vie', target: 'solo', conditions: {}, weight: 1, repeatable: false, hasPerspectives: false,
  options, ...extra,
});

function makeContent(events) {
  const actions = [{ id: 'jouer', menu: 'activites', title: 'Jouer', description: '', conditions: {}, outcomes: [{ weight: 1, text: 'Tu as joué.', effects: {} }] }];
  return {
    events, eventsById: new Map(events.map((e) => [e.id, e])),
    actions, actionsById: new Map(actions.map((a) => [a.id, a])),
    jobs: [], jobsById: new Map(), traits: [{ id: 'sportif' }], deaths: [], duoTitles: [], badges: [], names: { prenoms: ['Josiane'] },
  };
}

function newGame(random) {
  const game = store.createGame('friends', 'Ana', random);
  return store.joinGame(game.code, 'Bob', random).game;
}

// random = 0.2 : 0 solo, pas de chaos (seuil 0.14 à rivalite 20), duo tiré (< 0.3), perspectives A = p1.
const low = () => 0.2;
// random = 0.5 : 1 solo, ni chaos ni duo.
const mid = () => 0.5;

const duoD1 = () => ev('d1', [
  opt('x', { effects: { 'duo.complicite': 10, bonheur: 5 } }),
  opt('y', { effects: { 'duo.complicite': 4 } }),
], { target: 'duo' });

test('assignPerspectiveMap', () => {
  assert.equal(assignPerspectiveMap({ hasPerspectives: false }, low), null);
  assert.deepEqual(assignPerspectiveMap({ hasPerspectives: true }, low), { A: 'p1', B: 'p2' });
  assert.deepEqual(assignPerspectiveMap({ hasPerspectives: true }, () => 0.7), { A: 'p2', B: 'p1' });
});

test('duo event visible to both, resolves once', () => {
  store._setContent(makeContent([duoD1()]));
  const game = newGame(low);
  assert.deepEqual(game.duoEvent, { eventId: 'd1', perspectiveMap: null, answers: { A: null, B: null } });
  const bonheurA = game.players.A.bonheur;
  const bonheurB = game.players.B.bonheur;

  assert.deepEqual(store.answerDuoEvent(game, 'A', 'x', low), { ok: true });
  assert.equal(game.duoEvent.answers.A, 'x');
  assert.equal(game.duo.complicite, 50); // rien avant la 2e réponse
  assert.equal(store.answerDuoEvent(game, 'A', 'y', low).error, 'deja_repondu');

  assert.deepEqual(store.answerDuoEvent(game, 'B', 'y', low), { ok: true });
  assert.equal(game.duoEvent, null);
  assert.equal(game.duo.complicite, 50 + 7 - 3); // moyenne (10+4)/2, choix différents −3
  assert.equal(game.players.A.bonheur, bonheurA + 5);
  assert.equal(game.players.B.bonheur, bonheurB);
  assert.deepEqual(game.seenDuo, ['d1']);
  assert.equal(game.players.A.results.length, 1);
  assert.equal(game.players.B.results.length, 1);
  assert.equal(store.answerDuoEvent(game, 'B', 'y', low).error, 'pas_d_evenement_duo');
});

test('same choice on a duo event gives +5 complicite', () => {
  store._setContent(makeContent([duoD1()]));
  const game = newGame(low);
  store.answerDuoEvent(game, 'A', 'y', low);
  store.answerDuoEvent(game, 'B', 'y', low);
  assert.equal(game.duo.complicite, 50 + 4 + 5);
});

test('perspectives: own options, dette averaged from A view, shared nextEvents → next duo', () => {
  const d2 = ev('d2', [opt('n')], {
    target: 'duo', hasPerspectives: true,
    perspectives: {
      p1: { title: 'Tu prêtes', description: '', options: [opt('preter', { effects: { 'duo.dette': -10 }, nextEvents: ['d3', 's1'] })] },
      p2: { title: 'On te prête', description: '', options: [opt('accepter', { effects: { 'duo.dette': 20 }, nextEvents: ['d3'] })] },
    },
  });
  const d3 = ev('d3', [opt('z')], { target: 'duo', weight: 0.0001 });
  const s1 = ev('s1', [opt('a')], { weight: 0.0001 });
  store._setContent(makeContent([d2, d3, s1]));
  const game = newGame(low);
  game.duoEvent = { eventId: 'd2', perspectiveMap: { A: 'p1', B: 'p2' }, answers: { A: null, B: null } };
  assert.equal(store.answerDuoEvent(game, 'A', 'accepter', low).error, 'option_invalide');
  store.answerDuoEvent(game, 'A', 'preter', low);
  store.answerDuoEvent(game, 'B', 'accepter', low);
  // A : −10 ; B : +20 vu par B = −20 vu par A → moyenne −15
  assert.equal(game.duo.dette, -15);
  assert.equal(game.nextDuoEventId, 'd3');
  assert.deepEqual(game.players.A.deferred, [{ eventId: 's1', from: null }]);
  assert.deepEqual(game.players.B.deferred, []);
  // Le duo forcé est tiré au tour suivant même sans le jet de 0.3.
  for (const s of ['A', 'B']) store.setReady(game, s, game.turn, mid);
  assert.equal(game.turn, 2);
  assert.equal(game.duoEvent.eventId, 'd3');
  assert.equal(game.nextDuoEventId, null);
});

test('ready blocked until duo answered', () => {
  store._setContent(makeContent([duoD1()]));
  const game = newGame(low);
  assert.equal(game.players.A.queue.length, 0);
  assert.equal(store.setReady(game, 'A', 1, low).error, 'evenement_duo_en_attente');
  store.answerDuoEvent(game, 'A', 'x', low);
  assert.deepEqual(store.setReady(game, 'A', 1, low), { ok: true });
  assert.equal(game.players.A.ready, true);
});

const reactionContent = () => makeContent([
  ev('e1', [opt('a', { notifyOther: 'r1' })], { repeatable: true }), // répétable : les deux joueurs le tirent
  ev('r1', [opt('ok')], { target: 'reaction' }),
]);

test('reaction reaches other\'s queue', () => {
  store._setContent(reactionContent());
  const game = newGame(mid);
  assert.deepEqual(game.players.B.queue, [{ eventId: 'e1', from: null }]);
  store.answerEvent(game, 'A', 'e1', 'a', mid);
  assert.deepEqual(game.players.B.queue, [{ eventId: 'e1', from: null }, { eventId: 'r1', from: 'A' }]);
});

test('reaction to a ready player is deferred', () => {
  store._setContent(reactionContent());
  const game = newGame(mid);
  store.answerEvent(game, 'B', 'e1', 'a', mid);
  assert.deepEqual(store.setReady(game, 'B', 1, mid), { ok: true });
  store.answerEvent(game, 'A', 'e1', 'a', mid);
  assert.deepEqual(game.players.B.queue, []);
  assert.deepEqual(game.players.B.deferred, [{ eventId: 'r1', from: 'A' }]);
  assert.equal(game.players.B.ready, true);
  store.answerEvent(game, 'A', 'r1', 'ok', mid); // la réaction de B à A
  store.setReady(game, 'A', 1, mid);
  assert.equal(game.turn, 2);
  assert.deepEqual(game.players.B.queue[0], { eventId: 'r1', from: 'A' });
});

test('reaction to a dead player is dropped', () => {
  store._setContent(reactionContent());
  const game = newGame(mid);
  killPlayer(game, 'B', 'test');
  game.players.B.ready = true;
  store.answerEvent(game, 'A', 'e1', 'a', mid);
  assert.deepEqual(game.players.B.queue, []);
  assert.deepEqual(game.players.B.deferred, []);
});

test('chaos chance capped at 0.5', () => {
  store._setContent(makeContent([ev('c1', [opt('a')], { category: 'chaos', repeatable: true })]));
  const game = newGame(mid);
  const chaosAt = (rivalite, roll) => {
    game.duo.rivalite = rivalite;
    // ordre des tirages par joueur : nombre de solos (0.1 → 0), jet de chaos, tirage pondéré
    const seq = [0.1, roll, 0, 0.1, roll, 0, 0.9];
    store.startTurn(game, () => seq.shift() ?? 0.9);
    return game.players.A.queue.map((q) => q.eventId);
  };
  assert.deepEqual(chaosAt(100, 0.29), ['c1']); // 0.1 × (1 + 100/50) = 0.3
  assert.deepEqual(chaosAt(100, 0.31), []);
  assert.deepEqual(chaosAt(500, 0.49), ['c1']); // plafond 0.5
  assert.deepEqual(chaosAt(500, 0.51), []);
});

// Révélation du duo : choix des deux joueurs + variation de complicité.
const withReveals = (c) => ({ ...c, duoReveals: { accord: ['ACCORD {moi}/{autre}'], desaccord: ['DESACCORD {moi}/{autre}'] } });

test('reveal: same choice -> agree, +5, accord line, own titles', () => {
  store._setContent(withReveals(makeContent([duoD1()])));
  const game = newGame(low);
  store.answerDuoEvent(game, 'A', 'y', low);
  store.answerDuoEvent(game, 'B', 'y', low);
  assert.deepEqual(game.players.A.duoReveal, { title: 'd1', mine: 'Choix y', other: 'Choix y', agree: true, line: 'ACCORD Ana/Bob', complicite: 9 });
  assert.equal(game.players.B.duoReveal.line, 'ACCORD Bob/Ana');
});

test('reveal: different choices -> disagree, line from desaccord, titles swapped', () => {
  store._setContent(withReveals(makeContent([duoD1()])));
  const game = newGame(low);
  store.answerDuoEvent(game, 'A', 'x', low);
  store.answerDuoEvent(game, 'B', 'y', low);
  const [a, b] = [game.players.A.duoReveal, game.players.B.duoReveal];
  assert.deepEqual([a.mine, a.other, a.agree, a.complicite, a.line], ['Choix x', 'Choix y', false, 4, 'DESACCORD Ana/Bob']);
  assert.deepEqual([b.mine, b.other], ['Choix y', 'Choix x']);
});

test('reveal: perspectives use each own view; dead player -> no reveal; rejoin keeps it; next turn clears it', () => {
  const d2 = ev('d2', [opt('n')], {
    target: 'duo', hasPerspectives: true,
    perspectives: {
      p1: { title: 'Tu prêtes', description: '', options: [opt('preter', { t: 'Prêter' })] },
      p2: { title: 'On te prête', description: '', options: [opt('accepter', { t: 'Accepter' })] },
    },
  });
  store._setContent(withReveals(makeContent([d2])));
  const game = newGame(low);
  game.duoEvent = { eventId: 'd2', perspectiveMap: { A: 'p1', B: 'p2' }, answers: { A: null, B: null } };
  store.answerDuoEvent(game, 'A', 'preter', low);
  store.answerDuoEvent(game, 'B', 'accepter', low);
  const { A, B } = game.players;
  assert.deepEqual([A.duoReveal.title, A.duoReveal.mine, A.duoReveal.other, A.duoReveal.agree], ['Tu prêtes', 'Prêter', 'Accepter', false]);
  assert.deepEqual([B.duoReveal.title, B.duoReveal.mine, B.duoReveal.other], ['On te prête', 'Accepter', 'Prêter']);
  for (const s of ['A', 'B']) store.setReady(game, s, game.turn, mid);
  assert.equal(A.duoReveal, null);
  assert.equal(B.duoReveal, null);

  store._setContent(withReveals(makeContent([duoD1()])));
  const g2 = newGame(low);
  killPlayer(g2, 'B', 'test');
  store.answerDuoEvent(g2, 'A', 'x', low);
  assert.equal(g2.players.A.duoReveal ?? null, null);
});

test('tirage solo : jamais le même événement non répétable dans les deux files du même tour', () => {
  store._setContent(makeContent([ev('s1', [opt('x')]), ev('s2', [opt('x')])]));
  try {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const game = newGame(rnd);
    for (let i = 0; i < 300; i++) {
      for (const s of ['A', 'B']) game.players[s].seen = [];
      store.startTurn(game, rnd);
      const a = game.players.A.queue.map((q) => q.eventId);
      const b = game.players.B.queue.map((q) => q.eventId);
      assert.deepEqual(a.filter((id) => b.includes(id)), []);
    }
  } finally { store._setContent(null); }
});
