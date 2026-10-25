'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fitsBand, BANDS } = require('../scripts/event-coverage');

const fits = (conditions) => BANDS.filter((b) => fitsBand(conditions, b)).map((b) => b.label);

test('age {min,max} : toutes les tranches qui intersectent', () => {
  assert.deepEqual(fits({ age: { min: 22, max: 70 } }), ['18-29', '30-59', '60-79']);
});

test('sans condition d\'âge : toutes les tranches', () => {
  assert.equal(fits({}).length, BANDS.length);
  assert.equal(fits(undefined).length, BANDS.length);
  assert.equal(fits({ flag: true }).length, BANDS.length);
});

test('âge numérique : sa seule tranche', () => {
  assert.deepEqual(fits({ age: 40 }), ['30-59']);
  assert.deepEqual(fits({ age: 6 }), ['6-17']);
});
