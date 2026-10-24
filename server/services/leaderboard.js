'use strict';
const fs = require('fs');
const path = require('path');

const MAX_ENTRIES = 200;

const KEY = 'uvad:leaderboard';

// Miroir Upstash actif seulement si les deux variables sont renseignées.
function remoteFromEnv(env = process.env, fetchFn = globalThis.fetch) {
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token, fetch: fetchFn } : undefined;
}

function createLeaderboard(filePath, remote) {
  // Avec Upstash, le disque (éphémère chez l'hébergeur) n'est jamais lu : init() remplit la liste.
  let entries = remote ? [] : null; // sinon lecture paresseuse : rien sur le disque au require
  let remoteWritable = !!remote;
  let queue = Promise.resolve();

  async function call(cmd) {
    const res = await remote.fetch(remote.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${remote.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmd),
      signal: AbortSignal.timeout(5000), // un Upstash muet ne doit pas bloquer la file ni le démarrage
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    if (body.error) throw new Error(body.error); // Upstash peut répondre 200 avec { error }
    return body.result;
  }

  async function init() {
    if (!remote) return;
    try {
      const raw = await call(['GET', KEY]);
      const data = raw === null ? [] : JSON.parse(raw);
      if (!Array.isArray(data)) throw new Error('valeur distante invalide');
      entries = data;
    } catch (err) {
      // Ne jamais écraser un classement qu'on n'a pas pu lire.
      remoteWritable = false;
      console.error('[leaderboard] lecture Upstash impossible, écritures désactivées :', err.message);
    }
  }

  function load() {
    if (entries) return entries;
    try {
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      entries = Array.isArray(data) ? data : [];
    } catch {
      entries = []; // fichier absent ou corrompu : on repart de zéro
    }
    return entries;
  }

  function save() {
    if (remote) {
      const json = JSON.stringify(entries); // instantané : la liste peut encore changer avant l'envoi
      // le catch sur chaque maillon : un échec ne casse pas la file
      queue = queue.then(async () => {
        if (!remoteWritable) {
          // Écritures coupées : on ne reprend qu'après avoir relu la liste distante, pour ne rien écraser.
          const raw = await call(['GET', KEY]);
          const remoteList = raw === null ? [] : JSON.parse(raw);
          if (!Array.isArray(remoteList)) throw new Error('valeur distante invalide');
          entries = remoteList.concat(entries).sort((a, b) => b.score - a.score).slice(0, MAX_ENTRIES);
          remoteWritable = true;
          return call(['SET', KEY, JSON.stringify(entries)]);
        }
        return call(['SET', KEY, json]);
      }).catch((err) => {
        console.error('[leaderboard] écriture Upstash impossible :', err.message);
      });
      return;
    }
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(entries));
    } catch (err) {
      console.error('[leaderboard] écriture impossible :', err.message);
    }
  }

  function addScore({ names, rel, score, date }) {
    const list = load();
    const entry = { names, rel, score, date };
    // ex æquo : le nouveau passe après les scores identiques existants
    let i = list.findIndex((e) => e.score < score);
    if (i === -1) i = list.length;
    list.splice(i, 0, entry);
    if (list.length > MAX_ENTRIES) list.length = MAX_ENTRIES;
    save();
    const total = list.length;
    const rank = Math.min(i + 1, total);
    return { rank, total, percentile: Math.round(((total - rank + 1) / total) * 100) };
  }

  function getTop(n) {
    return load().slice(0, n);
  }

  return { addScore, getTop, init, flush: () => queue };
}

module.exports = {
  createLeaderboard,
  remoteFromEnv,
  default: createLeaderboard(path.join(__dirname, '..', 'runtime', 'leaderboard.json'), remoteFromEnv()),
};
