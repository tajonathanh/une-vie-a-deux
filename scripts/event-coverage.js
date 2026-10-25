'use strict';
// Couverture du contenu par tranche d'âge : où manquent des événements/actions.
// Usage : npm run coverage [-- --json]
const { loadContent } = require('../server/services/contentLoader');
const { yearStep } = require('../server/services/death');

// Seuils des « zones minces ».
const MIN_EVENTS_PER_TURN = 3;
const MIN_NONREPEAT_PER_TURN = 2;
const MIN_PRISON_EVENTS = 10;
const MIN_FANTOME_ACTIONS = 8;
const MIN_ACTIONS_PER_MENU = 4;
const MAX_AGE = 110;

const BANDS = [
  { label: '0-5', lo: 0, hi: 5 },
  { label: '6-17', lo: 6, hi: 17 },
  { label: '18-29', lo: 18, hi: 29 },
  { label: '30-59', lo: 30, hi: 59 },
  { label: '60-79', lo: 60, hi: 79 },
  { label: '80+', lo: 80, hi: MAX_AGE },
];
// Âge minimum d'ouverture de chaque menu (README).
const MENU_MIN_AGE = { activites: 6, travail: 6, sante: 6, autre: 6, crime: 12, amour: 14, argent: 18 };

// Vrai si la condition d'âge croise la tranche ; les autres conditions sont ignorées.
function fitsBand(conditions, band) {
  const a = conditions && conditions.age;
  if (a === undefined || a === null) return true;
  const [min, max] = typeof a === 'number' ? [a, a] : [a.min ?? 0, a.max ?? MAX_AGE];
  return min <= band.hi && max >= band.lo;
}

const hasExtraConditions = (c) => Object.keys(c || {}).some((k) => k !== 'age');

// Tours passés dans chaque tranche, d'après yearStep (deux joueurs en vie).
function turnsPerBand() {
  const turns = Object.fromEntries(BANDS.map((b) => [b.label, 0]));
  for (let age = 0; age <= MAX_AGE; age += yearStep(age, true)) {
    turns[BANDS.find((b) => age >= b.lo && age <= b.hi).label] += 1;
  }
  return turns;
}

function analyse({ events, actions }) {
  const turns = turnsPerBand();
  const isPrison = (e) => e.conditions && e.conditions.prison !== undefined;
  const solo = events.filter((e) => (e.target || 'solo') === 'solo' && !isPrison(e));
  const count = (list, band) => {
    const fit = list.filter((x) => fitsBand(x.conditions, band));
    return { n: fit.length, conditional: fit.filter((x) => hasExtraConditions(x.conditions)).length };
  };
  const bands = BANDS.map((band) => {
    const fit = solo.filter((e) => e.category !== 'chaos' && fitsBand(e.conditions, band));
    const menus = {};
    for (const m of Object.keys(MENU_MIN_AGE)) {
      menus[m] = { open: band.hi >= MENU_MIN_AGE[m], ...count(actions.filter((a) => a.menu === m), band) };
    }
    return {
      band: band.label,
      turns: turns[band.label],
      solo: { ...count(solo.filter((e) => e.category !== 'chaos'), band), nonRepeatable: fit.filter((e) => !e.repeatable).length },
      chaos: count(solo.filter((e) => e.category === 'chaos'), band),
      duo: count(events.filter((e) => e.target === 'duo'), band),
      eventsPerTurn: fit.length / turns[band.label],
      menus,
    };
  });
  return {
    bands,
    reaction: events.filter((e) => e.target === 'reaction').length,
    prisonEvents: events.filter(isPrison).length,
    prisonActions: actions.filter((a) => a.menu === 'prison').length,
    fantomeActions: actions.filter((a) => a.menu === 'fantome').length,
  };
}

function thin(r) {
  const out = [];
  for (const b of r.bands) {
    if (b.eventsPerTurn < MIN_EVENTS_PER_TURN) out.push(`${b.band} : ${b.eventsPerTurn.toFixed(1)} événements solo par tour (< ${MIN_EVENTS_PER_TURN})`);
    if (b.solo.nonRepeatable < MIN_NONREPEAT_PER_TURN * b.turns) out.push(`${b.band} : ${b.solo.nonRepeatable} solo non répétables pour ${b.turns} tours (< ${MIN_NONREPEAT_PER_TURN * b.turns})`);
    for (const [m, v] of Object.entries(b.menus)) {
      if (v.open && v.n < MIN_ACTIONS_PER_MENU) out.push(`${b.band} : menu ${m} a ${v.n} actions (< ${MIN_ACTIONS_PER_MENU})`);
    }
  }
  if (r.prisonEvents < MIN_PRISON_EVENTS) out.push(`prison : ${r.prisonEvents} événements (< ${MIN_PRISON_EVENTS})`);
  if (r.fantomeActions < MIN_FANTOME_ACTIONS) out.push(`fantôme : ${r.fantomeActions} actions (< ${MIN_FANTOME_ACTIONS})`);
  return out;
}

function print(r) {
  const cell = (c) => (c.conditional ? `${c.n} (${c.conditional}c)` : `${c.n}`);
  const rows = [['tranche', 'tours', 'solo', 'non-rép.', 'ev/tour', 'chaos', 'duo', ...Object.keys(MENU_MIN_AGE)]];
  for (const b of r.bands) {
    rows.push([b.band, b.turns, cell(b.solo), b.solo.nonRepeatable, b.eventsPerTurn.toFixed(1), cell(b.chaos), cell(b.duo),
      ...Object.values(b.menus).map((v) => (v.open ? cell(v) : '-'))]);
  }
  const w = rows[0].map((_, i) => Math.max(...rows.map((row) => String(row[i]).length)));
  for (const row of rows) console.log(row.map((c, i) => String(c).padEnd(w[i])).join('  '));
  console.log('\n(Nc) = dont N avec conditions supplémentaires (tirés moins souvent)');
  console.log(`Réactions : ${r.reaction} | événements prison : ${r.prisonEvents} | actions prison : ${r.prisonActions} | actions fantôme : ${r.fantomeActions}`);
  const t = thin(r);
  console.log('\nZones minces :');
  console.log(t.length ? t.map((x) => `- ${x}`).join('\n') : '(aucune)');
}

module.exports = { fitsBand, BANDS, turnsPerBand, analyse };

if (require.main === module) {
  const r = analyse(loadContent());
  if (process.argv.includes('--json')) console.log(JSON.stringify({ ...r, zonesMinces: thin(r) }, null, 2));
  else print(r);
}
