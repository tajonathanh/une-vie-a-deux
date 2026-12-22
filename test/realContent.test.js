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

test('chaos events: count, no mort, each notifies the other, new duo events', () => {
  const c = loadContent();
  const chaos = c.events.filter((e) => e.category === 'chaos');
  assert.ok(chaos.length >= 20, `chaos : ${chaos.length}`);
  const effectsOf = (ch) => [ch.effects, ...(ch.outcomes || []).map((o) => o.effects)];
  const notifies = (ch) => [ch.notifyOther, ...(ch.outcomes || []).map((o) => o.notifyOther)].some(Boolean);
  for (const e of chaos) {
    assert.ok(e.target === 'solo', `${e.id} : cible`);
    if (e.id !== 'chaos_fantome_hante') assert.strictEqual(e.conditions['autre.vivant'], true, `${e.id} : autre.vivant`);
    if (['chaos_test_adn'].includes(e.id)) assert.deepStrictEqual(e.relationTypes, ['friends']);
    assert.ok(e.options.some(notifies), `${e.id} : pas de notifyOther`);
    for (const ch of e.options) for (const fx of effectsOf(ch)) assert.ok(!('mort' in (fx || {})), `${e.id}/${ch.id} : mort interdit`);
  }
  const duo = c.events.filter((e) => e.target === 'duo' && e.file.includes('duo'));
  assert.ok(duo.filter((e) => e.id.startsWith('duo_')).length >= 5, 'nouveaux événements duo');
  assert.ok(c.events.some((e) => e.target === 'duo' && e.conditions['duo.fache'] === true && e.id.startsWith('duo_')), 'variante froide');
  assert.ok(c.events.some((e) => e.id.startsWith('duo_') && e.relationTypes?.includes('couple')), 'événement couple');
  assert.deepStrictEqual(c.eventsById.get('duo_reunion_demi_freres').relationTypes, ['friends']);
});

test('badges: counts, secrets have hints, duo titles', () => {
  const c = loadContent();
  assert.ok(c.badges.length >= 60, `badges : ${c.badges.length}`);
  const secret = c.badges.filter((b) => b.secret);
  assert.ok(secret.length >= 20, `secrets : ${secret.length}`);
  for (const b of secret) assert.ok(b.hint, `${b.id} : indice manquant`);
  assert.ok(c.badges.some((b) => b.id === 'premiere_vie' && !Object.keys(b.conditions).length));
  assert.ok(c.duoTitles.length >= 10);
});

test('rdm_* events are solo with 2 or 3 real choices, 2 always open', () => {
  const rdm = loadContent().events.filter((e) => e.id.startsWith('rdm_'));
  assert.ok(rdm.length >= 9);
  for (const e of rdm) {
    assert.equal(e.target, 'solo', e.id);
    assert.ok(e.options.length >= 2 && e.options.length <= 3, e.id);
    assert.ok(e.options.filter((o) => !Object.keys(o.conditions).length).length >= 2, `${e.id} : 2 choix sans condition`);
    for (const o of e.options) assert.ok(o.outcomes?.length && o.outcomes.every((x) => x.text), `${e.id}/${o.id}`);
  }
});

test('duo_reveals.json : au moins 5 lignes par liste', () => {
  const { duoReveals } = loadContent();
  assert.ok(duoReveals.accord.length >= 5 && duoReveals.desaccord.length >= 5);
});
