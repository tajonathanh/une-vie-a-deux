'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const store = require('../server/gameStore');
store._setStats(require('../server/services/stats').createStats()); // compteurs en mémoire : jamais d'Upstash réel
store._setTraces(require('../server/services/traces').createTraces()); // traces en mémoire : jamais d'Upstash réel

const MIN = 60 * 1000;

function connectedGame() {
  const game = store.createGame('friends', 'Ana');
  store.attachSocket(game, 'A', 'sa');
  store.joinGame(game.code, 'Bob');
  store.attachSocket(game, 'B', 'sb');
  return game;
}

test('sweep deletes only games empty for longer than the ttl', () => {
  const empty = connectedGame();
  store.markDisconnected(empty, 'A');
  store.markDisconnected(empty, 'B');
  const half = connectedGame();
  store.markDisconnected(half, 'A'); // B encore là
  const back = connectedGame();
  store.markDisconnected(back, 'A');
  store.markDisconnected(back, 'B');
  store.attachSocket(back, 'A', 'sa2'); // revenu avant le ménage

  store.sweepGames(Date.now() + 10 * MIN, 30 * MIN);
  assert.ok(store.getGame(empty.code), 'pas encore expirée');

  store.sweepGames(Date.now() + 31 * MIN, 30 * MIN);
  assert.equal(store.getGame(empty.code), undefined);
  assert.ok(store.getGame(half.code));
  assert.ok(store.getGame(back.code));
});

test('waiting game whose creator left is swept too', () => {
  const game = store.createGame('couple', 'Ana');
  store.attachSocket(game, 'A', 'sa');
  store.markDisconnected(game, 'A');
  store.sweepGames(Date.now() + 31 * MIN, 30 * MIN);
  assert.equal(store.getGame(game.code), undefined);
});

test('createGame refuses past MAX_GAMES', () => {
  // D'autres tests laissent des parties connectées : on remplit jusqu'au refus.
  const made = [];
  let res = store.createGame('friends', 'Ana');
  while (!res.error && made.length <= store.MAX_GAMES) { made.push(res); res = store.createGame('friends', 'Ana'); }
  assert.deepEqual(res, { error: 'serveur_plein' });
  for (const g of made) { store.attachSocket(g, 'A', 's'); store.markDisconnected(g, 'A'); }
  store.sweepGames(Infinity, 0);
  assert.equal(store.createGame('friends', 'Ana').error, undefined);
});

test('each player gets a distinct secret token', () => {
  const game = connectedGame();
  assert.match(game.tokens.A, /^.{21}$/);
  assert.match(game.tokens.B, /^.{21}$/);
  assert.notEqual(game.tokens.A, game.tokens.B);
});
