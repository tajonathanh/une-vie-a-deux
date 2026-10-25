'use strict';
// Estime la durée humaine d'une partie : des bots jouent à pleine vitesse, on compte les décisions par tour,
// puis on applique des temps de réflexion tirés au hasard (événement 8-20 s, action 3-8 s, « Vieillir » 2 s).
// --seed initialise le RNG des temps, mais le jeu serveur utilise Math.random : les résultats sont comparables statistiquement, pas identiques.
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');

const U = (rand, min, max) => min + (max - min) * rand();

// turnLog : [{ A: { events, actions }, B: { events, actions } }] -> minutes (le tour coûte le plus lent des deux).
function estimateMinutes(turnLog, rand) {
  const player = (p) => {
    let s = 2;
    for (let i = 0; i < p.events; i += 1) s += U(rand, 8, 20);
    for (let i = 0; i < p.actions; i += 1) s += U(rand, 3, 8);
    return s;
  };
  return turnLog.reduce((sum, t) => sum + Math.max(player(t.A), player(t.B)), 0) / 60;
}

// Serveur en process, tout en mémoire (classement temporaire, stats et traces mémoire), limites levées. Jamais d'Upstash réel.
async function setupServer() {
  const { io } = require('socket.io-client');
  const store = require('../server/gameStore');
  const { createLeaderboard } = require('../server/services/leaderboard');
  const { start, limits } = require('../server/index');
  const lbFile = path.join(os.tmpdir(), `vie-a-deux-playtest-${process.pid}-${Date.now()}.json`);
  store._setLeaderboard(createLeaderboard(lbFile)); // jamais server/runtime/leaderboard.json
  store._setStats(require('../server/services/stats').createStats()); // compteurs en mémoire : jamais d'Upstash réel
  store._setTraces(require('../server/services/traces').createTraces()); // traces en mémoire : jamais d'Upstash réel
  limits.eventsPerSecond = Infinity;
  limits.gamesPerIp = Infinity;
  const server = await start(0);
  return { io, server, lbFile, url: `http://localhost:${server.port}`, store };
}


// PRNG déterministe (mulberry32), comme dans test/gameStore.test.js.
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];

function selfCheck() {
  const log = [{ A: { events: 2, actions: 3 }, B: { events: 1, actions: 0 } }];
  assert.equal(estimateMinutes(log, () => 0), (2 * 8 + 3 * 3 + 2) / 60);
  assert.equal(estimateMinutes(log, () => 1), (2 * 20 + 3 * 8 + 2) / 60);
  console.log('self-check ok');
}

// Bot : dernier état reçu + compteurs par tour (événements répondus, actions faites).
function makeBot(io, url) {
  const socket = io(url, { transports: ['websocket'], forceNew: true });
  const b = { socket, state: null, counts: new Map() };
  socket.on('state_update', (s) => { b.state = s; });
  b.emit = (event, payload) => socket.timeout(5000).emitWithAck(event, payload);
  b.count = (turn, key) => {
    const c = b.counts.get(turn) || { events: 0, actions: 0 };
    c[key] += 1;
    b.counts.set(turn, c);
  };
  return b;
}

// Une intention par pas, comme test/e2e.test.js. On ne compte que les réponses ok.
async function step(b) {
  const s = b.state;
  if (!s || s.phase !== 'playing') return false;
  if (s.currentEvent) {
    const r = await b.emit('answer_event', { eventId: s.currentEvent.id, choiceId: s.currentEvent.options[0].id });
    if (r.ok) b.count(s.turn, 'events');
    return true;
  }
  if (s.duoEvent && !s.duoEvent.answered && s.me.vivant) {
    const r = await b.emit('answer_duo_event', { choiceId: s.duoEvent.options[0].id });
    if (r.ok) b.count(s.turn, 'events');
    return true;
  }
  const action = Object.entries(s.actions).filter(([menu]) => menu !== 'crime').flatMap(([, l]) => l)[0];
  if (s.actionsLeft > 0 && action) {
    const r = await b.emit('do_action', { actionId: action.id });
    if (r.ok) b.count(s.turn, 'actions');
    return true;
  }
  if (!s.ready) {
    await b.emit('ready', { turn: s.turn });
    return true;
  }
  return false;
}

async function playGame(io, url) {
  const a = makeBot(io, url);
  const b = makeBot(io, url);
  try {
    const created = await a.emit('create_game', { name: 'Alice', rel: 'couple' });
    const joined = await b.emit('join_game', { name: 'Bob', code: created.code });
    assert.ok(created.ok && joined.ok, 'création/jonction de partie');
    while (a.state.turn <= 200 && !(a.state.phase === 'finished' && b.state.phase === 'finished')) {
      const moved = (await step(a)) | (await step(b));
      if (!moved) await new Promise((r) => setTimeout(r, 2));
    }
    const none = { events: 0, actions: 0 };
    const turns = [...new Set([...a.counts.keys(), ...b.counts.keys()])].sort((x, y) => x - y);
    return turns.map((t) => ({ A: a.counts.get(t) || none, B: b.counts.get(t) || none }));
  } finally {
    a.socket.close();
    b.socket.close();
  }
}

async function main() {
  const arg = (name, def) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? Number(process.argv[i + 1]) : def;
  };
  const g0 = arg('--games', 20);
  const games = Number.isInteger(g0) && g0 > 0 ? g0 : 20;
  const s0 = arg('--seed', Date.now() % 2 ** 31);
  const seed = Number.isInteger(s0) ? s0 : Date.now() % 2 ** 31;
  const rand = seeded(seed);

  const { io, url, server, lbFile } = await setupServer();

  const minutes = [];
  try {
    for (let g = 1; g <= games; g += 1) {
      const log = await playGame(io, url);
      const sum = (k) => log.reduce((n, t) => n + t.A[k] + t.B[k], 0);
      const m = estimateMinutes(log, rand);
      minutes.push(m);
      const dec = (sum('events') + sum('actions')) / 2;
      console.log(`partie ${g}: ${log.length} tours, ${dec.toFixed(1)} décisions/joueur (${(sum('events') / 2).toFixed(1)} événements + ${(sum('actions') / 2).toFixed(1)} actions), ~${m.toFixed(1)} min`);
    }
  } finally {
    await server.close();
    fs.rmSync(lbFile, { force: true });
  }
  minutes.sort((x, y) => x - y);
  const [p10, p50, p90] = [0.1, 0.5, 0.9].map((p) => percentile(minutes, p));
  console.log(`\n${games} parties (seed ${seed}) : p10 ${p10.toFixed(1)} / p50 ${p50.toFixed(1)} / p90 ${p90.toFixed(1)} min`);
  console.log(`p50 ${p50 >= 15 && p50 <= 25 ? 'DANS' : 'HORS de'} la cible 15-25 min`);
}

module.exports = { estimateMinutes, setupServer, makeBot, seeded, percentile };

if (require.main !== module) { /* importé par scripts/simulate.js : rien à lancer */ } else if (process.argv.includes('--help')) {
  console.log('Usage : npm run playtest -- [--games N=20] [--seed S] [--self-check]\n'
    + '--seed initialise le RNG des temps ; le jeu serveur utilise Math.random : résultats comparables statistiquement, pas identiques.');
} else if (process.argv.includes('--self-check')) selfCheck();
else if (require.main === module) main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
