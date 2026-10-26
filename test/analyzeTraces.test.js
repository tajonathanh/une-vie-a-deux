'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { analyze, formatReport } = require('../scripts/analyze-traces');

// Contenu minimal : e1 (tout âge), e2 (80+ seulement), d1 duo, a1 action.
const opt = (id) => ({ id });
const content = {
  events: [
    { id: 'e1', options: [opt('x'), opt('y')], conditions: {} },
    { id: 'e2', options: [opt('x')], conditions: { age: { min: 80 } } },
    { id: 'd1', options: [opt('x')], conditions: {} },
  ],
  actions: [{ id: 'a1', conditions: {} }, { id: 'a2', conditions: { age: { min: 80 } } }],
};
const dec = (k, id, c, a, ms = 1000) => ({ k, id, c, s: 'A', t: 1, a, ms });
const game = (decisions, extra = {}) => ({ rel: 'x', startedAt: 0, end: 'finished', dropped: 0, decisions, ...extra });

test('vus, gamesPct, répartition des choix, actions, unknown', () => {
  const r = analyze([
    game([dec('event', 'e1', 0, 10), dec('event', 'e1', 1, 10), dec('action', 'a1', null, 10), dec('event', 'zzz', 0, 10)]),
    game([dec('event', 'e1', 0, 20)]),
  ], content);
  assert.equal(r.games, 2);
  assert.equal(r.events.e1.seen, 3);
  assert.equal(r.events.e1.gamesPct, 100);
  assert.ok(Math.abs(r.events.e1.choices['0'] - 66.7) < 0.1);
  assert.equal(r.actions.a1.taken, 1);
  assert.deepEqual(r.unknown, ['zzz']);
});

test('faux choix : 29 non, 30 à 86 % oui, 30 à 85 % non', () => {
  const mk = (n, top) => [game(Array.from({ length: n }, (_, i) => dec('event', 'e1', i < top ? 0 : 1, 10)))];
  assert.equal(analyze(mk(29, 29), content).fakeChoices.length, 0);
  assert.equal(analyze(mk(100, 86), content).fakeChoices.length, 1);
  assert.equal(analyze(mk(100, 85), content).fakeChoices.length, 0);
  const r = analyze(mk(30, 30), content);
  assert.equal(r.fakeChoices[0].choice, '0');
  assert.equal(r.fakeChoices[0].n, 30);
});

test('faux choix : un événement à une seule option n\'en est jamais un', () => {
  const mk = (id) => [game(Array.from({ length: 30 }, (_, i) => dec('event', id, i < 27 ? 0 : 1, 10)))];
  assert.equal(analyze([game(Array.from({ length: 30 }, () => dec('event', 'e2', 0, 90)))], content).fakeChoices.length, 0); // 1 option, 100 %
  assert.equal(analyze(mk('e1'), content).fakeChoices.length, 1); // 2 options, 90 %
});

test('jamais vus limité aux âges atteignables ; surutilisés', () => {
  const r = analyze([game([dec('event', 'e1', 0, 10), dec('event', 'e1', 0, 10)])], content);
  assert.ok(r.neverSeen.includes('d1') && r.neverSeen.includes('a1'));
  assert.ok(!r.neverSeen.includes('e2') && !r.neverSeen.includes('a2')); // 80+ jamais atteint
  assert.deepEqual(r.overused, ['e1']); // 2 vues pour 1 partie
  assert.deepEqual(r.topSeen[0], 'e1');
  const r2 = analyze([game([dec('event', 'e1', 0, 85)])], content);
  assert.ok(r2.neverSeen.includes('e2'));
});

test('temps par tranche, complétion, abandon, stats', () => {
  const r = analyze([
    game([dec('event', 'e1', 0, 3, 1000), dec('ready', null, null, 40, 3000), dec('event', 'e1', 0, 40, 2000)]),
    game([dec('event', 'e1', 0, 3, 1000)], { end: 'abandoned', turn: 5 }),
  ], content);
  assert.equal(r.completionRate, 0.5);
  assert.deepEqual(r.dropOff, { 5: 1 });
  assert.equal(r.timeByBand['0-5'].ms, 2000);
  assert.equal(r.timeByBand['30-59'].ms, 5000);
  const sum = Object.values(r.timeByBand).reduce((s, b) => s + b.share, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
  assert.equal(r.medianMsByKind.event, 1000);
  assert.equal(r.statsByBand, null);
  const s = analyze([game([], { snapshots: [{ s: 'A', t: 1, a: 3, stats: { bonheur: 40 } }, { s: 'A', t: 2, a: 4, stats: { bonheur: 60 } }] })], content);
  assert.equal(s.statsByBand['0-5'].bonheur, 50);
  assert.equal(typeof formatReport(r), 'string');
});

const snap = (s, t, a, alive) => ({ s, t, a, alive, stats: { bonheur: 50 } });

test('preuves : part solo, âge de première mort, durées, solos partagés', () => {
  const ct = { events: [...content.events.map((e) => ({ ...e, target: e.id === 'd1' ? 'duo' : 'solo' }))], actions: content.actions };
  const d = (k, id, s, t, ms) => ({ k, id, c: 0, s, t, a: 20, ms });
  const g1 = game([d('event', 'e1', 'A', 1, 1000), d('event', 'e1', 'B', 1, 1000), d('event', 'e2', 'A', 2, 3000), d('event', 'd1', 'A', 3, 1000), d('event', 'd1', 'B', 3, 1000)], {
    estMinutes: 10,
    snapshots: [snap('A', 1, 20, true), snap('B', 1, 20, true), snap('A', 2, 25, false), snap('B', 2, 25, true), snap('A', 3, 26, false), snap('B', 3, 26, true)],
  });
  const g2 = game([d('event', 'e1', 'A', 1, 1000)], { estMinutes: 20, snapshots: [snap('A', 1, 69, true), snap('B', 1, 69, true), snap('A', 2, 70, true), snap('B', 2, 70, false)] });
  const g3 = game([], { estMinutes: 30, snapshots: [snap('A', 1, 5, true), snap('B', 1, 5, true)] });
  const r = analyze([g1, g2, g3], ct);
  assert.ok(Math.abs(r.soloShare.turns - 3 / 6) < 1e-9); // 3 tours solo sur 6
  assert.ok(Math.abs(r.soloShare.time - 5000 / 8000) < 1e-9); // 5000 ms sur 8000 ms
  assert.equal(r.firstDeathAge.n, 2);
  assert.equal(r.firstDeathAge.bands['18-29'], 0.5);
  assert.equal(r.firstDeathAge.bands['60-79'], 0.5);
  assert.equal(r.firstDeathAge.before60, 0.5);
  assert.deepEqual([r.durationBands.lt15, r.durationBands.mid, r.durationBands.gt25].map((x) => Math.round(x * 3)), [1, 1, 1]);
  assert.deepEqual([r.durationBands.p10, r.durationBands.p50, r.durationBands.p90], [10, 20, 30]);
  assert.equal(r.sharedSolo, 1 / 3); // g1 : e1 vu par A et B ; e2 seulement A ; d1 est un duo
  const none = analyze([game([dec('event', 'e1', 0, 10)])], content);
  assert.deepEqual([none.soloShare, none.firstDeathAge, none.durationBands, none.sharedSolo], [null, null, null, null]);
});

test('âge de première mort = dernier instantané vivant, sans ./playtest-timing', () => {
  const g = game([], { snapshots: [snap('A', 1, 15, true), snap('B', 1, 15, true), snap('A', 2, 18, false), snap('B', 2, 18, true)] });
  const r = analyze([g], content);
  assert.equal(r.firstDeathAge.bands['0-17'], 1);
  assert.ok(!fs.readFileSync(require.resolve('../scripts/analyze-traces'), 'utf8').includes('playtest-timing'));
});

test('abandons par âge', () => {
  const r = analyze([game([], { end: 'abandoned', turn: 5, age: 40 }), game([], { end: 'abandoned', turn: 9, age: 45 })], content);
  assert.deepEqual(r.dropOffByAge, { '30-59': 2 });
});

test('--list : une ligne par partie triée par heure de début', () => {
  const { listGames } = require('../scripts/analyze-traces');
  const t1 = game([dec('event', 'e1', 0, 10)], { rel: 'friends', startedAt: Date.parse('2026-10-25T10:00:00Z'), turns: 40, minutes: 18.5 });
  const t0 = game([], { rel: 'couple', startedAt: Date.parse('2026-10-25T09:00:00Z'), end: 'abandoned', turn: 5 });
  const lines = listGames([t1, t0]);
  const iso = (ms) => { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
  assert.deepEqual(lines, [
    `${iso(t0.startedAt)} couple abandoned 5 - 0`,
    `${iso(t1.startedAt)} friends finished 40 18.5 1`,
  ]);
});
