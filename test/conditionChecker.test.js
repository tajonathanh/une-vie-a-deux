'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { areConditionsMet } = require('../server/services/conditionChecker');

test('dotted path min', () => {
  const c = { 'duo.complicite': { min: 50 } };
  assert.equal(areConditionsMet(c, { duo: { complicite: 60 } }), true);
  assert.equal(areConditionsMet(c, { duo: { complicite: 40 } }), false);
});

test('exists', () => {
  const c = { 'autre.pnj.conjoint': { exists: true } };
  assert.equal(areConditionsMet(c, { autre: { pnj: {} } }), false);
  assert.equal(areConditionsMet(c, { autre: { pnj: { conjoint: { nom: 'X' } } } }), true);
  assert.equal(areConditionsMet({ 'autre.pnj.conjoint': { exists: false } }, { autre: { pnj: {} } }), true);
});

test('flags has/not', () => {
  const c = { flags: { has: ['a'], not: ['b'] } };
  assert.equal(areConditionsMet(c, { flags: ['a'] }), true);
  assert.equal(areConditionsMet(c, { flags: ['a', 'b'] }), false);
});

test('missing path with min is false', () => {
  assert.equal(areConditionsMet({ 'duo.complicite': { min: 0 } }, {}), false);
});

test('bare number equality', () => {
  assert.equal(areConditionsMet({ prison: 0 }, { prison: 0 }), true);
  assert.equal(areConditionsMet({ prison: 0 }, { prison: 2 }), false);
});

test('relation oneOf', () => {
  const c = { relation: ['couple', 'friends'] };
  assert.equal(areConditionsMet(c, { relation: 'friends' }), true);
  assert.equal(areConditionsMet(c, { relation: 'siblings' }), false);
});

test('missing flags: not and noneOf are true, has is false', () => {
  assert.equal(areConditionsMet({ flags: { not: ['b'] } }, {}), true);
  assert.equal(areConditionsMet({ 'duo.flags': { not: ['x'] } }, {}), true);
  assert.equal(areConditionsMet({ flags: { noneOf: ['b'] } }, {}), true);
  assert.equal(areConditionsMet({ flags: { has: ['b'] } }, {}), false);
});

test('null scalar: not true, equals/oneOf/min false', () => {
  assert.equal(areConditionsMet({ metier: { not: 'x' } }, { metier: null }), true);
  assert.equal(areConditionsMet({ metier: { equals: 'x' } }, { metier: null }), false);
  assert.equal(areConditionsMet({ metier: { oneOf: ['x'] } }, { metier: null }), false);
  assert.equal(areConditionsMet({ age: { min: 0 } }, {}), false);
});

test('exists:false with other keys and null value is true', () => {
  assert.equal(areConditionsMet({ metier: { exists: false, not: 'x' } }, { metier: null }), true);
});

test('contains: string match, no match, null and number values', () => {
  const c = { causeMort: { contains: 'rire' } };
  assert.equal(areConditionsMet(c, { causeMort: 'Ana meurt de rire' }), true);
  assert.equal(areConditionsMet(c, { causeMort: 'mort de vieillesse' }), false);
  assert.equal(areConditionsMet(c, { causeMort: null }), false);
  assert.equal(areConditionsMet(c, { causeMort: 42 }), false);
});
