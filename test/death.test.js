'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { yearStep, deathProbability, pickDeathCause } = require('../server/services/death');

test('step table', () => {
  for (const [age, step] of [[0, 6], [6, 2], [17, 2], [18, 1], [29, 2], [30, 2], [59, 2], [60, 3]]) {
    assert.equal(yearStep(age, true), step);
  }
  for (const [age, step] of [[21, 1], [22, 2], [28, 2], [29, 2]]) assert.equal(yearStep(age, true), step);
  assert.equal(yearStep(22, false), 4);
  assert.equal(yearStep(30, false), 4);
  assert.equal(yearStep(3, true), 3);
});

test('no age death before 60', () => {
  assert.equal(deathProbability(59, 0), 0);
});

test('monotonic in age', () => {
  for (let a = 60; a < 109; a++) assert.ok(deathProbability(a + 1, 50) > deathProbability(a, 50));
  assert.ok(deathProbability(300, 0) <= 1);
});

test('health lowers risk', () => {
  assert.ok(deathProbability(80, 90) < deathProbability(80, 10));
});

test('absurd cause 20%', () => {
  const deaths = [{ id: 'a', text: 'absurde' }, { id: 'b', text: 'jamais', conditions: { 'x.y': { min: 5 } } }];
  assert.equal(pickDeathCause('normal', deaths, {}, () => 0.1), 'absurde');
  assert.equal(pickDeathCause('normal', deaths, {}, () => 0.5), 'normal');
  assert.equal(pickDeathCause('normal', [deaths[1]], {}, () => 0.1), 'normal');
});
