'use strict';
const { remoteFromEnv, createUpstashCall } = require('./upstash');

// Traces anonymes de décisions : un JSON par partie, poussé une seule fois à la fin ou à l'abandon.
// Jamais de nom, d'IP, de code de partie ni de jeton : seulement des ids de contenu, des tours, des âges, des durées.
const MAX_MS = 300000; // une pause (reconnexion, café) ne doit pas fausser les temps
const MAX_DECISIONS = 5000;
const RING = 500;
const TTL = 2592000; // 30 jours
const dayKey = (ms) => `uvad:traces:${new Date(ms).toISOString().slice(0, 10)}`;

function createTraces(remote, { now = Date.now, timeoutMs } = {}) {
  const call = remote && createUpstashCall(remote, { timeoutMs });
  const ring = [];
  const expiring = new Set(); // clés dont l'EXPIRE est déjà parti (une fois par clé et par process)
  let queue = Promise.resolve();

  const send = (cmd) => {
    queue = queue.then(() => call(cmd)).catch((err) => console.error('[traces] écriture Upstash impossible :', err.message));
  };

  function begin(game) {
    game.trace = { rel: game.rel, startedAt: now(), last: { A: null, B: null }, decisions: [], dropped: 0, flushed: false };
  }

  function record(game, slot, rec) {
    const tr = game.trace;
    if (!tr || tr.flushed) return;
    if (tr.decisions.length >= MAX_DECISIONS) { tr.dropped += 1; return; }
    const t = now();
    const ms = Math.min(MAX_MS, Math.max(0, t - (tr.last[slot] ?? tr.startedAt)));
    tr.last[slot] = t;
    tr.decisions.push({ k: rec.k, id: rec.id ?? null, c: rec.c ?? null, s: slot, t: game.turn, a: game.players[slot].age, ms });
  }

  // end : 'finished' | 'abandoned'. Idempotent : une partie ne part qu'une fois.
  function flush(game, end) {
    const tr = game.trace;
    if (!tr || tr.flushed) return;
    tr.flushed = true;
    const out = { rel: tr.rel, startedAt: tr.startedAt, end };
    if (end === 'finished') Object.assign(out, { turns: game.turn, minutes: Math.round((now() - tr.startedAt) / 6000) / 10 });
    else Object.assign(out, { turn: game.turn, age: Math.max(game.players.A.age, game.players.B?.age ?? 0), phase: game.phase });
    Object.assign(out, { dropped: tr.dropped, decisions: tr.decisions });
    if (!call) { // le ring ne sert qu'en mode mémoire : avec Upstash, garder 500 traces en RAM est inutile
      ring.push(out);
      if (ring.length > RING) ring.shift();
      return;
    }
    const key = dayKey(now());
    send(['RPUSH', key, JSON.stringify(out)]);
    if (!expiring.has(key)) { expiring.add(key); send(['EXPIRE', key, String(TTL)]); }
  }

  const recent = () => ring.slice();

  async function readDays(days = 30) {
    if (!call) return recent();
    await Promise.race([queue, new Promise((r) => setTimeout(r, 1000).unref())]); // un Upstash muet ne bloque pas la page
    const keys = Array.from({ length: days }, (_, i) => dayKey(now() - i * 86400000));
    const rows = await Promise.all(keys.map(async (key) => {
      try { return (await call(['LRANGE', key, '0', '-1'])) || []; } catch (err) {
        console.error('[traces] lecture Upstash impossible :', err.message);
        return [];
      }
    }));
    return rows.flat().flatMap((s) => { try { return [JSON.parse(s)]; } catch { return []; } });
  }

  return { begin, record, flush, recent, readDays, flushAll: () => queue };
}

module.exports = { createTraces, default: createTraces(remoteFromEnv()) };
