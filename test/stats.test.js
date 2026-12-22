'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { createStats } = require('../server/services/stats');
const store = require('../server/gameStore');
const { createLeaderboard } = require('../server/services/leaderboard');

// Faux Upstash : enregistre les commandes ; `hashes` simule le contenu distant (HGETALL renvoie un tableau plat).
function fakeUpstash({ hashes = {}, fail = false } = {}) {
  const calls = [];
  const fetch = async (url, opts) => {
    const cmd = JSON.parse(opts.body);
    calls.push(cmd);
    if (fail) throw new Error('réseau coupé');
    const h = hashes[cmd[1]];
    return { ok: true, status: 200, json: async () => ({ result: cmd[0] === 'HGETALL' ? (h ? Object.entries(h).flat() : []) : 1 }) };
  };
  return { calls, remote: { url: 'https://fake.upstash.io', token: 'tok', fetch } };
}
const at = (iso) => () => Date.parse(iso);
const quiet = (fn) => async (...a) => { const e = console.error; console.error = () => {}; try { return await fn(...a); } finally { console.error = e; } };

test('counts starts and finishes, averages derived in report', async () => {
  const s = createStats(undefined, { now: at('2026-10-20T10:00:00Z') });
  s.recordStart(); s.recordStart(); s.recordStart();
  s.recordFinish({ turns: 10, minutes: 20 });
  s.recordFinish({ turns: 20, minutes: 30.5 });
  const r = await s.report(1);
  assert.deepEqual(r.total, { started: 3, finished: 2, turns: 30, minutes: 50.5, completionRate: 2 / 3, avgTurns: 15, avgMinutes: 25.25 });
  assert.equal(r.days.length, 1);
  assert.equal(r.days[0].date, '2026-10-20');
  assert.equal(r.days[0].started, 3);
});

test('zero division gives null', async () => {
  const r = await createStats(undefined, { now: at('2026-10-20T10:00:00Z') }).report(2);
  assert.equal(r.total.completionRate, null);
  assert.equal(r.total.avgTurns, null);
  assert.equal(r.total.avgMinutes, null);
  assert.deepEqual(r.days.map((d) => d.date), ['2026-10-19', '2026-10-20']);
});

test('sends HINCRBY to day (UTC) and total keys', async () => {
  const { calls, remote } = fakeUpstash();
  const s = createStats(remote, { now: at('2026-10-20T23:59:00Z') });
  s.recordStart();
  s.recordFinish({ turns: 7, minutes: 12.5 });
  await s.flush();
  const day = 'uvad:stats:2026-10-20';
  const tot = 'uvad:stats:total';
  assert.deepEqual(calls.filter((c) => c[0] !== 'HGETALL'), [
    ['HINCRBY', day, 'started', '1'], ['HINCRBY', tot, 'started', '1'],
    ['HINCRBY', day, 'finished', '1'], ['HINCRBY', tot, 'finished', '1'],
    ['HINCRBY', day, 'turns', '7'], ['HINCRBY', tot, 'turns', '7'],
    ['HINCRBYFLOAT', day, 'minutes', '12.5'], ['HINCRBYFLOAT', tot, 'minutes', '12.5'],
  ]);
});

test('publicLives: null under 10, finished*2 from 10', () => {
  const s = createStats(undefined);
  assert.equal(s.publicLives(), null);
  for (let i = 0; i < 4; i++) s.recordFinish({ turns: 1, minutes: 1 });
  assert.equal(s.publicLives(), null); // 8
  s.recordFinish({ turns: 1, minutes: 1 });
  assert.equal(s.publicLives(), 10);
});

test('init loads the remote total; failure keeps counting from 0', quiet(async () => {
  const ok = fakeUpstash({ hashes: { 'uvad:stats:total': { started: '9', finished: '6', turns: '60', minutes: '90.5' } } });
  const s = createStats(ok.remote);
  await s.init();
  assert.equal(s.publicLives(), 12);
  assert.equal((await s.report(1)).total.minutes, 90.5);

  const bad = createStats(fakeUpstash({ fail: true }).remote);
  await bad.init();
  bad.recordFinish({ turns: 1, minutes: 1 });
  assert.equal((await bad.report(1)).total.finished, 1);
}));

test('report reads days from remote HGETALL', async () => {
  const { calls, remote } = fakeUpstash({ hashes: { 'uvad:stats:2026-10-19': { started: '4', finished: '2', turns: '30', minutes: '40' } } });
  const r = await createStats(remote, { now: at('2026-10-20T10:00:00Z') }).report(2);
  assert.deepEqual(calls.map((c) => c[1]), ['uvad:stats:2026-10-19', 'uvad:stats:2026-10-20']);
  assert.deepEqual(r.days[0], { date: '2026-10-19', started: 4, finished: 2, turns: 30, minutes: 40, completionRate: 0.5, avgTurns: 15, avgMinutes: 20 });
  assert.equal(r.days[1].started, 0);
});

test('a game through gameStore is counted without any player name', async () => {
  const { calls, remote } = fakeUpstash();
  const s = createStats(remote);
  store._setStats(s);
  store._setTraces(require('../server/services/traces').createTraces()); // traces en mémoire : jamais d'Upstash réel
  store._setLeaderboard(createLeaderboard(path.join(os.tmpdir(), `lb-stats-${process.pid}.json`)));
  const game = store.createGame('friends', 'Ana');
  store.joinGame(game.code, 'Bob');
  game.turn = 5;
  store.finishGame(game);
  store.finishGame(game); // idempotente : une seule fin comptée
  await s.flush();
  const sent = calls.filter((c) => c[0] === 'HINCRBY' && c[2] === 'finished');
  assert.equal(sent.length, 2); // jour + total
  assert.ok(calls.some((c) => c[2] === 'started'));
  assert.ok(calls.some((c) => c[2] === 'turns' && c[3] === '5'));
  assert.ok(!JSON.stringify(calls).match(/Ana|Bob/));
  store.replay(game);
  await s.flush();
  assert.equal(calls.filter((c) => c[0] === 'HINCRBY' && c[2] === 'started').length, 4);
});

test('report does not wait on a hanging Upstash', quiet(async () => {
  // fetch muet : ne répond qu'à l'abandon par le délai
  const fetch = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('timeout'))));
  const s = createStats({ url: 'https://fake.upstash.io', token: 'tok', fetch }, { now: at('2026-10-20T10:00:00Z'), timeoutMs: 300 });
  for (let i = 0; i < 10; i++) s.recordStart(); // 20 écritures en file, 300 ms chacune
  const t0 = Date.now();
  // Un vrai fetch garde une connexion ouverte ; sans elle, Node 20 arrête le test (les délais sont unref).
  const connexion = setInterval(() => {}, 1000);
  const r = await s.report(1).finally(() => clearInterval(connexion));
  assert.ok(Date.now() - t0 < 2000, `report a pris ${Date.now() - t0} ms`);
  assert.equal(r.total.started, 10);
}));
