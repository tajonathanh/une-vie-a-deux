'use strict';
const fs = require('fs');
const path = require('path');

const MAX_ENTRIES = 200;

function createLeaderboard(filePath) {
  let entries = null; // lecture paresseuse : rien sur le disque au require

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

  return { addScore, getTop };
}

module.exports = {
  createLeaderboard,
  default: createLeaderboard(path.join(__dirname, '..', 'runtime', 'leaderboard.json')),
};
