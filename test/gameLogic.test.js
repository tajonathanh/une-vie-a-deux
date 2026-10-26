'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../server/gameLogic');
const { createPlayer } = require('../server/services/npcs');

const content = { names: { prenoms: ['Zoé'] }, traits: [{ id: 't' }], jobsById: new Map([['dev', { salaire: 4000 }]]) };
const mk = (rel = 'couple') => ({
  rel, duo: L.createDuo(rel),
  players: { A: createPlayer('Ana', content, () => 0.5), B: createPlayer('Bob', content, () => 0.5) },
});
const fixed = (v) => () => v;

test('constantes réexportées', () => {
  assert.deepEqual(L.PERSONAL_STATS, ['bonheur', 'sante', 'intelligence', 'apparence', 'celebrite']);
  assert.ok(L.REL_LABELS.couple && L.otherSlot('A') === 'B');
});

test('risky argent est ×1000', () => {
  for (const r of [0, 0.5, 0.999]) {
    const g = mk();
    const { deltas } = L.applyEffects(g, 'A', { argent: 'risky' }, content, { cause: 'x' }, fixed(r));
    assert.ok(deltas.argent >= -12000 && deltas.argent <= 18000 && deltas.argent % 1000 === 0);
    assert.equal(g.players.A.argent, deltas.argent);
    assert.equal(g.players.A.argentMax, Math.max(0, deltas.argent));
  }
});

test('clamp 0-100', () => {
  const g = mk();
  g.players.A.sante = 95;
  const { deltas } = L.applyEffects(g, 'A', { sante: 20, 'duo.complicite': -80 }, content, {}, Math.random);
  assert.equal(g.players.A.sante, 100);
  assert.equal(deltas.sante, 5);
  assert.equal(g.duo.complicite, 0);
  assert.equal(deltas['duo.complicite'], -50);
});

test("dette du point de vue de B", () => {
  const g = mk();
  L.applyEffects(g, 'B', { 'duo.dette': 100 }, content, {}, Math.random);
  assert.equal(g.duo.dette, -100);
  assert.equal(L.buildContext(g, 'B').duo.dette, 100);
  assert.equal(L.buildContext(g, 'A').duo.dette, -100);
});

test('autre.* touche l\'autre, sauf s\'il est mort', () => {
  const g = mk();
  const b = g.players.B.bonheur;
  L.applyEffects(g, 'A', { 'autre.bonheur': -5, 'autre.argent': 2 }, content, {}, Math.random);
  assert.equal(g.players.B.bonheur, b - 5);
  assert.equal(g.players.B.argent, 2);
  L.killPlayer(g, 'B', 'test');
  L.applyEffects(g, 'A', { 'autre.bonheur': -5 }, content, {}, Math.random);
  assert.equal(g.players.B.bonheur, b - 5);
});

test('prison ajoute casier et compteur', () => {
  const g = mk();
  L.applyEffects(g, 'A', { prison: 3 }, content, {}, Math.random);
  const p = g.players.A;
  assert.equal(p.prison, 3); assert.equal(p.casier, 1); assert.equal(p.compteurs.prison, 1);
});

test('évasion réduit la peine sans casier ni compteur, jamais négatif', () => {
  const g = mk();
  const p = g.players.A;
  p.prison = 3;
  const { deltas } = L.applyEffects(g, 'A', { prison: -5 }, content, {}, Math.random);
  assert.equal(p.prison, 0); assert.equal(p.casier, 0); assert.equal(p.compteurs.prison, undefined);
  assert.equal(deltas.prison, -3);
  L.applyEffects(g, 'A', { prison: 2 }, content, {}, Math.random);
  assert.equal(p.prison, 2); assert.equal(p.casier, 1); assert.equal(p.compteurs.prison, 1);
});

test('metier fixe le salaire', () => {
  const g = mk();
  L.applyEffects(g, 'A', { metier: 'dev' }, content, {}, Math.random);
  assert.equal(g.players.A.salaire, 4000);
  L.applyEffects(g, 'A', { metier: null }, content, {}, Math.random);
  assert.equal(g.players.A.metier, null); assert.equal(g.players.A.salaire, 0);
});

test('mort 1 tue avec cause, idempotent', () => {
  const g = mk();
  const r = L.applyEffects(g, 'A', { mort: 1 }, content, { cause: 'accident' }, fixed(0.5));
  assert.equal(r.died, true);
  assert.equal(g.players.A.vivant, false); assert.equal(g.players.A.fantome, true);
  assert.equal(g.players.A.causeMort, 'accident');
  const n = g.players.A.moments.length;
  L.killPlayer(g, 'A', 'autre');
  assert.equal(g.players.A.causeMort, 'accident'); assert.equal(g.players.A.moments.length, n);
});

test('sante à 0 tue', () => {
  const g = mk();
  const r = L.applyEffects(g, 'A', { sante: -100 }, content, { cause: 'maladie' }, Math.random);
  assert.equal(r.died, true); assert.equal(g.players.A.causeMort, 'maladie');
});

test('echangeCorps échange les 4 stats', () => {
  const g = mk();
  Object.assign(g.players.A, { bonheur: 1, sante: 2, intelligence: 3, apparence: 4 });
  Object.assign(g.players.B, { bonheur: 11, sante: 12, intelligence: 13, apparence: 14 });
  L.applyEffects(g, 'A', { echangeCorps: true }, content, {}, Math.random);
  assert.deepEqual([g.players.A.bonheur, g.players.A.apparence, g.players.B.sante], [11, 14, 2]);
  assert.ok(g.duo.flags.includes('echange_corps'));
});

test('flags, pnj, compteurs, enfants, statut', () => {
  const g = mk();
  L.applyEffects(g, 'A', { setFlags: ['f', 'f'], setDuoFlags: ['d'], addPnj: 'ami', compteurs: { x: 2 }, enfants: 1, 'duo.statut': 'marie', etudes: 'bac' }, content, {}, Math.random);
  L.applyEffects(g, 'A', { setFlags: ['f'], compteurs: { x: 1 } }, content, {}, Math.random);
  const p = g.players.A;
  assert.deepEqual(p.flags, ['f']); assert.deepEqual(g.duo.flags, ['d']);
  assert.ok(p.pnj.ami); assert.equal(p.compteurs.x, 3); assert.equal(p.enfants, 1);
  assert.equal(g.duo.statut, 'marie'); assert.equal(p.etudes, 'bac');
  L.applyEffects(g, 'A', { removePnj: 'ami' }, content, {}, Math.random);
  assert.equal(p.pnj.ami, undefined);
});

test('buildContext', () => {
  const g = mk();
  const c = L.buildContext(g, 'A');
  assert.equal(c.relation, 'couple'); assert.equal(c.bonheur, g.players.A.bonheur);
  assert.equal(c.autre.nom, 'Bob'); assert.ok('pnj' in c.autre && 'vivant' in c.autre);
  assert.equal(L.createDuo('friends').statut, 'normal');
});

test('resolveChoice', () => {
  assert.deepEqual(L.resolveChoice({ effects: { a: 1 }, notifyOther: 'n' }, Math.random), { text: null, effects: { a: 1 }, notifyOther: 'n', improbable: false });
  const choice = { notifyOther: 'c', outcomes: [{ weight: 1, text: 'rare', effects: {} }, { weight: 9, text: 'commun', effects: {}, notifyOther: 'o' }] };
  const r1 = L.resolveChoice(choice, fixed(0));
  assert.equal(r1.text, 'rare'); assert.equal(r1.improbable, true); assert.equal(r1.notifyOther, 'c');
  const r2 = L.resolveChoice(choice, fixed(0.99));
  assert.equal(r2.text, 'commun'); assert.equal(r2.improbable, false); assert.equal(r2.notifyOther, 'o');
});

test('hystérésis fâché', () => {
  const d = L.createDuo('couple');
  const set = (v) => { d.complicite = v; d.confiance = v; L.updateDuoStatus(d); return d.fache; };
  assert.equal(set(14), true); assert.equal(set(20), true); assert.equal(set(26), false);
});

test('killPlayer flags a death during body swap', () => {
  const g = mk();
  L.killPlayer(g, 'A', 'x');
  assert.ok(!g.players.A.flags.includes('mort_pendant_echange'));
  g.duo.flags.push('echange_corps');
  L.killPlayer(g, 'B', 'y');
  assert.ok(g.players.B.flags.includes('mort_pendant_echange'));
});

test('softGain : gains positifs réduits près du plafond', () => {
  assert.equal(L.softGain(40, 10), 10);
  assert.equal(L.softGain(75, 10), 5);
  assert.equal(L.softGain(90, 10), 2);
  assert.equal(L.softGain(90, -10), -10);
  assert.equal(L.softGain(100, 10), 0);
});

test('applyEffects : bonheur saturé, autre.bonheur selon la cible', () => {
  const g = mk();
  g.players.A.bonheur = 75;
  g.players.B.bonheur = 90;
  L.applyEffects(g, 'A', { bonheur: 10, 'autre.bonheur': 10 }, content, { cause: 'x' }, fixed(0.5));
  assert.equal(g.players.A.bonheur, 80);
  assert.equal(g.players.B.bonheur, 92);
});

test('livingCost : au-dessus du plancher seulement', () => {
  assert.equal(L.livingCost(120000, 2), 24000);
  assert.equal(L.livingCost(20000, 1), 0);
  assert.equal(L.livingCost(-5000, 1), 0);
});

test('livingCost : jamais plus que l\'excédent au-dessus du plancher', () => {
  assert.equal(L.livingCost(120000, 12), 100000);
});
