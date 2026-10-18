'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPlayer } = require('../server/services/npcs');
const { createDuo } = require('../server/gameLogic');
const { getAvailableActions, findAvailableAction } = require('../server/services/actions');

const out = [{ weight: 1, text: 'ok', effects: {} }];
const content = {
  names: { prenoms: ['Josiane'] },
  traits: [{ id: 'sportif', label: 'Sportif', description: '' }],
  actions: [
    { id: 'jouer', menu: 'activites', title: 'Jouer', description: 'Avec {autre}', outcomes: out },
    { id: 'casino', menu: 'argent', title: 'Casino', description: '', outcomes: out },
    { id: 'evasion', menu: 'prison', title: 'Évasion', description: '', outcomes: out },
    { id: 'hanter', menu: 'fantome', title: 'Hanter', description: '', outcomes: out },
    { id: 'appeler', menu: 'autre', title: 'Appeler', description: '', outcomes: out },
    { id: 'epouse', menu: 'amour', title: 'Voir {autre.conjoint}', description: '', outcomes: out },
    { id: 'riche', menu: 'activites', title: 'Yacht', description: '', conditions: { argent: { min: 50 } }, outcomes: out },
  ],
};
content.actionsById = new Map(content.actions.map((a) => [a.id, a]));
const mk = (age) => {
  const g = { rel: 'friends', duo: createDuo('friends'), players: { A: createPlayer('Ana', content, () => 0), B: createPlayer('Bob', content, () => 0) } };
  g.players.A.age = age; g.players.B.age = age;
  return g;
};
const ids = (r) => Object.values(r).flat().map((a) => a.id);

test('age 10 has no casino', () => {
  const r = getAvailableActions(content, mk(10), 'A');
  assert.deepEqual(ids(r), ['jouer', 'appeler']);
  assert.equal(r.activites[0].description, 'Avec Bob');
  assert.deepEqual(Object.keys(getAvailableActions(content, mk(30), 'A')), ['activites', 'argent', 'autre']);
});

test('prison shows only prison menu', () => {
  const g = mk(30); g.players.A.prison = 2;
  assert.deepEqual(Object.keys(getAvailableActions(content, g, 'A')), ['prison']);
});

test('ghost shows only fantome menu', () => {
  const g = mk(30); g.players.A.vivant = false; g.players.A.fantome = true; g.players.A.prison = 2;
  assert.deepEqual(Object.keys(getAvailableActions(content, g, 'A')), ['fantome']);
});

test('autre menu empty when other dead', () => {
  const g = mk(30); g.players.B.vivant = false; g.players.B.fantome = true;
  assert.ok(!('autre' in getAvailableActions(content, g, 'A')));
});

test('action with {autre.conjoint} hidden when no conjoint', () => {
  assert.ok(!ids(getAvailableActions(content, mk(30), 'A')).includes('epouse'));
  const g = mk(30); g.players.B.pnj.conjoint = { nom: 'Zoé', relation: 50 };
  assert.equal(getAvailableActions(content, g, 'A').amour[0].title, 'Voir Zoé');
});

test('conditions filter actions', () => {
  const g = mk(30); g.players.A.argent = 80;
  assert.ok(ids(getAvailableActions(content, g, 'A')).includes('riche'));
});

test('findAvailableAction rejects unavailable id', () => {
  assert.equal(findAvailableAction(content, mk(10), 'A', 'casino'), null);
  assert.equal(findAvailableAction(content, mk(10), 'A', 'nope'), null);
  assert.equal(findAvailableAction(content, mk(30), 'A', 'casino').id, 'casino');
});
