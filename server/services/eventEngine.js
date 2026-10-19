'use strict';

// Tire jusqu'à `count` événements pondérés par `weight`, sans doublon ; les
// déjà vus sont exclus sauf s'ils sont répétables. `candidates` est déjà filtré.
function drawEvents(candidates, count, seen, random = Math.random) {
  const pool = candidates.filter((e) => e.repeatable || !seen.includes(e.id));
  const picked = [];
  while (picked.length < count && pool.length) {
    let cursor = random() * pool.reduce((t, e) => t + e.weight, 0);
    let i = pool.findIndex((e) => (cursor -= e.weight) < 0);
    if (i < 0) i = pool.length - 1;
    picked.push(pool.splice(i, 1)[0]);
  }
  return picked;
}

module.exports = { drawEvents };