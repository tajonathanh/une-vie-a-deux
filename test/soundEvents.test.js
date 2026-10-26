const test = require('node:test');
const assert = require('node:assert');
const { soundsFor } = require('../public/sound-events.js');

const st = (o = {}) => ({ phase: 'playing', turn: 1, me: { vivant: true }, duoEvent: null, ...o });

test('prev null -> aucun son (rechargement)', () => {
  assert.deepStrictEqual(soundsFor(null, st()), []);
  assert.deepStrictEqual(soundsFor(null, st({ phase: 'finished' })), []);
});
test('partner : waiting -> playing', () => {
  assert.deepStrictEqual(soundsFor(st({ phase: 'waiting' }), st()), ['partner']);
});
test('turn : turn augmente en jeu', () => {
  assert.deepStrictEqual(soundsFor(st(), st({ turn: 2 })), ['turn']);
});
test('duo : nouvel evenement ou id different', () => {
  assert.deepStrictEqual(soundsFor(st(), st({ duoEvent: { id: 'a' } })), ['duo']);
  assert.deepStrictEqual(soundsFor(st({ duoEvent: { id: 'a' } }), st({ duoEvent: { id: 'b' } })), ['duo']);
  assert.deepStrictEqual(soundsFor(st({ duoEvent: { id: 'a' } }), st({ duoEvent: { id: 'a' } })), []);
});
test('death : vivant -> mort', () => {
  assert.deepStrictEqual(soundsFor(st(), st({ me: { vivant: false } })), ['death']);
});
test('end : vers finished', () => {
  assert.deepStrictEqual(soundsFor(st(), st({ phase: 'finished' })), ['end']);
});
test('aucun changement -> []', () => {
  assert.deepStrictEqual(soundsFor(st(), st()), []);
});
test('turn + death dans la meme mise a jour', () => {
  assert.deepStrictEqual(soundsFor(st(), st({ turn: 2, me: { vivant: false } })), ['turn', 'death']);
});
test('duo : une révélation qui apparaît joue le son, une seule fois', () => {
  assert.deepStrictEqual(soundsFor(st(), st({ duoReveal: { x: 1 } })), ['duo']);
  assert.deepStrictEqual(soundsFor(st({ duoReveal: { x: 1 } }), st({ duoReveal: { x: 1 } })), []);
  // événement duo et révélation dans la même mise à jour : un seul son
  assert.deepStrictEqual(soundsFor(st(), st({ duoEvent: { id: 'a' }, duoReveal: { x: 1 } })), ['duo']);
});
