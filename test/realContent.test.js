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
