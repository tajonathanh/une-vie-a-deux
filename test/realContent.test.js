'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadContent, MENUS } = require('../server/services/contentLoader');

test('real content loads', () => {
  const c = loadContent();
  assert.ok(c.events.length >= 57);
  assert.ok(c.events.every((e) => !('slot' in e)));
  for (const menu of MENUS.filter((m) => m !== 'prison' && m !== 'fantome')) {
    assert.ok(c.actions.some((a) => a.menu === menu), `menu sans action : ${menu}`);
  }
});

test('content targets', () => {
  const c = loadContent();
  assert.ok(c.actions.length >= 40);
  assert.ok(c.jobs.length >= 20);
  assert.ok(c.traits.length >= 15);
  assert.ok(c.deaths.length >= 15);
  for (const menu of MENUS) assert.ok(c.actions.some((a) => a.menu === menu), `menu vide : ${menu}`);
  // risque de mort annoncé dans la description = part du poids des issues mortelles
  for (const a of c.actions) {
    const m = a.description.match(/(\d+) % de mourir/);
    if (!m) continue;
    const total = a.outcomes.reduce((s, o) => s + o.weight, 0);
    const mort = a.outcomes.filter((o) => o.effects.mort).reduce((s, o) => s + o.weight * o.effects.mort, 0);
    assert.ok(Math.abs((100 * mort) / total - Number(m[1])) < 0.5, `${a.id} : ${m[1]} % annoncé, ${(100 * mort) / total} % réel`);
  }
  // fantômes : uniquement autre.*, compteurs, notifyOther
  for (const a of c.actions.filter((x) => x.menu === 'fantome')) {
    for (const o of a.outcomes) for (const k of Object.keys(o.effects)) assert.ok(k.startsWith('autre.') || k === 'compteurs', `${a.id} : effet ${k}`);
  }
});
