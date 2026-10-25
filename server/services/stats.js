'use strict';
const { remoteFromEnv, createUpstashCall } = require('./upstash');

// Compteurs anonymes : parties lancées / finies, tours, minutes. Jamais de nom, d'IP, de code ni de jeton.
const TOTAL = 'uvad:stats:total';
const dayKey = (date) => `uvad:stats:${date}`;
const empty = () => ({ started: 0, finished: 0, turns: 0, minutes: 0 });
const ratio = (a, b) => (b ? a / b : null);
const derive = (c) => ({ ...c, completionRate: ratio(c.finished, c.started), avgTurns: ratio(c.turns, c.finished), avgMinutes: ratio(c.minutes, c.finished) });
const fromFlat = (flat) => { // HGETALL Upstash : [champ, valeur, champ, valeur…]
  const c = empty();
  for (let i = 0; i + 1 < (flat || []).length; i += 2) if (flat[i] in c) c[flat[i]] = Number(flat[i + 1]) || 0;
  return c;
};

function createStats(remote, { now = Date.now, timeoutMs } = {}) {
  const call = remote && createUpstashCall(remote, { timeoutMs });
  const total = empty();
  const days = new Map(); // date UTC -> compteurs (secours quand il n'y a pas d'Upstash)
  let queue = Promise.resolve();

  async function init() {
    if (!call) return;
    try {
      Object.assign(total, fromFlat(await call(['HGETALL', TOTAL])));
    } catch (err) {
      console.error('[stats] lecture Upstash impossible, on repart de 0 :', err.message);
    }
  }

  // Un événement = +n sur le champ, pour le jour courant (UTC) et pour le total.
  function bump(field, n) {
    const date = new Date(now()).toISOString().slice(0, 10);
    if (!days.has(date)) days.set(date, empty());
    days.get(date)[field] += n;
    total[field] += n;
    if (!call) return;
    const cmd = field === 'minutes' ? 'HINCRBYFLOAT' : 'HINCRBY';
    for (const key of [dayKey(date), TOTAL]) {
      queue = queue.then(() => call([cmd, key, field, String(n)]))
        .catch((err) => console.error('[stats] écriture Upstash impossible :', err.message));
    }
  }

  function recordStart() { bump('started', 1); }
  function recordFinish({ turns, minutes }) {
    bump('finished', 1);
    bump('turns', turns);
    bump('minutes', minutes);
  }
  const publicLives = () => (total.finished * 2 < 10 ? null : total.finished * 2);

  async function report(nbDays = 30) {
    // Au plus 1 s d'attente des écritures en file : un Upstash muet ne doit pas bloquer la page.
    await Promise.race([queue, new Promise((r) => setTimeout(r, 1000).unref())]);
    const dates = Array.from({ length: nbDays }, (_, i) => new Date(now() - (nbDays - 1 - i) * 86400000).toISOString().slice(0, 10));
    const rows = await Promise.all(dates.map(async (date) => {
      let c = days.get(date) || empty();
      if (call) {
        try { c = fromFlat(await call(['HGETALL', dayKey(date)])); } catch (err) { console.error('[stats] lecture Upstash impossible :', err.message); }
      }
      return { date, ...derive(c) };
    }));
    return { days: rows, total: derive(total) };
  }

  return { init, recordStart, recordFinish, publicLives, report, flush: () => queue };
}

module.exports = { createStats, default: createStats(remoteFromEnv()) };
