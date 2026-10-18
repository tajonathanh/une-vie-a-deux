'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { computeFinalScore } = require('../server/services/scoring');

const joueur = (argent) => ({ bonheur: 50, sante: 50, intelligence: 50, apparence: 50, argent });
const duo = { complicite: 60, confiance: 40 };

test('score sums stats, fortune, duo and badges', () => {
  const p = joueur(1000);
  assert.equal(computeFinalScore({ players: [p, p], duo, badgeCount: 3 }), 540);
});

test('negative or zero money adds nothing', () => {
  const p = joueur(-500);
  assert.equal(computeFinalScore({ players: [p, p], duo, badgeCount: 3 }), 2 * 200 + 50 + 30);
});
