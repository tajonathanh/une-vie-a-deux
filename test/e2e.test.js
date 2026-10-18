'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { io } = require('socket.io-client');

const store = require('../server/gameStore');
const { createLeaderboard } = require('../server/services/leaderboard');
const { start } = require('../server/index');

const lbFile = path.join(os.tmpdir(), `vie-a-deux-e2e-${process.pid}.json`);
let server;
let url;

before(async () => {
  store._setLeaderboard(createLeaderboard(lbFile)); // jamais server/runtime/leaderboard.json
  server = await start(0);
  url = `http://localhost:${server.port}`;
});

after(async () => {
  await server.close();
  fs.rmSync(lbFile, { force: true });
});

// Bot : garde le dernier état reçu et la suite des tours vus.
function bot() {
  const socket = io(url, { transports: ['websocket'], forceNew: true });
  const b = { socket, state: null, turns: [] };
  socket.on('state_update', (s) => {
    b.state = s;
    if (b.turns.at(-1) !== s.turn) b.turns.push(s.turn);
  });
  b.emit = (event, payload) => socket.timeout(5000).emitWithAck(event, payload);
  return b;
}

async function pair() {
  const a = bot();
  const b = bot();
  const created = await a.emit('create_game', { name: 'Alice', rel: 'couple' });
  assert.equal(created.ok, true);
  const joined = await b.emit('join_game', { name: 'Bob', code: created.code });
  assert.equal(joined.ok, true);
  return { a, b, code: created.code };
}

const tick = () => new Promise((r) => setTimeout(r, 2));

// Un pas de jeu : une seule intention, d'après le dernier état reçu. Renvoie false si rien à faire.
async function step(b) {
  const s = b.state;
  if (!s || s.phase !== 'playing') return false;
  if (s.currentEvent) {
    await b.emit('answer_event', { eventId: s.currentEvent.id, choiceId: s.currentEvent.options[0].id });
    return true;
  }
  if (s.duoEvent && !s.duoEvent.answered && s.me.vivant) {
    await b.emit('answer_duo_event', { choiceId: s.duoEvent.options[0].id });
    return true;
  }
  const action = Object.entries(s.actions).filter(([menu]) => menu !== 'crime').flatMap(([, l]) => l)[0];
  if (s.actionsLeft > 0 && action) {
    await b.emit('do_action', { actionId: action.id });
    return true;
  }
  if (!s.ready) {
    await b.emit('ready', { turn: s.turn });
    await b.emit('ready', { turn: s.turn }); // double clic : ne doit pas sauter un tour
    return true;
  }
  return false;
}

test('full life ends', { timeout: 60000 }, async () => {
  const { a, b } = await pair();
  const t0 = Date.now();
  try {
    while (a.state.turn <= 200 && !(a.state.phase === 'finished' && b.state.phase === 'finished')) {
      const moved = (await step(a)) | (await step(b));
      if (!moved) await tick(); // on attend l'autre joueur
    }
    assert.equal(a.state.phase, 'finished');
    for (const bt of [a, b]) {
      assert.ok(bt.state.ending.obituaries.A, 'nécrologie A');
      assert.ok(bt.state.ending.obituaries.B, 'nécrologie B');
      for (let i = 1; i < bt.turns.length; i += 1) assert.equal(bt.turns[i] - bt.turns[i - 1], 1, `tours ${bt.turns}`);
    }
    console.log(`# vie complète : ${a.state.turn} tours, ${Date.now() - t0} ms`);
  } finally {
    a.socket.close();
    b.socket.close();
  }
});

test('rejoin restores the current event', async () => {
  const { a, b, code } = await pair();
  try {
    await tick();
    const prev = b.state;
    b.socket.close();
    const b2 = bot();
    const res = await b2.emit('rejoin', { code, slot: 'B', name: 'Bob' });
    assert.equal(res.ok, true);
    assert.equal(b2.state.currentEvent?.id, prev.currentEvent?.id);
    assert.equal(b2.state.actionsLeft, prev.actionsLeft);
    assert.equal(b2.state.me.nom, 'Bob');
    assert.equal(b2.state.autre.connected, true);
    b2.socket.close();
    const intrus = bot();
    const wrong = await intrus.emit('rejoin', { code, slot: 'B', name: 'Intrus' });
    intrus.socket.close();
    assert.equal(wrong.ok, false);
  } finally {
    a.socket.close();
  }
});

test('badge catalog hides secrets', async () => {
  const res = await fetch(`${url}/api/badges`);
  assert.equal(res.status, 200);
  const badges = await res.json();
  assert.ok(badges.length > 0);
  for (const badge of badges) {
    assert.ok(!('conditions' in badge));
    if (badge.secret) assert.equal(badge.name, '???');
  }
});
