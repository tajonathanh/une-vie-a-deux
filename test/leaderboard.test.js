'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLeaderboard, remoteFromEnv } = require('../server/services/leaderboard');

// Faux Upstash : enregistre les commandes, répond avec `reply(cmd)` ({ status, body }) ou lève si reply lève.
function fakeUpstash(reply) {
  const calls = [];
  const fetch = async (url, opts) => {
    const cmd = JSON.parse(opts.body);
    calls.push({ url, auth: opts.headers.Authorization, cmd });
    const { status = 200, body } = reply(cmd);
    return { ok: status < 300, status, json: async () => body };
  };
  return { calls, remote: { url: 'https://fake.upstash.io', token: 'tok', fetch } };
}

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lb-')), 'lb.json');
const entry = (score) => ({ names: ['A', 'B'], rel: 'couple', score, date: '2026-10-18' });

test('addScore ranks descending', () => {
  const lb = createLeaderboard(tmpFile());
  lb.addScore(entry(100));
  lb.addScore(entry(300));
  const r = lb.addScore(entry(200));
  assert.equal(r.rank, 2);
  assert.equal(r.total, 3);
  assert.deepEqual(lb.getTop(2).map((e) => e.score), [300, 200]);
});

test('persists across instances', () => {
  const f = tmpFile();
  const lb = createLeaderboard(f);
  [1, 2, 3].forEach((s) => lb.addScore(entry(s)));
  assert.equal(createLeaderboard(f).getTop(10).length, 3);
});

test('corrupt file starts empty', () => {
  const f = tmpFile();
  fs.writeFileSync(f, '{not json');
  const lb = createLeaderboard(f);
  assert.deepEqual(lb.getTop(10), []);
  assert.equal(lb.addScore(entry(5)).rank, 1);
});

test('percentile', () => {
  const lb = createLeaderboard(tmpFile());
  [400, 300, 200].forEach((s) => lb.addScore(entry(s)));
  assert.equal(lb.addScore(entry(500)).percentile, 100);
  const lb2 = createLeaderboard(tmpFile());
  [400, 300, 200].forEach((s) => lb2.addScore(entry(s)));
  assert.equal(lb2.addScore(entry(100)).percentile, 25);
});

test('init loads entries from Upstash GET', async () => {
  const { calls, remote } = fakeUpstash(() => ({ body: { result: JSON.stringify([entry(9)]) } }));
  const lb = createLeaderboard(tmpFile(), remote);
  await lb.init();
  assert.deepEqual(calls[0], { url: 'https://fake.upstash.io', auth: 'Bearer tok', cmd: ['GET', 'uvad:leaderboard'] });
  assert.deepEqual(lb.getTop(10).map((e) => e.score), [9]);
});

test('init with missing key starts empty', async () => {
  const { remote } = fakeUpstash(() => ({ body: { result: null } }));
  const lb = createLeaderboard(tmpFile(), remote);
  await lb.init();
  assert.deepEqual(lb.getTop(10), []);
});

test('addScore SETs the full list, in order', async () => {
  const { calls, remote } = fakeUpstash(() => ({ body: { result: null } }));
  const lb = createLeaderboard(tmpFile(), remote);
  await lb.init();
  lb.addScore(entry(1));
  lb.addScore(entry(2));
  await lb.flush();
  const sets = calls.filter((c) => c.cmd[0] === 'SET');
  assert.equal(sets.length, 2);
  // payload construit à l'envoi : le premier SET peut déjà contenir les deux scores, le dernier est complet
  assert.ok(sets.every((s) => Array.isArray(JSON.parse(s.cmd[2]))));
  assert.deepEqual(JSON.parse(sets.at(-1).cmd[2]).map((e) => e.score), [2, 1]);
  assert.equal(sets[1].cmd[1], 'uvad:leaderboard');
});

for (const [name, reply] of [
  ['network error', () => { throw new Error('ECONNREFUSED'); }],
  ['bad token (401)', () => ({ status: 401, body: { error: 'Unauthorized' } })],
  ['value not a JSON array', () => ({ body: { result: '{"oops":1}' } })],
]) {
  test(`failed init (${name}) never writes to Upstash`, async () => {
    const { calls, remote } = fakeUpstash((cmd) => (cmd[0] === 'GET' ? reply() : { body: { result: 'OK' } }));
    const lb = createLeaderboard(tmpFile(), remote);
    await lb.init(); // ne doit pas lever
    lb.addScore(entry(5));
    await lb.flush();
    assert.equal(calls.filter((c) => c.cmd[0] === 'SET').length, 0);
    assert.equal(lb.getTop(10).length, 1);
  });
}

test('call treats a 200 { error } body as a failure', async () => {
  const { calls, remote } = fakeUpstash((cmd) => (cmd[0] === 'GET' ? { status: 200, body: { error: 'ERR x' } } : { body: { result: 'OK' } }));
  const lb = createLeaderboard(tmpFile(), remote);
  await lb.init();
  lb.addScore(entry(5));
  await lb.flush();
  assert.equal(calls.filter((c) => c.cmd[0] === 'SET').length, 0);
});

test('writes resume after the store comes back', async () => {
  let gets = 0;
  const { calls, remote } = fakeUpstash((cmd) => {
    if (cmd[0] !== 'GET') return { body: { result: 'OK' } };
    if ((gets += 1) === 1) throw new Error('ECONNREFUSED');
    return { body: { result: JSON.stringify([entry(7)]) } };
  });
  const lb = createLeaderboard(tmpFile(), remote);
  await lb.init();
  lb.addScore(entry(5));
  await lb.flush();
  const sets = calls.filter((c) => c.cmd[0] === 'SET');
  assert.equal(sets.length, 1);
  assert.deepEqual(JSON.parse(sets[0].cmd[2]).map((e) => e.score), [7, 5]);
  assert.deepEqual(lb.getTop(10).map((e) => e.score), [7, 5]);
});

test('two saves queued during a failed read keep the remote entries', async () => {
  let gets = 0;
  const { calls, remote } = fakeUpstash((cmd) => {
    if (cmd[0] !== 'GET') return { body: { result: 'OK' } };
    if ((gets += 1) === 1) throw new Error('ECONNREFUSED');
    return { body: { result: JSON.stringify([entry(7)]) } };
  });
  const lb = createLeaderboard(tmpFile(), remote);
  await lb.init();
  lb.addScore(entry(5));
  lb.addScore(entry(6));
  await lb.flush();
  const sets = calls.filter((c) => c.cmd[0] === 'SET').map((c) => JSON.parse(c.cmd[2]).map((e) => e.score));
  assert.ok(sets.length >= 1);
  assert.ok(sets.every((s) => s.includes(7)));
  assert.deepEqual(sets.at(-1), [7, 6, 5]);
});

test('a failed save does not stop the next one', async () => {
  let n = 0;
  const { calls, remote } = fakeUpstash((cmd) => {
    if (cmd[0] === 'SET' && (n += 1) === 1) throw new Error('blip');
    return { body: { result: cmd[0] === 'GET' ? null : 'OK' } };
  });
  const lb = createLeaderboard(tmpFile(), remote);
  await lb.init();
  lb.addScore(entry(1));
  lb.addScore(entry(2));
  await lb.flush();
  assert.equal(calls.filter((c) => c.cmd[0] === 'SET').length, 2);
});

test('remoteFromEnv needs both variables', () => {
  assert.equal(remoteFromEnv({ UPSTASH_REDIS_REST_URL: 'https://x' }), undefined);
  assert.equal(remoteFromEnv({ UPSTASH_REDIS_REST_TOKEN: 't' }), undefined);
  const r = remoteFromEnv({ UPSTASH_REDIS_REST_URL: 'https://x', UPSTASH_REDIS_REST_TOKEN: 't' }, () => {});
  assert.equal(r.url, 'https://x');
  assert.equal(r.token, 't');
});
