'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { io } = require('socket.io-client');

const store = require('../server/gameStore');
const { createLeaderboard } = require('../server/services/leaderboard');
const { start, limits } = require('../server/index');

const lbFile = path.join(os.tmpdir(), `vie-a-deux-e2e-${process.pid}.json`);
let server;
let url;

before(async () => {
  store._setLeaderboard(createLeaderboard(lbFile)); // jamais server/runtime/leaderboard.json
  store._setStats(require('../server/services/stats').createStats()); // compteurs en mémoire : jamais d'Upstash réel
  store._setTraces(require('../server/services/traces').createTraces()); // traces en mémoire : jamais d'Upstash réel
  limits.eventsPerSecond = Infinity; // les bots jouent bien plus vite qu'un humain
  limits.gamesPerIp = Infinity; // tous les bots viennent de 127.0.0.1
  server = await start(0);
  url = `http://localhost:${server.port}`;
});

after(async () => {
  await server.close();
  fs.rmSync(lbFile, { force: true });
});

// Bot : garde le dernier état reçu et la suite des tours vus.
function bot(extraHeaders) {
  const socket = io(url, { transports: ['websocket'], forceNew: true, extraHeaders });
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
  return { a, b, code: created.code, tokens: { A: created.token, B: joined.token } };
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
    const earned = a.state.ending.badges[a.state.slot];
    assert.ok(earned.length > 0);
    for (const bd of earned) { assert.equal(typeof bd.name, 'string'); assert.ok(!('conditions' in bd)); }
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

// Prochain state_update reçu par ce bot (ou échec après 2 s).
const nextState = (b) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('aucun state_update reçu')), 2000);
  b.socket.once('state_update', (s) => { clearTimeout(t); resolve(s); });
});

test('a resolved duo event reaches both clients as duoReveal, survives a rejoin', { timeout: 30000 }, async () => {
  const { a, b, code, tokens } = await pair();
  try {
    let seen = false;
    for (let i = 0; i < 3000 && !seen && a.state.phase === 'playing'; i += 1) {
      const moved = (await step(a)) | (await step(b));
      if (!moved) await tick();
      seen = !!(a.state.duoReveal && b.state.duoReveal);
    }
    assert.ok(seen, 'aucune révélation reçue');
    const r = a.state.duoReveal;
    assert.ok(r.title && r.mine && r.other && r.line && typeof r.agree === 'boolean' && typeof r.complicite === 'number');
    assert.equal(b.state.duoReveal.mine, r.other); // chacun voit son propre point de vue
    a.socket.close();
    const a2 = bot();
    assert.equal((await a2.emit('rejoin', { code, slot: 'A', token: tokens.A })).ok, true);
    assert.deepEqual(a2.state.duoReveal, r);
    a2.socket.close();
  } finally {
    a.socket.close();
    b.socket.close();
  }
});

test('rejoin restores the current event', async () => {
  const { a, b, code, tokens } = await pair();
  try {
    // On joue (A normalement, B sans toucher à ses événements) jusqu'à ce que B en ait un en attente.
    const pending = (s) => s.currentEvent || (s.duoEvent && !s.duoEvent.answered);
    for (let i = 0; i < 2000 && !pending(b.state) && b.state.phase === 'playing'; i += 1) {
      const moved = (await step(a)) | (await step(b));
      if (!moved) await tick();
    }
    const prev = b.state;
    assert.ok(pending(prev), 'B doit avoir un événement en attente');
    b.socket.close();
    const b2 = bot();
    const res = await b2.emit('rejoin', { code, slot: 'B', token: tokens.B });
    assert.equal(res.ok, true);
    assert.equal(b2.state.turn, prev.turn);
    assert.equal(b2.state.currentEvent?.id, prev.currentEvent?.id);
    assert.equal(b2.state.duoEvent?.id, prev.duoEvent?.id);
    assert.equal(b2.state.duoEvent?.answered, prev.duoEvent?.answered);
    assert.equal(b2.state.actionsLeft, prev.actionsLeft);
    assert.equal(b2.state.me.nom, 'Bob');
    assert.equal(b2.state.slot, 'B');
    assert.equal(b2.state.autre.connected, true);
    b2.socket.close();
    const intrus = bot();
    // Le prénom est visible de tous : il ne suffit plus à prendre la place de quelqu'un.
    const byName = await intrus.emit('rejoin', { code, slot: 'B', name: 'Bob' });
    const badToken = await intrus.emit('rejoin', { code, slot: 'B', token: tokens.A });
    intrus.socket.close();
    assert.equal(byName.ok, false);
    assert.equal(badToken.ok, false);
  } finally {
    a.socket.close();
  }
});

test('tokens are never sent in state updates', async () => {
  const { a, b, tokens } = await pair();
  try {
    for (const bt of [a, b]) {
      const json = JSON.stringify(bt.state);
      assert.ok(!json.includes(tokens.A) && !json.includes(tokens.B));
    }
  } finally {
    a.socket.close();
    b.socket.close();
  }
});

test('a socket flooding events gets trop_rapide', async () => {
  const raw = bot();
  limits.eventsPerSecond = 20;
  try {
    const replies = await Promise.all(Array.from({ length: 25 }, () => raw.emit('do_action', {})));
    assert.equal(replies.filter((r) => r.error === 'Doucement, trop de clics.').length, 5);
  } finally {
    limits.eventsPerSecond = Infinity;
    raw.socket.close();
  }
});

test('one IP cannot create more than 10 games in 10 minutes, across sockets', async () => {
  // L'IP vient de cf-connecting-ip (posé par Cloudflare devant Render).
  const ip = (addr) => ({ 'cf-connecting-ip': addr });
  const sockets = [bot(ip('203.0.113.7')), bot(ip('203.0.113.7')), bot(ip('203.0.113.7')), bot(ip('203.0.113.8'))];
  const [s1, s2, s3, other] = sockets;
  limits.gamesPerIp = 10;
  try {
    for (let i = 0; i < 5; i += 1) assert.equal((await s1.emit('create_game', { name: 'X' })).ok, true);
    for (let i = 0; i < 5; i += 1) assert.equal((await s2.emit('create_game', { name: 'X' })).ok, true);
    assert.equal((await s3.emit('create_game', { name: 'X' })).error, 'Trop de parties créées, réessaie plus tard.');
    assert.equal((await other.emit('create_game', { name: 'X' })).ok, true);
  } finally {
    limits.gamesPerIp = Infinity;
    for (const s of sockets) s.socket.close();
  }
});

test('late disconnect of the old socket does not kick the rejoined one', async () => {
  const { a, b, code, tokens } = await pair();
  const b2 = bot();
  try {
    assert.equal((await b2.emit('rejoin', { code, slot: 'B', token: tokens.B })).ok, true);
    b.socket.close(); // l'ancien socket se déconnecte APRÈS la reprise
    await new Promise((r) => setTimeout(r, 100));
    const update = nextState(b2);
    await a.emit('ready', { turn: -1 }); // tour périmé : no-op, mais diffuse l'état
    assert.equal((await update).me.connected, true);
    assert.equal(a.state.autre.connected, true);
  } finally {
    a.socket.close();
    b2.socket.close();
  }
});

test('malformed packets do not crash the server', async () => {
  const raw = bot();
  try {
    raw.socket.emit('create_game', null);
    raw.socket.emit('create_game', { name: 'X' }, 'pas une fonction');
    raw.socket.emit('join_game', null);
    raw.socket.emit('rejoin', null);
    raw.socket.emit('answer_event', null);
    raw.socket.emit('ready', 42, 'pas une fonction');
    assert.equal((await raw.emit('join_game', null)).ok, false);
    assert.equal((await raw.emit('rejoin', null)).ok, false);
    assert.equal((await raw.emit('do_action', null)).ok, false);
    const { a, b } = await pair(); // le serveur répond toujours
    assert.equal(a.state.phase, 'playing');
    a.socket.close();
    b.socket.close();
  } finally {
    raw.socket.close();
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

test('healthz answers ok', async () => {
  const res = await fetch(`${url}/healthz`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'ok');
});

test('images are cached 1 h; HTML, JS and CSS are always revalidated', async () => {
  for (const p of ['/og-image.png', '/favicon.svg']) {
    const img = await fetch(`${url}${p}`);
    assert.equal(img.headers.get('cache-control'), 'public, max-age=3600', p);
  }
  // Noms de fichiers sans empreinte : un JS en cache avec un HTML neuf casserait la page après un déploiement.
  for (const p of ['/', '/index.html', '/app.js', '/style.css']) {
    const res = await fetch(`${url}${p}`);
    assert.equal(res.headers.get('cache-control'), 'no-cache', p);
  }
  const robots = await fetch(`${url}/robots.txt`);
  assert.equal(robots.status, 200);
});

test('GET /api/stats/public answers { lives }', async () => {
  const res = await fetch(`${url}/api/stats/public`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.lives === null || Number.isInteger(body.lives));
});

test('/stats is hidden without STATS_KEY or with a wrong key, served with the right one', async () => {
  const saved = process.env.STATS_KEY;
  try {
    delete process.env.STATS_KEY;
    const unknown = await fetch(`${url}/route-inconnue`); // le vrai 404 d'Express, à imiter
    const unknownBody = (await unknown.text()).replace('/route-inconnue', '/stats');
    assert.equal(unknown.status, 404);
    const hidden = async (u) => { const r = await fetch(u); assert.equal(r.status, 404); assert.equal(await r.text(), unknownBody); };
    await hidden(`${url}/stats?key=x`);
    process.env.STATS_KEY = 'secret-key';
    await hidden(`${url}/stats`);
    await hidden(`${url}/stats?key=wrong`);
    await hidden(`${url}/stats?key=secret-key-longer`);
    const ok = await fetch(`${url}/stats?key=secret-key`);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('cache-control'), 'no-store');
    assert.match(await ok.text(), /<table[\s\S]*noindex|noindex[\s\S]*<table/);
  } finally {
    if (saved === undefined) delete process.env.STATS_KEY; else process.env.STATS_KEY = saved;
  }
});

test('/stats observation section: empty, then filled after one finished game', { timeout: 60000 }, async () => {
  const saved = process.env.STATS_KEY;
  process.env.STATS_KEY = 'secret-key';
  store._setTraces(require('../server/services/traces').createTraces()); // vide
  try {
    const empty = await (await fetch(`${url}/stats?key=secret-key`)).text();
    assert.match(empty, /Observation \(30 jours\)/);
    assert.match(empty, /pas encore de données/);
    assert.doesNotMatch(empty, /NaN|undefined/);

    const { a, b } = await pair();
    try {
      while (a.state.turn <= 200 && !(a.state.phase === 'finished' && b.state.phase === 'finished')) {
        const moved = (await step(a)) | (await step(b));
        if (!moved) await tick();
      }
    } finally { a.socket.close(); b.socket.close(); }
    await store.flushTraces();
    const html = await (await fetch(`${url}/stats?key=secret-key`)).text();
    const section = html.slice(html.indexOf('Observation (30 jours)'));
    assert.doesNotMatch(section, /pas encore de données|NaN|undefined/);
    assert.match(section, /Complétion<\/th><td>\d+(,\d)? %/);
    assert.match(section, /Parties<\/th><td>1</);
    for (const band of ['0-5', '6-17', '18-29', '30-59', '60-79', '80+']) assert.ok(section.includes(band), band);
    assert.match(section, /Faux choix/);
    assert.match(section, /Jamais vus<\/th><td>\d+</);
  } finally {
    if (saved === undefined) delete process.env.STATS_KEY; else process.env.STATS_KEY = saved;
  }
});

test('leave_game tells the other player and closes the seat', async () => {
  const { a, b, code, tokens } = await pair();
  const a2 = bot();
  try {
    assert.equal(b.state.autre.parti, false);
    const told = nextState(b);
    assert.equal((await a.emit('leave_game')).ok, true);
    assert.equal((await told).autre.parti, true);
    assert.equal((await a.emit('ready', { turn: 1 })).ok, false); // plus aucune intention
    assert.equal((await a2.emit('rejoin', { code, slot: 'A', token: tokens.A })).ok, false);
    const again = await a.emit('create_game', { name: 'Alice', rel: 'friends' }); // même socket, nouvelle partie
    assert.equal(again.ok, true);
    assert.equal((await b.emit('leave_game')).ok, true);
    assert.equal(store.getGame(code), undefined);
  } finally {
    for (const x of [a, a2, b]) x.socket.close();
  }
});

test('a second tab of a player who left cannot act any more', async () => {
  const { a, b, code, tokens } = await pair();
  const a2 = bot();
  try {
    assert.equal((await a2.emit('rejoin', { code, slot: 'A', token: tokens.A })).ok, true);
    assert.equal((await a.emit('leave_game')).ok, true);
    assert.equal((await a2.emit('ready', { turn: 1 })).ok, false);
  } finally {
    for (const x of [a, a2, b]) x.socket.close();
  }
});
