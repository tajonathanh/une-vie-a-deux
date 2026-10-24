'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isOffensive } = require('../server/services/nameFilter');

test('catches offensive names in plain, accented and leet forms', () => {
  for (const n of ['Connard', 'ENCULÉ', 's4lope', 'le con', 'Jean le con', 'FUCK', 'pute',
    'pédé', 'Pédé', 'nègre', 'pétasse', 'Couille', 'negro', 'shit', 'retard']) assert.equal(isOffensive(n), true, n);
});
test('does not catch real names that contain a short bad word', () => {
  for (const n of ['Constance', 'Pascal', 'Nicolas', 'Cassandra', 'Scunthorpe', 'Léa', 'Joueur 1', '',
    'Montenegro', 'Negroni', 'Yoshitaka', 'Leretard']) assert.equal(isOffensive(n), false, n);
});
