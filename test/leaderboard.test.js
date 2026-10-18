'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLeaderboard } = require('../server/services/leaderboard');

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
