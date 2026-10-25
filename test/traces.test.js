'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { createTraces } = require('../server/services/traces');
const { createLeaderboard } = require('../server/services/leaderboard');
const store = require('../server/gameStore');

const opt = (id, extra = {}) => ({ id, t: id, conditions: {}, nextEvents: [], effects: {}, ...extra });
const ev = (id, options, extra = {}) => ({ id, title: id, description: '', conditions: {}, target: 'solo', options, ...extra });
const act = (id) => ({ id, menu: 'activites', title: id, description: '', conditions: {}, outcomes: [{ weight: 1, text: 'ok', effects: {} }] });
const clown = { id: 'clown', label: 'Clown', salaire: 10 };

function makeContent() {
  const events = [
    ev('d1', [opt('x'), opt('y')], { target: 'duo' }),
    ev('s1', [opt('a'), opt('b')]),
  ];
  const actions = [act('saluer')];
  return {
    events, eventsById: new Map(events.map((e) => [e.id, e])),
    actions, actionsById: new Map(actions.map((a) => [a.id, a])),
    jobs: [clown], jobsById: new Map([['clown', clown]]),
    traits: [{ id: 'sportif' }], deaths: [], names: { prenoms: ['Josiane'] },
    duoTitles: [{ conditions: {}, title: 'Défaut', desc: 'repli' }],
    badges: [],
  };
}

let clock;
let tr;
const low = () => 0.2; // 0 solo, duo tiré
const mid = () => 0.5; // ni solo ni duo
function setup(remote) {
  clock = 1_760_000_000_000;
  tr = createTraces(remote, { now: () => clock });
  store._setTraces(tr);
  store._setLeaderboard(createLeaderboard(path.join(os.tmpdir(), `lb-traces-${process.pid}-${Math.random()}.json`)));
  store._setStats(require('../server/services/stats').createStats());
  store._setContent(makeContent());
}
function newGame(random = mid) {
  const g = store.createGame('friends', 'Ana', random);
  const game = store.joinGame(g.code, 'Bob', random).game;
  for (const s of ['A', 'B']) game.players[s].queue = []; // pas d'�v�nement solo tir� : on pilote les files
  return game;
}
const fakeRemote = () => {
  const calls = [];
  return { calls, remote: { url: 'https://fake.upstash.io', token: 'tok', fetch: async (u, o) => { calls.push(JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ result: 1 }) }; } } };
};

test.beforeEach(() => setup());

test('invalid intents record nothing', () => {
  const g = newGame();
  assert.ok(store.answerEvent(g, 'A', 'inconnu', 'a', mid).error);
  assert.ok(store.answerDuoEvent(g, 'A', 'x', mid).error);
  assert.deepEqual(g.trace.decisions, []);
});

test('one record per successful intent with k, id, c, s, t, a', () => {
  const g = newGame(low);
  g.players.A.age = 20; g.players.B.age = 20;
  clock += 1000;
  assert.ok(store.answerDuoEvent(g, 'A', 'x', low).ok);
  clock += 2000;
  assert.ok(store.doAction(g, 'B', 'saluer', low).ok);
  clock += 500;
  assert.ok(store.setReady(g, 'A', g.turn, low).ok);
  assert.deepEqual(g.trace.decisions, [
    { k: 'duo', id: 'd1', c: 'x', s: 'A', t: 1, a: 20, ms: 1000 },
    { k: 'action', id: 'saluer', c: null, s: 'B', t: 1, a: 20, ms: 3000 },
    { k: 'ready', id: null, c: null, s: 'A', t: 1, a: 20, ms: 2500 },
  ]);
});

test('answerEvent records the event decision; repeat ready and stale turn add nothing', () => {
  const g = newGame(mid);
  g.players.A.queue = [{ eventId: 's1', from: null }];
  assert.ok(store.answerEvent(g, 'A', 's1', 'b', mid).ok);
  assert.ok(store.setReady(g, 'A', g.turn, mid).ok);
  const n = g.trace.decisions.length;
  store.setReady(g, 'A', g.turn, mid); // déjà prêt
  store.setReady(g, 'B', g.turn - 1, mid); // tour passé
  assert.equal(g.trace.decisions.length, n);
  assert.deepEqual(g.trace.decisions[0], { k: 'event', id: 's1', c: 'b', s: 'A', t: 1, a: g.trace.decisions[0].a, ms: 0 });
});

test('ms is capped at 300000', () => {
  const g = newGame();
  clock += 10 * 3600 * 1000;
  store.setReady(g, 'A', g.turn, mid);
  assert.equal(g.trace.decisions[0].ms, 300000);
});

test('finishGame twice flushes exactly one finished trace', () => {
  const g = newGame();
  g.turn = 7;
  clock += 120000;
  store.finishGame(g, mid);
  store.finishGame(g, mid);
  const r = tr.recent();
  assert.equal(r.length, 1);
  assert.equal(r[0].end, 'finished');
  assert.equal(r[0].turns, 7);
  assert.equal(r[0].minutes, 2);
  assert.equal(r[0].rel, 'friends');
});

test('sweepGames: abandoned started game flushed with 0 decisions; waiting game ignored', () => {
  const g = newGame();
  g.players.A.age = 12; g.players.B.age = 15; g.turn = 3;
  const waiting = store.createGame('friends', 'Cat', mid);
  g.emptySince = 0; waiting.emptySince = 0;
  store.sweepGames(Date.now() + 3600 * 1000);
  const r = tr.recent();
  assert.equal(r.length, 1);
  assert.equal(r[0].end, 'abandoned');
  assert.equal(r[0].turn, 3);
  assert.equal(r[0].age, 15);
  assert.equal(r[0].phase, 'playing');
  assert.deepEqual(r[0].decisions, []);
  store.sweepGames(Date.now() + 7200 * 1000); // déjà oubliées : rien de plus
  assert.equal(tr.recent().length, 1);
});

test('replay after finish begins a new trace; old one flushed once', () => {
  const g = newGame();
  store.finishGame(g, mid);
  store.replay(g, mid);
  assert.equal(tr.recent().length, 1);
  assert.deepEqual(g.trace.decisions, []);
  g.players.A.queue = []; g.duoEvent = null;
  store.setReady(g, 'A', g.turn, mid);
  assert.equal(g.trace.decisions.length, 1);
  store.finishGame(g, mid);
  assert.equal(tr.recent().length, 2);
});

test('remote: RPUSH on UTC day key then EXPIRE once; payload anonymous', async () => {
  const { calls, remote } = fakeRemote();
  setup(remote);
  const g = newGame();
  const code = g.code;
  const tokens = Object.values(g.tokens);
  store.setReady(g, 'A', g.turn, mid);
  store.finishGame(g, mid);
  const g2 = newGame();
  store.finishGame(g2, mid);
  await store.flushTraces();
  const key = `uvad:traces:${new Date(clock).toISOString().slice(0, 10)}`;
  assert.deepEqual(calls.map((c) => [c[0], c[1]]), [['RPUSH', key], ['EXPIRE', key], ['RPUSH', key]]);
  assert.equal(calls[1][2], '2592000');
  for (const c of calls) {
    const s = JSON.stringify(c);
    for (const secret of ['Ana', 'Bob', code, ...tokens]) assert.ok(!s.includes(secret), `fuite : ${secret}`);
  }
});

test('decision cap 5000: extras counted in dropped', () => {
  const g = newGame();
  for (let i = 0; i < 5003; i += 1) tr.record(g, 'A', { k: 'ready' });
  assert.equal(g.trace.decisions.length, 5000);
  assert.equal(g.trace.dropped, 3);
});

test('readDays reads memory ring without remote', async () => {
  const g = newGame();
  store.finishGame(g, mid);
  assert.equal((await store.readTraces(30)).length, 1);
});
