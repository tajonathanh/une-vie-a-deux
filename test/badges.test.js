'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateBadges, publicCatalog } = require('../server/services/badges');

const badges = [
  { id: 'vu', icon: '👀', name: 'Visible', description: 'Desc', hint: 'Indice', secret: false, conditions: {} },
  { id: 'cache', icon: '🕊️', name: 'Caché', description: 'Secret', hint: 'Pigeons', secret: true, conditions: { flags: { includes: 'pigeon' } } },
  { id: 'braqueur', icon: '💰', name: 'Braqueur', description: 'x', secret: false, conditions: { 'compteurs.braquage': { min: 3 }, flags: { includes: 'pigeon' } } },
];

test('secret badge hides name and conditions', () => {
  const cat = publicCatalog(badges);
  assert.deepEqual(cat[0], { id: 'vu', icon: '👀', name: 'Visible', description: 'Desc', hint: 'Indice', secret: false });
  assert.deepEqual(cat[1], { id: 'cache', icon: '🔒', name: '???', description: null, hint: 'Pigeons', secret: true });
  assert.equal(cat[2].hint, null);
  assert.ok(cat.every((b) => !('conditions' in b)));
});

test('badge from flag and counter', () => {
  assert.deepEqual(evaluateBadges(badges, { flags: [], compteurs: {} }), ['vu']);
  assert.deepEqual(evaluateBadges(badges, { flags: ['pigeon'], compteurs: { braquage: 2 } }), ['vu', 'cache']);
  assert.deepEqual(evaluateBadges(badges, { flags: ['pigeon'], compteurs: { braquage: 3 } }), ['vu', 'cache', 'braqueur']);
});
