'use strict';
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../server/gameStore');

const random = () => 0.5;
beforeEach(() => {
  store._setLeaderboard({ addScore: () => null, getTop: () => [] });
  store._setStats(require('../server/services/stats').createStats());
  store._setTraces(require('../server/services/traces').createTraces());
});
after(() => store._setContent(null));

function started() {
  const game = store.createGame('friends', 'Alice', random);
  store.joinGame(game.code, 'Bob', random);
  store.attachSocket(game, 'A', 'sa');
  store.attachSocket(game, 'B', 'sb');
  return game;
}

test('leaving the waiting room deletes the game', () => {
  const game = store.createGame('friends', 'Alice', random);
  store.attachSocket(game, 'A', 'sa');
  assert.deepEqual(store.leaveGame(game, 'A', random), { ok: true });
  assert.equal(store.getGame(game.code), undefined);
});

test('a living player leaving stops the game for the other, who can leave too', () => {
  const game = started();
  store.leaveGame(game, 'B', random);
  assert.equal(game.left.B, true);
  assert.equal(game.players.B.connected, false);
  assert.equal(game.sockets.B, null);
  assert.equal(game.phase, 'playing');
  assert.equal(store.getGame(game.code), game);
  store.leaveGame(game, 'A', random);
  assert.equal(store.getGame(game.code), undefined);
});

test('a ghost leaving never blocks the survivor', () => {
  const game = started();
  Object.assign(game.players.B, { vivant: false, fantome: true, enterre: true, ready: false, queue: [] });
  Object.assign(game.players.A, { queue: [], ready: true });
  game.duoEvent = null;
  const { turn } = game;
  store.leaveGame(game, 'B', random); // A attendait : le tour avance
  assert.equal(game.turn, turn + 1);
  assert.equal(game.players.B.ready, true); // et reste prêt au tour suivant
  assert.equal(game.players.A.ready, false);
});

test('replay is refused once someone left', () => {
  const game = started();
  store.finishGame(game, random);
  store.leaveGame(game, 'B', random);
  assert.deepEqual(store.replay(game, random), { error: 'partenaire_parti' });
  assert.equal(game.phase, 'finished');
});
