'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadContent } = require('../server/services/contentLoader');

const fx = (name) => path.join(__dirname, 'fixtures', name);

// Copie la fixture valide dans un dossier temporaire et applique une modification.
function mutated(file, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'content-'));
  fs.cpSync(fx('valid'), dir, { recursive: true });
  const p = path.join(dir, file);
  fs.writeFileSync(p, JSON.stringify(fn(JSON.parse(fs.readFileSync(p, 'utf8')))));
  return dir;
}

test('loads valid fixture', () => {
  const c = loadContent(fx('valid'));
  assert.equal(c.events.length, 3);
  assert.equal(c.actions.length, 1);
  assert.equal(c.jobs.length, 1);
  assert.equal(c.eventsById.get('funerailles').target, 'reaction');
  assert.equal(c.eventsById.get('reveil').target, 'solo');
  assert.equal(c.eventsById.get('dispute').hasPerspectives, true);
  assert.deepEqual(c.names.prenoms, ['Alex', 'Sam']);
  assert.ok(c.jobsById.get('dev') && c.actionsById.get('balade'));
});

test('rejects unknown notifyOther', () => {
  assert.throws(() => loadContent(fx('broken-ref')), /nexiste_pas/);
});

test('rejects bad placeholder', () => {
  assert.throws(() => loadContent(fx('bad-placeholder')), /autre\.chien/);
});

test('rejects unknown effect key', () => {
  const dir = mutated('events/solo.json', (e) => { e.choices[0].effects.boum = 1; return e; });
  assert.throws(() => loadContent(dir), /boum/);
});

test('rejects flag never set', () => {
  const dir = mutated('events/duo.json', (e) => { e.conditions.flags = { has: ['jamais_pose'] }; return e; });
  assert.throws(() => loadContent(dir), /jamais_pose/);
});

test('rejects unknown job, trait, menu', () => {
  assert.throws(() => loadContent(mutated('events/solo.json', (e) => { e.choices[0].effects.metier = 'astronaute'; return e; })), /astronaute/);
  assert.throws(() => loadContent(mutated('events/duo.json', (e) => { e.conditions.traits = { includes: 'fou' }; return e; })), /fou/);
  assert.throws(() => loadContent(mutated('actions/activites.json', (a) => { a[0].menu = 'plage'; return a; })), /plage/);
});

test('rejects missing funerailles, duplicates, bad duo_titles', () => {
  assert.throws(() => loadContent(mutated('events/funerailles.json', (e) => ({ ...e, id: 'autre' }))), /funerailles/);
  assert.throws(() => loadContent(mutated('jobs.json', (j) => [...j, j[0]])), /dupliqu.*dev/);
  assert.throws(() => loadContent(mutated('duo_titles.json', (t) => t.slice(0, 1))), /duo_titles/);
  assert.throws(() => loadContent(mutated('names.json', (n) => ({ ...n, prenoms: [] }))), /prenoms.*vide/);
  assert.throws(() => loadContent(mutated('traits.json', () => [])), /traits.*vide/);
});

test('accepts celebrite, autre.celebrite and duo.rivalite effects', () => {
  const dir = mutated('events/solo.json', (e) => { Object.assign(e.choices[0].effects, { celebrite: 1, 'autre.celebrite': 1, 'duo.rivalite': 1 }); return e; });
  assert.doesNotThrow(() => loadContent(dir));
});

test('malformed event file names the file', () => {
  const dir = mutated('events/solo.json', (e) => e);
  fs.writeFileSync(path.join(dir, 'events', 'solo.json'), '{ nope');
  assert.throws(() => loadContent(dir), /solo\.json/);
});

test('rejects a badge counter that no content increments', () => {
  const dir = mutated('badges.json', (b) => [...b, { id: 'x', icon: 'x', name: 'X', description: 'x', secret: false, conditions: { 'compteurs.jamais_incremente': { min: 1 } } }]);
  assert.throws(() => loadContent(dir), /jamais_incremente/);
});

test('rejects empty duo_reveals list or bad placeholder', () => {
  assert.throws(() => loadContent(mutated('duo_reveals.json', (r) => ({ ...r, accord: [] }))), /duo_reveals.*accord/);
  assert.throws(() => loadContent(mutated('duo_reveals.json', (r) => ({ ...r, desaccord: ['{moi} et {chien}'] }))), /chien/);
  assert.deepEqual(Object.keys(loadContent(fx('valid')).duoReveals), ['accord', 'desaccord']);
});

test('duo_reveals : pas de préposition collée à un prénom ({moi}/{autre})', () => {
  const r = require('../server/data/duo_reveals.json');
  const bad = Object.values(r).flat().filter((l) => /(\bd'|\bde |\bà )\{/.test(l));
  assert.deepEqual(bad, []);
});
