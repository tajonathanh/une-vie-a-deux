'use strict';
// Simulation de vies avec un modèle de joueur réaliste (pas « toujours la 1re option ») : voir spec §3.
// Usage : npm run simulate -- [--lives N=2000] [--seed S=1]  ->  docs/reports/sim-<date>.json + rapport.
// --seed ne rend reproductibles que les choix du modèle : le jeu serveur utilise Math.random.
const fs = require('fs');
const path = require('path');
const { setupServer, makeBot, seeded, percentile, estimateMinutes } = require('./playtest-timing');

const LAZY = 0.3; // probabilité de prendre la 1re option sans réfléchir
const ACTIONS_PER_TURN = [0.1, 0.2, 0.3, 0.4]; // P(0, 1, 2, 3 actions ce tour)
const CONCURRENCY = 8;
const MODEL = { lazy: LAZY, actionsPerTurn: ACTIONS_PER_TURN };

const pick = (rand, list) => list[Math.floor(rand() * list.length)];
const chooseOption = (rand, options) => (rand() < LAZY ? options[0] : pick(rand, options)); // le serveur n'envoie que les options valides
function chooseCount(rand) {
  let x = rand();
  for (let n = 0; n < ACTIONS_PER_TURN.length; n += 1) { x -= ACTIONS_PER_TURN[n]; if (x < 0) return n; }
  return ACTIONS_PER_TURN.length - 1;
}

// Un pas d'intention, comme step() de playtest-timing, mais avec le modèle de joueur et les instantanés de stats.
async function step(b, rand) {
  const s = b.state;
  if (!s || s.phase !== 'playing') return false;
  if (!b.snaps.has(s.turn)) {
    b.snaps.add(s.turn);
    const { bonheur, sante, intelligence, apparence, celebrite, argent } = s.me;
    b.snapshots.push({ s: s.slot, t: s.turn, a: s.me.age, stats: { bonheur, sante, intelligence, apparence, celebrite, argent } });
  }
  if (s.currentEvent) {
    const r = await b.emit('answer_event', { eventId: s.currentEvent.id, choiceId: chooseOption(rand, s.currentEvent.options).id });
    if (r.ok) b.count(s.turn, 'events');
    return true;
  }
  if (s.duoEvent && !s.duoEvent.answered && s.me.vivant) {
    const r = await b.emit('answer_duo_event', { choiceId: chooseOption(rand, s.duoEvent.options).id });
    if (r.ok) b.count(s.turn, 'events');
    return true;
  }
  if (!b.plan.has(s.turn)) b.plan.set(s.turn, chooseCount(rand));
  const done = b.counts.get(s.turn)?.actions || 0;
  const all = Object.values(s.actions).flat();
  if (s.actionsLeft > 0 && all.length && done < b.plan.get(s.turn)) {
    const r = await b.emit('do_action', { actionId: pick(rand, all).id });
    if (r.ok) b.count(s.turn, 'actions');
    else b.plan.set(s.turn, done); // action refusée : on arrête là pour ce tour
    return true;
  }
  if (!s.ready) {
    await b.emit('ready', { turn: s.turn });
    return true;
  }
  return false;
}

async function playGame(io, url, rand) {
  const mk = () => Object.assign(makeBot(io, url), { plan: new Map(), snaps: new Set(), snapshots: [] });
  const a = mk();
  const b = mk();
  try {
    const created = await a.emit('create_game', { name: 'Alice', rel: 'couple' });
    const joined = await b.emit('join_game', { name: 'Bob', code: created.code });
    if (!created.ok || !joined.ok) throw new Error('création/jonction de partie');
    while (a.state.turn <= 200 && !(a.state.phase === 'finished' && b.state.phase === 'finished')) {
      const moved = (await step(a, rand)) | (await step(b, rand));
      if (!moved) await new Promise((r) => setTimeout(r, 2));
    }
    const none = { events: 0, actions: 0 };
    const turns = [...new Set([...a.counts.keys(), ...b.counts.keys()])].sort((x, y) => x - y);
    return { code: a.state.code, log: turns.map((t) => ({ A: a.counts.get(t) || none, B: b.counts.get(t) || none })), snapshots: [...a.snapshots, ...b.snapshots] };
  } finally {
    a.socket.close();
    b.socket.close();
  }
}

// lives = nombre de joueurs (2 par partie). Retourne { meta, traces, minutes }.
async function simulate({ lives = 2000, seed = 1 } = {}) {
  const rand = seeded(seed);
  const { io, server, lbFile, url, store } = await setupServer();
  // Le ring mémoire de traces s'arrête à 500 : on collecte chaque trace dès son flush pour ne perdre aucune partie.
  const own = require('../server/services/traces').createTraces();
  const collected = new Map(); // code de partie -> trace (le code n'est pas écrit dans la trace)
  const flush = own.flush;
  own.flush = (game, end) => {
    const was = game.trace?.flushed;
    flush(game, end);
    if (game.trace && !was && game.trace.flushed) collected.set(game.code, own.recent().at(-1));
  };
  store._setTraces(own);
  const out = [];
  const minutes = [];
  try {
    let next = 0;
    const games = Math.ceil(lives / 2);
    const worker = async () => {
      while (next < games) {
        const g = next++;
        const { code, log, snapshots } = await playGame(io, url, rand);
        if (!collected.has(code)) throw new Error(`trace manquante pour la partie ${g + 1}`);
        out.push({ ...collected.get(code), snapshots });
        collected.delete(code);
        minutes.push(estimateMinutes(log, rand));
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, games) }, worker)); // parties en parallèle : le temps est surtout de l'attente réseau
  } finally {
    await server.close();
    fs.rmSync(lbFile, { force: true });
  }
  return { meta: { lives, seed, model: MODEL }, traces: out, minutes };
}

async function main() {
  const argv = process.argv.slice(2);
  const arg = (n, def) => { const i = argv.indexOf(n); const v = i >= 0 ? Number(argv[i + 1]) : def; return Number.isInteger(v) && v > 0 ? v : def; };
  const lives = arg('--lives', 2000);
  const seed = arg('--seed', 1);
  const t0 = Date.now();
  const { meta, traces, minutes } = await simulate({ lives, seed });
  const dir = path.join(__dirname, '..', 'docs', 'reports');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `sim-${new Date().toISOString().slice(0, 10)}.json`);
  fs.writeFileSync(file, JSON.stringify({ meta, traces }));
  const { analyze, formatReport } = require('./analyze-traces');
  console.log(formatReport(analyze(traces, require('../server/services/contentLoader').loadContent())));
  minutes.sort((x, y) => x - y);
  const [p10, p50, p90] = [0.1, 0.5, 0.9].map((p) => percentile(minutes, p));
  console.log(`\n${lives} vies (seed ${seed}) en ${((Date.now() - t0) / 1000).toFixed(0)} s : durée estimée p10 ${p10.toFixed(1)} / p50 ${p50.toFixed(1)} / p90 ${p90.toFixed(1)} min\nécrit : ${file}`);
}

module.exports = { simulate };

if (require.main === module) main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
