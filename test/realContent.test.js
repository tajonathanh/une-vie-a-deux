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

test('solo events: counts per age band, prison, traits', () => {
  const c = loadContent();
  const solo = c.events.filter((e) => e.target === 'solo' && e.category !== 'chaos');
  const range = (e) => [e.conditions.age?.min ?? 0, e.conditions.age?.max ?? Infinity];
  const inBand = (lo, hi) => solo.filter((e) => { const [a, b] = range(e); return a >= lo && b <= hi; }).length;
  assert.ok(solo.length >= 80, `solo : ${solo.length}`);
  assert.ok(inBand(0, 5) >= 8, `0-5 : ${inBand(0, 5)}`);
  assert.ok(inBand(6, 17) >= 15, `6-17 : ${inBand(6, 17)}`);
  assert.ok(inBand(18, 59) >= 30, `18-59 : ${inBand(18, 59)}`);
  assert.ok(inBand(60, Infinity) >= 15, `60+ : ${inBand(60, Infinity)}`);
  assert.ok(solo.filter((e) => e.conditions.prison?.min >= 1).length >= 5, 'prison');
  for (const t of c.traits) {
    const n = solo.filter((e) => e.conditions.traits?.includes === t.id).length;
    assert.ok(n >= 1 && n <= 3, `trait ${t.id} : ${n} événement(s)`);
  }
});
