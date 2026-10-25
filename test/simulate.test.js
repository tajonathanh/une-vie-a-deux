'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { simulate } = require('../scripts/simulate');

test('simulate : 4 vies = 2 parties tracées, avec instantanés et choix variés', { timeout: 120000 }, async () => {
  const { meta, traces } = await simulate({ lives: 4, seed: 1 });
  assert.equal(meta.lives, 4);
  assert.equal(traces.length, 2);
  for (const t of traces) {
    assert.ok(t.end);
    assert.ok(t.decisions.length > 0);
    assert.ok(t.snapshots.length > 0);
    assert.deepEqual(Object.keys(t.snapshots[0].stats).sort(), ['apparence', 'argent', 'bonheur', 'celebrite', 'intelligence', 'sante']);
  }
  const byEvent = {};
  for (const d of traces.flatMap((t) => t.decisions)) if (d.k !== 'action' && d.k !== 'ready' && d.c != null) (byEvent[d.id] ||= new Set()).add(d.c);
  assert.ok(Object.values(byEvent).some((s) => s.size > 1), 'tous les choix sont identiques');
});

test('simulate : plusieurs relations quand non forcée, --rel force', { timeout: 120000 }, async () => {
  const r = await simulate({ lives: 12, seed: 1 });
  assert.ok(new Set(r.traces.map((t) => t.rel)).size > 1, 'une seule relation');
  const f = await simulate({ lives: 4, seed: 1, rel: 'friends' });
  assert.deepEqual(f.traces.map((t) => t.rel), ['friends', 'friends']);
});

test('simulate : le plafond de parties ne le fait pas planter (parties finies balayées)', { timeout: 120000 }, async () => {
  const store = require('../server/gameStore');
  for (let i = 0; i < 497; i += 1) store.createGame('couple', 'X').emptySince = Date.now() - 1; // parties mortes en attente de balayage
  try {
    const r = await simulate({ lives: 8, seed: 1 });
    assert.equal(r.traces.length, 4);
  } finally {
    store.sweepGames(Infinity);
  }
});
