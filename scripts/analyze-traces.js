'use strict';
// Analyse des traces de parties (simulation, fichier ou Upstash) : voir spec §2.
// Usage : npm run analyze -- (--sim f.json | --file f.jsonl | --live [--days N]) [--json | --list]
const fs = require('fs');
const { loadContent } = require('../server/services/contentLoader');
const { fitsBand, BANDS } = require('./event-coverage');

const DEFAULTS = { fakeMin: 30, fakeShare: 0.85, overuse: 1.5 };
const bandOf = (age) => (BANDS.find((b) => age >= b.lo && age <= b.hi) || BANDS[BANDS.length - 1]).label;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
const round1 = (x) => Math.round(x * 10) / 10;
const DEATH_BANDS = [['0-17', 0, 17], ['18-29', 18, 29], ['30-59', 30, 59], ['60-79', 60, 79], ['80+', 80, Infinity]];

// Mesures de preuve (problèmes 1, 3) : seulement avec des instantanés (simulation). Sinon null.
function proofMetrics(traces, content) {
  let turns = 0; let soloTurns = 0; let ms = 0; let soloMs = 0; let shared = 0;
  const deaths = []; const est = [];
  const solo = new Set(content.events.filter((e) => (e.target || 'solo') === 'solo').map((e) => e.id));
  for (const t of traces) {
    const byTurn = new Map(); // tour -> { A: vivant, B: vivant, a: âge }
    for (const sn of t.snapshots) {
      const x = byTurn.get(sn.t) || { a: sn.a };
      x[sn.s] = sn.alive;
      byTurn.set(sn.t, x);
    }
    const soloAt = new Set();
    let first = null;
    for (const [turn, x] of [...byTurn].sort((p, q) => p[0] - q[0])) {
      if (x.A === undefined || x.B === undefined) continue;
      turns += 1;
      if (x.A !== x.B) { soloTurns += 1; soloAt.add(turn); }
      // Âge du dernier instantané vivant du mort (le premier instantané mort peut être 2 à 6 ans plus tard).
      if (first === null && (!x.A || !x.B)) {
        const dead = t.snapshots.find((sn) => sn.t === turn && !sn.alive);
        const lastAlive = t.snapshots.filter((sn) => sn.s === dead.s && sn.alive && sn.t < turn).pop();
        first = lastAlive ? lastAlive.a : dead.a;
      }
    }
    if (first !== null) deaths.push(first);
    for (const d of t.decisions || []) { ms += d.ms || 0; if (soloAt.has(d.t)) soloMs += d.ms || 0; }
    // sharedSolo : ids d'événements solo (target solo, k 'event') décidés par A ET par B dans la même partie, comptés une fois par partie.
    const by = { A: new Set(), B: new Set() };
    for (const d of t.decisions || []) if (d.k === 'event' && solo.has(d.id) && by[d.s]) by[d.s].add(d.id);
    shared += [...by.A].filter((id) => by.B.has(id)).length;
    if (typeof t.estMinutes === 'number') est.push(t.estMinutes);
  }
  const bands = Object.fromEntries(DEATH_BANDS.map(([l, lo, hi]) => [l, deaths.length ? deaths.filter((a) => a >= lo && a <= hi).length / deaths.length : 0]));
  est.sort((a, b) => a - b);
  const share = (f) => est.filter(f).length / est.length;
  return {
    soloShare: { turns: turns ? soloTurns / turns : 0, time: ms ? soloMs / ms : 0 },
    firstDeathAge: { n: deaths.length, bands, before60: deaths.length ? deaths.filter((a) => a < 60).length / deaths.length : 0 },
    durationBands: est.length ? { lt15: share((m) => m < 15), mid: share((m) => m >= 15 && m <= 25), gt25: share((m) => m > 25), p10: percentile(est, 0.1), p50: percentile(est, 0.5), p90: percentile(est, 0.9) } : null,
    sharedSolo: traces.length ? shared / traces.length : 0,
  };
}

function analyze(traces, content, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const games = traces.length;
  const finished = traces.filter((t) => t.end === 'finished').length;
  const items = [...content.events, ...content.actions];
  const known = new Set(items.map((i) => i.id));

  const events = {}; const actions = {}; const unknown = new Set();
  const gamesWith = {}; const msByBand = {}; const msByKind = {}; const traced = new Set();
  const statSum = {}; let hasSnap = false;
  for (const t of traces) {
    const seenHere = new Set();
    for (const d of t.decisions || []) {
      const band = bandOf(d.a);
      traced.add(band);
      msByBand[band] = (msByBand[band] || 0) + (d.ms || 0);
      (msByKind[d.k] = msByKind[d.k] || []).push(d.ms || 0);
      if (d.k === 'ready') continue;
      if (!known.has(d.id)) { unknown.add(d.id); continue; }
      seenHere.add(d.id);
      if (d.k === 'action') { (actions[d.id] = actions[d.id] || { taken: 0 }).taken += 1; continue; }
      const e = events[d.id] = events[d.id] || { seen: 0, gamesPct: 0, choices: {}, _n: 0 };
      e.seen += 1;
      if (d.c !== null && d.c !== undefined) { e.choices[d.c] = (e.choices[d.c] || 0) + 1; e._n += 1; }
    }
    for (const id of seenHere) gamesWith[id] = (gamesWith[id] || 0) + 1;
    for (const sn of t.snapshots || []) {
      hasSnap = true;
      const acc = statSum[bandOf(sn.a)] = statSum[bandOf(sn.a)] || {};
      for (const [k, v] of Object.entries(sn.stats || {})) {
        const c = acc[k] = acc[k] || { sum: 0, n: 0 };
        c.sum += v; c.n += 1;
      }
    }
  }

  const fakeChoices = [];
  for (const [id, e] of Object.entries(events)) {
    e.gamesPct = round1((100 * gamesWith[id]) / games);
    const counts = e.choices; const n = e._n; delete e._n;
    e.choices = {};
    for (const [c, k] of Object.entries(counts)) e.choices[c] = round1((100 * k) / n);
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    // Un seul choix possible (ex. « advienne ») n'est pas un faux choix.
    const nOpts = (content.events.find((x) => x.id === id).options || []).length;
    if (nOpts >= 2 && top && n >= o.fakeMin && top[1] / n > o.fakeShare) fakeChoices.push({ id, choice: top[0], pct: round1((100 * top[1]) / n), n });
  }

  // « Jamais vu » : seulement si une tranche d'âge réellement tracée croise les conditions d'âge.
  const bands = BANDS.filter((b) => traced.has(b.label));
  const neverSeen = items.filter((i) => !gamesWith[i.id] && bands.some((b) => fitsBand(i.conditions, b))).map((i) => i.id);
  const seenOf = (id) => (events[id] ? events[id].seen : actions[id] ? actions[id].taken : 0);
  const ids = Object.keys(gamesWith);
  const overused = ids.filter((id) => seenOf(id) / games > o.overuse);
  const topSeen = [...ids].sort((a, b) => seenOf(b) - seenOf(a)).slice(0, 10);

  const total = Object.values(msByBand).reduce((s, x) => s + x, 0);
  const timeByBand = {};
  for (const b of BANDS) timeByBand[b.label] = { ms: msByBand[b.label] || 0, share: total ? (msByBand[b.label] || 0) / total : 0 };
  const medianMsByKind = Object.fromEntries(Object.entries(msByKind).map(([k, v]) => [k, median(v)]));

  let statsByBand = null;
  if (hasSnap) {
    statsByBand = {};
    for (const [b, acc] of Object.entries(statSum)) {
      statsByBand[b] = Object.fromEntries(Object.entries(acc).map(([k, c]) => [k, round1(c.sum / c.n)]));
    }
  }

  const dropOff = {}; const dropOffByAge = {};
  for (const t of traces) {
    if (t.end !== 'abandoned') continue;
    if (t.turn !== undefined) dropOff[t.turn] = (dropOff[t.turn] || 0) + 1;
    if (t.age !== undefined) dropOffByAge[bandOf(t.age)] = (dropOffByAge[bandOf(t.age)] || 0) + 1;
  }
  const proof = hasSnap ? proofMetrics(traces.map((t) => ({ ...t, snapshots: t.snapshots || [] })), content) : { soloShare: null, firstDeathAge: null, durationBands: null, sharedSolo: null };

  return {
    games, finished, abandoned: games - finished, completionRate: games ? finished / games : 0,
    events, actions, neverSeen, overused, topSeen, fakeChoices, timeByBand, medianMsByKind, statsByBand, dropOff, dropOffByAge, ...proof,
    unknown: [...unknown],
  };
}

function formatReport(r) {
  const L = [];
  L.push(`Parties : ${r.games} (${r.finished} terminées, ${r.abandoned} abandonnées, complétion ${(100 * r.completionRate).toFixed(1)} %)`);
  L.push('', 'Temps de décision par tranche :');
  for (const [b, v] of Object.entries(r.timeByBand)) L.push(`  ${b} : ${(v.ms / 1000).toFixed(0)} s (${(100 * v.share).toFixed(1)} %)`);
  L.push('', 'Médiane (ms) par type : ' + (Object.entries(r.medianMsByKind).map(([k, v]) => `${k} ${v}`).join(', ') || '(aucun)'));
  L.push('', 'Faux choix (≥ 30 obs, un choix > 85 %) :');
  L.push(...(r.fakeChoices.length ? r.fakeChoices.map((f) => `  ${f.id} : choix ${f.choice} à ${f.pct} % (${f.n} obs)`) : ['  (aucun)']));
  L.push('', `Surutilisés (> 1,5 vue par partie) : ${r.overused.join(', ') || '(aucun)'}`);
  L.push(`Les plus vus : ${r.topSeen.join(', ') || '(aucun)'}`);
  L.push(`Jamais vus (${r.neverSeen.length}) : ${r.neverSeen.join(', ') || '(aucun)'}`);
  L.push('', 'Abandons par tour : ' + (Object.entries(r.dropOff).map(([t, n]) => `${t}:${n}`).join(', ') || '(aucun)'));
  L.push('Abandons par âge : ' + (Object.entries(r.dropOffByAge).map(([b, n]) => `${b}:${n}`).join(', ') || '(aucun)'));
  if (r.soloShare) {
    const pc = (x) => `${(100 * x).toFixed(1)} %`;
    L.push('', `Un seul joueur en vie : ${pc(r.soloShare.turns)} des tours, ${pc(r.soloShare.time)} du temps`);
    L.push(`Âge à la première mort (${r.firstDeathAge.n} parties) : ${Object.entries(r.firstDeathAge.bands).map(([b, x]) => `${b} ${pc(x)}`).join(', ')} ; avant 60 ans ${pc(r.firstDeathAge.before60)}`);
    if (r.durationBands) L.push(`Durée estimée : < 15 min ${pc(r.durationBands.lt15)}, 15-25 ${pc(r.durationBands.mid)}, > 25 ${pc(r.durationBands.gt25)} (p10 ${r.durationBands.p10.toFixed(1)} / p50 ${r.durationBands.p50.toFixed(1)} / p90 ${r.durationBands.p90.toFixed(1)} min)`);
    L.push(`Solos vus par les deux joueurs : ${r.sharedSolo.toFixed(1)} par partie`);
  }
  if (r.statsByBand) {
    L.push('', 'Stats moyennes par tranche :');
    for (const [b, s] of Object.entries(r.statsByBand)) L.push(`  ${b} : ${Object.entries(s).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  }
  if (r.unknown.length) L.push('', `Ids absents du contenu actuel (ignorés) : ${r.unknown.join(', ')}`);
  return L.join('\n');
}

// Une ligne par partie « début(local) rel fin tours minutes décisions », triée par heure de début : sert à rapprocher une séance de sa trace.
function listGames(traces) {
  const p = (n) => String(n).padStart(2, '0');
  const iso = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
  return [...traces].sort((a, b) => a.startedAt - b.startedAt)
    .map((t) => `${iso(t.startedAt)} ${t.rel} ${t.end} ${t.turns ?? t.turn ?? '-'} ${t.minutes ?? '-'} ${(t.decisions || []).length}`);
}

// Lecture seule : LRANGE uniquement, jamais d'écriture.
async function liveTraces(days) {
  const { remoteFromEnv, createUpstashCall } = require('../server/services/upstash');
  const remote = remoteFromEnv();
  if (!remote) {
    console.error('--live : UPSTASH_REDIS_REST_URL et UPSTASH_REDIS_REST_TOKEN doivent être définis.');
    process.exit(1);
  }
  const call = createUpstashCall(remote);
  const out = [];
  for (let i = 0; i < days; i++) {
    const day = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    const rows = (await call(['LRANGE', `uvad:traces:${day}`, 0, -1])) || [];
    for (const row of rows) { try { out.push(JSON.parse(row)); } catch { /* ligne illisible : ignorée */ } }
  }
  return out;
}

async function main() {
  const argv = process.argv.slice(2);
  const arg = (n) => argv[argv.indexOf(n) + 1];
  let traces;
  if (argv.includes('--sim')) {
    const d = JSON.parse(fs.readFileSync(arg('--sim'), 'utf8'));
    traces = Array.isArray(d) ? d : d.traces;
  } else if (argv.includes('--file')) {
    traces = fs.readFileSync(arg('--file'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } else if (argv.includes('--live')) {
    traces = await liveTraces(argv.includes('--days') ? Number(arg('--days')) : 7);
  } else {
    console.error('Usage : npm run analyze -- (--sim f.json | --file f.jsonl | --live [--days N]) [--json | --list]');
    process.exit(1);
  }
  if (argv.includes('--list')) { console.log(listGames(traces).join('\n')); return; }
  const r = analyze(traces, loadContent());
  console.log(argv.includes('--json') ? JSON.stringify(r, null, 2) : formatReport(r));
}

module.exports = { analyze, formatReport, listGames };

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
