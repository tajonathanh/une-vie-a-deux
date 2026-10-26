'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../server/gameLogic');
const { createPlayer } = require('../server/services/npcs');
const { loadContent } = require('../server/services/contentLoader');

const content = { names: { prenoms: ['Zoé'] }, traits: [{ id: 't' }], jobsById: new Map() };
const mk = () => {
  const g = {
    rel: 'couple', duo: L.createDuo('couple'),
    players: { A: createPlayer('Ana', content, () => 0.5), B: createPlayer('Bob', content, () => 0.5) },
  };
  for (const p of Object.values(g.players)) p.results = [];
  return g;
};
const lethal = (g, source, age = 30) => {
  g.players.A.age = age;
  return L.applyEffects(g, 'A', { mort: 1 }, content, { cause: 'x', source }, () => 0);
};

test('actions mortelles : 16 ans minimum', () => {
  const bad = loadContent().actions.filter((a) => JSON.stringify(a.outcomes).match(/"mort":\s*("risky"|[1-9])/)
    && !((a.conditions && a.conditions.age && a.conditions.age.min) >= 16)).map((a) => a.id);
  assert.deepEqual(bad, []);
});

test('frôler la mort : une fois, avant 60 ans, depuis une action', () => {
  const g = mk();
  g.players.A.sante = 80;
  lethal(g, 'action', 59);
  const p = g.players.A;
  assert.ok(p.vivant && p.sante === 70 && p.flags.includes('frole_la_mort'));
  assert.ok(p.results.some((r) => r.includes('Ana a frôlé la mort.')));
  lethal(g, 'action');
  assert.equal(p.vivant, false);
});

test('pas de frôlement à partir de 60 ans ni hors action', () => {
  const g = mk(); lethal(g, 'action', 60); assert.equal(g.players.A.vivant, false);
  const h = mk(); lethal(h, 'event'); assert.equal(h.players.A.vivant, false);
  const i = mk(); lethal(i, undefined); assert.equal(i.players.A.vivant, false);
});

test('frôlement avec sante 10 : reste à 1', () => {
  const g = mk(); g.players.A.sante = 10;
  lethal(g, 'action');
  assert.ok(g.players.A.vivant && g.players.A.sante === 1);
});
