'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPlayer, addNpc, removeNpc, renderText, canRender } = require('../server/services/npcs');

const content = { names: { prenoms: ['Josiane'] }, traits: [{ id: 'sportif', label: 'Sportif', description: '' }] };
const seq = (...v) => () => v.shift();
const game = () => ({ players: { A: createPlayer('Ana', content, () => 0), B: createPlayer('Bob', content, () => 0) } });

test('birth stats in 10-90', () => {
  const lo = createPlayer('X', content, () => 0);
  const hi = createPlayer('X', content, () => 0.999);
  for (const s of ['bonheur', 'sante', 'intelligence', 'apparence']) {
    assert.equal(lo[s], 10);
    assert.equal(hi[s], 90);
  }
  assert.equal(lo.celebrite, 0);
  assert.equal(lo.argent, 0);
});

test('one trait and two parents', () => {
  const p = createPlayer('X', content, () => 0);
  assert.deepEqual(p.traits, ['sportif']);
  assert.equal(p.pnj.mere.nom, 'Josiane');
  assert.equal(p.pnj.pere.relation, 50);
});

test("renders other's mother", () => {
  assert.equal(renderText("{autre.mere} t'appelle", game(), 'A'), "Josiane t'appelle");
  assert.equal(renderText('{moi} et {autre}', game(), 'B'), 'Bob et Ana');
});

test('canRender false without conjoint', () => {
  const g = game();
  assert.equal(canRender(['{autre.conjoint} sourit'], g, 'A'), false);
  assert.equal(canRender(['{autre.mere}'], g, 'A'), true);
});

test('removeNpc conjoint goes to ex', () => {
  const p = createPlayer('X', content, () => 0);
  addNpc(p, 'conjoint', content, () => 0);
  removeNpc(p, 'conjoint');
  assert.equal(p.pnj.conjoint, undefined);
  assert.equal(p.pnj.ex.length, 1);
});

test('list role renders last', () => {
  const c = { ...content, names: { prenoms: ['Léa', 'Tom'] } };
  const g = game();
  addNpc(g.players.B, 'enfant', c, () => 0);
  addNpc(g.players.B, 'enfant', c, () => 0.99);
  assert.equal(renderText('{autre.enfant}', g, 'A'), 'Tom');
});
