'use strict';

const { PERSONAL_STATS, DUO_STATS, MENUS } = require('./services/contentLoader');
const { addNpc, removeNpc, renderText } = require('./services/npcs');

const REL_LABELS = { couple: 'en couple', siblings: 'frère et sœur', friends: 'meilleurs amis' };

const otherSlot = (slot) => (slot === 'A' ? 'B' : 'A');
const clamp = (v) => Math.max(0, Math.min(100, Math.round(v)));
const risky = (random) => Math.floor(random() * 31) - 12;
// Valeur 'risky' tirée au sort ; en euros (×1000) pour l'argent et la dette.
const MONEY_KEYS = ['argent', 'autre.argent', 'duo.dette'];
const rollValue = (key, v, random) => (v === 'risky' ? risky(random) * (MONEY_KEYS.includes(key) ? 1000 : 1) : v);
// Rendements décroissants : le bonheur gagné fond près de 100 ; coût de la vie au-dessus d'un plancher.
const BONHEUR_SOFT_CAP = 50;
const LIVING_COST_RATE = 0.12;
const LIVING_COST_FLOOR = 20000;
const softGain = (current, gain) => (gain > 0 ? Math.round(gain * Math.min(1, (100 - current) / BONHEUR_SOFT_CAP)) : gain);
const livingCost = (argent, years) => Math.round(Math.min(1, LIVING_COST_RATE * years) * Math.max(0, argent - LIVING_COST_FLOOR));
// Une seule frayeur avant 60 ans (début de la mort naturelle), seulement pour un jet mortel d'action (pas événement, duo, réaction, vieillesse).
const CLOSE_CALL_MAX_AGE = 60;
const CLOSE_CALL_SANTE = 10;
const BODY_STATS = ['bonheur', 'sante', 'intelligence', 'apparence'];

function createDuo(rel) {
  return { complicite: 50, confiance: 50, rivalite: 20, dette: 0, fache: false, statut: rel === 'couple' ? 'amis_enfance' : 'normal', flags: [] };
}

const personalView = (p) => ({ nom: p.nom, age: p.age, vivant: p.vivant, fantome: p.fantome, ...Object.fromEntries(PERSONAL_STATS.map((s) => [s, p[s]])),
  argent: p.argent, argentMax: p.argentMax, etudes: p.etudes, metier: p.metier, salaire: p.salaire, casier: p.casier, prison: p.prison,
  enfants: p.enfants, traits: p.traits, flags: p.flags, compteurs: p.compteurs, pnj: p.pnj });

function buildContext(game, slot) {
  const duo = { ...game.duo, dette: slot === 'A' ? game.duo.dette : -game.duo.dette };
  return { ...personalView(game.players[slot]), relation: game.rel, duo, autre: personalView(game.players[otherSlot(slot)]) };
}

function resolveChoice(choice, random = Math.random) {
  if (!choice.outcomes || !choice.outcomes.length) return { text: null, effects: choice.effects, notifyOther: choice.notifyOther, improbable: false };
  const total = choice.outcomes.reduce((s, o) => s + o.weight, 0);
  let r = random() * total;
  let picked = choice.outcomes[choice.outcomes.length - 1];
  for (const o of choice.outcomes) {
    if ((r -= o.weight) < 0) { picked = o; break; }
  }
  return { text: picked.text, effects: picked.effects, notifyOther: picked.notifyOther || choice.notifyOther || null, improbable: picked.weight / total <= 0.25 };
}

// Événement duo à perspectives : quel slot joue quel rôle (p1/p2), tiré au sort.
function assignPerspectiveMap(event, random = Math.random) {
  if (!event.hasPerspectives) return null;
  return random() < 0.5 ? { A: 'p1', B: 'p2' } : { A: 'p2', B: 'p1' };
}

function killPlayer(game, slot, cause) {
  const p = game.players[slot];
  if (!p.vivant) return;
  p.vivant = false;
  p.fantome = true;
  p.causeMort = cause || null;
  p.ageMort = p.age; // les fantômes continuent de vieillir
  if (game.duo.flags.includes('echange_corps')) addUnique(p.flags, ['mort_pendant_echange']); // le flag duo disparaît en fin de tour
  // `mort` : la nécrologie ne reprend pas cette ligne (doublon de causeMort).
  p.moments.push({ age: p.age, text: `Mort${cause ? ` : ${cause}` : ''}`, mort: true });
}

function updateDuoStatus(duo) {
  if (duo.complicite < 15 && duo.confiance < 15) duo.fache = true;
  else if (duo.complicite > 25 && duo.confiance > 25) duo.fache = false;
}

const addUnique = (list, items) => { for (const i of items) if (!list.includes(i)) list.push(i); };

function applyEffects(game, slot, effects, content, { cause, source } = {}, random = Math.random) {
  const me = game.players[slot];
  const other = game.players[otherSlot(slot)];
  const deltas = {};

  const setMoney = (p, v) => { p.argent = Math.round(p.argent + v); p.argentMax = Math.max(p.argentMax, p.argent); };
  const stat = (obj, key, v, name) => {
    const before = obj[key];
    const gain = rollValue(name, v, random);
    obj[key] = clamp(before + (key === 'bonheur' ? softGain(before, gain) : gain));
    deltas[name] = obj[key] - before;
  };

  for (const [key, raw] of Object.entries(effects || {})) {
    if (PERSONAL_STATS.includes(key)) stat(me, key, raw, key);
    else if (key.startsWith('duo.') && DUO_STATS.includes(key.slice(4))) stat(game.duo, key.slice(4), raw, key);
    // Un mort (fantôme) ne reçoit plus de changements venant de l'autre joueur.
    else if (key.startsWith('autre.') && key !== 'autre.argent') { if (other.vivant) stat(other, key.slice(6), raw, key); }
    else if (key === 'argent') { const v = rollValue(key, raw, random); setMoney(me, v); deltas[key] = v; }
    else if (key === 'autre.argent') { if (other.vivant) { const v = rollValue(key, raw, random); setMoney(other, v); deltas[key] = v; } }
    else if (key === 'duo.dette') { const v = Math.round(rollValue(key, raw, random)); game.duo.dette += slot === 'A' ? v : -v; deltas[key] = v; }
    else if (key === 'duo.statut') game.duo.statut = raw;
    else if (key === 'setFlags') addUnique(me.flags, raw);
    else if (key === 'setDuoFlags') addUnique(game.duo.flags, raw);
    else if (key === 'addPnj') addNpc(me, raw, content, random);
    else if (key === 'removePnj') removeNpc(me, raw);
    else if (key === 'compteurs') for (const [n, inc] of Object.entries(raw)) me.compteurs[n] = (me.compteurs[n] || 0) + inc;
    else if (key === 'prison') {
      const before = me.prison;
      me.prison = Math.max(0, before + raw);
      if (raw > 0) { me.casier += 1; me.compteurs.prison = (me.compteurs.prison || 0) + 1; }
      deltas[key] = me.prison - before;
    }
    else if (key === 'metier') { me.metier = raw; me.salaire = raw ? content.jobsById.get(raw).salaire : 0; }
    else if (key === 'etudes') me.etudes = raw;
    else if (key === 'enfants') { me.enfants += raw; deltas[key] = raw; }
    else if (key === 'echangeCorps') {
      if (raw) { for (const s of BODY_STATS) [me[s], other[s]] = [other[s], me[s]]; addUnique(game.duo.flags, ['echange_corps']); }
    } else if (key === 'mort') {
      if (random() < raw) {
        if (source === 'action' && me.age < CLOSE_CALL_MAX_AGE && !me.flags.includes('frole_la_mort')) {
          addUnique(me.flags, ['frole_la_mort']);
          me.sante = Math.max(1, me.sante - CLOSE_CALL_SANTE);
          me.results.push(renderText('{moi} a frôlé la mort.', game, slot));
        } else killPlayer(game, slot, cause);
      }
    }
  }

  for (const s of ['A', 'B']) if (game.players[s].sante <= 0) killPlayer(game, s, cause);
  updateDuoStatus(game.duo);
  return { deltas, died: !me.vivant };
}

module.exports = {
  REL_LABELS, otherSlot, createDuo, rollValue, buildContext, resolveChoice, assignPerspectiveMap, applyEffects, killPlayer, updateDuoStatus, BODY_STATS, softGain, livingCost,
  PERSONAL_STATS, DUO_STATS, MENUS,
};
