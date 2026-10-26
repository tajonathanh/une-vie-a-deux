'use strict';

const fs = require('fs');
const path = require('path');
const { loadEvents } = require('./eventLoader');

const PERSONAL_STATS = ['bonheur', 'sante', 'intelligence', 'apparence', 'celebrite'];
const DUO_STATS = ['complicite', 'confiance', 'rivalite'];
const MENUS = ['activites', 'travail', 'amour', 'argent', 'crime', 'sante', 'autre', 'prison', 'fantome'];
const NPC_ROLES = ['mere', 'pere', 'conjoint', 'ex', 'patron', 'ami', 'enfant'];
const SYSTEM_FLAGS = ['echange_corps', 'mort_pendant_echange', 'frole_la_mort'];
const SYSTEM_COUNTERS = ['prison']; // tenus par le moteur (condamnation)
const REQUIRED_EVENT_IDS = ['funerailles'];

const DEFAULT_DATA_DIR = path.join(__dirname, '..', 'data');
const PLACEHOLDER = /\{([^{}]*)\}/g;
const PLACEHOLDER_OK = new RegExp(`^(moi|autre)(\\.(${NPC_ROLES.join('|')}))?$`);
const OTHER_EFFECT_KEYS = ['argent', 'duo.dette', 'duo.statut', 'autre.argent', 'setFlags', 'setDuoFlags', 'addPnj',
  'removePnj', 'compteurs', 'mort', 'prison', 'metier', 'etudes', 'enfants', 'echangeCorps'];
const EFFECT_KEYS = new Set([
  ...PERSONAL_STATS, ...DUO_STATS.map((s) => `duo.${s}`), ...PERSONAL_STATS.map((s) => `autre.${s}`), ...OTHER_EFFECT_KEYS,
]);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Fichier illisible ou JSON invalide : ${file} (${err.message}).`);
  }
}

function readArray(file) {
  const data = readJson(file);
  if (!Array.isArray(data)) throw new Error(`${file} doit contenir une liste.`);
  return data;
}

function indexById(items, kind, file) {
  const map = new Map();
  for (const item of items) {
    if (!item || !item.id) throw new Error(`${kind} sans "id" dans ${file}.`);
    if (map.has(item.id)) throw new Error(`ID de ${kind} dupliqué : "${item.id}" dans ${file}.`);
    map.set(item.id, item);
  }
  return map;
}

// Toutes les chaînes d'une valeur (listes, objets d'opérateurs : has, anyOf, not...).
function strings(value) {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

function checkPlaceholders(value, where) {
  for (const text of strings(value)) {
    for (const m of text.matchAll(PLACEHOLDER)) {
      if (!PLACEHOLDER_OK.test(m[1])) throw new Error(`Placeholder invalide {${m[1]}} dans ${where}.`);
    }
  }
}

function loadContent(dataDir = DEFAULT_DATA_DIR) {
  const events = loadEvents(path.join(dataDir, 'events'));
  const eventsById = new Map(events.map((e) => [e.id, e])); // doublons déjà rejetés par loadEvents

  const actionsDir = path.join(dataDir, 'actions');
  const actions = fs.existsSync(actionsDir)
    ? fs.readdirSync(actionsDir).filter((f) => f.endsWith('.json')).sort()
      .flatMap((f) => readArray(path.join(actionsDir, f)).map((a) => ({ ...a, file: `actions/${f}` })))
    : [];
  const actionsById = indexById(actions, 'action', 'actions/');

  const jobs = readArray(path.join(dataDir, 'jobs.json'));
  const jobsById = indexById(jobs, 'métier', 'jobs.json');
  const traits = readArray(path.join(dataDir, 'traits.json'));
  const traitIds = new Set(indexById(traits, 'trait', 'traits.json').keys());
  const deaths = readArray(path.join(dataDir, 'deaths.json'));
  const duoTitles = readArray(path.join(dataDir, 'duo_titles.json'));
  const badges = readArray(path.join(dataDir, 'badges.json'));
  indexById(badges, 'badge', 'badges.json');
  const duoReveals = readJson(path.join(dataDir, 'duo_reveals.json'));
  for (const k of ['accord', 'desaccord']) {
    if (!duoReveals || !Array.isArray(duoReveals[k]) || !duoReveals[k].length || !duoReveals[k].every((l) => typeof l === 'string')) {
      throw new Error(`duo_reveals.json : "${k}" doit être une liste non vide de textes.`);
    }
  }
  const names = readJson(path.join(dataDir, 'names.json'));
  if (!names || !Array.isArray(names.prenoms)) throw new Error('names.json doit contenir { "prenoms": [...] }.');
  if (!names.prenoms.length) throw new Error('names.json : la liste "prenoms" est vide.');
  if (!traits.length) throw new Error('traits.json : la liste des traits est vide.');

  // 8. duo_titles : non vide, dernier = repli sans condition
  if (!duoTitles.length) throw new Error('duo_titles.json est vide.');
  const last = duoTitles[duoTitles.length - 1];
  if (last.conditions && Object.keys(last.conditions).length) {
    throw new Error('duo_titles.json : la dernière entrée doit avoir des "conditions" vides.');
  }

  // 7. événements obligatoires
  for (const id of REQUIRED_EVENT_IDS) {
    if (!eventsById.has(id)) throw new Error(`Événement obligatoire manquant : "${id}".`);
  }

  // 5. menus des actions
  for (const a of actions) {
    if (!MENUS.includes(a.menu)) throw new Error(`Menu inconnu "${a.menu}" pour l'action "${a.id}" dans ${a.file}.`);
  }

  // Collecte des effets, conditions et références à valider
  const effectList = [];
  const condList = [];
  const refs = []; // notifyOther + nextEvents : { where, id }
  const addOutcomes = (where, outcomes) => (outcomes || []).forEach((o) => {
    effectList.push({ where, effects: o.effects });
    if (o.notifyOther) refs.push({ where, id: o.notifyOther });
  });
  for (const ev of events) {
    const w = `événement "${ev.id}" (${ev.file})`;
    condList.push({ where: w, conditions: ev.conditions });
    const choices = [...ev.options, ...(ev.perspectives ? [ev.perspectives.p1, ev.perspectives.p2].flatMap((p) => p.options) : [])];
    for (const c of choices) {
      const cw = `${w}, choix "${c.id}"`;
      effectList.push({ where: cw, effects: c.effects });
      condList.push({ where: cw, conditions: c.conditions });
      if (c.notifyOther) refs.push({ where: cw, id: c.notifyOther });
      c.nextEvents.forEach((id) => refs.push({ where: cw, id }));
      addOutcomes(cw, c.outcomes);
    }
  }
  for (const a of actions) {
    const w = `action "${a.id}" (${a.file})`;
    condList.push({ where: w, conditions: a.conditions });
    addOutcomes(w, a.outcomes);
  }
  jobs.forEach((j) => condList.push({ where: `métier "${j.id}"`, conditions: j.conditions }));
  deaths.forEach((d) => condList.push({ where: `mort "${d.id}"`, conditions: d.conditions }));
  duoTitles.forEach((t) => condList.push({ where: `duo_titles "${t.title}"`, conditions: t.conditions }));
  badges.forEach((b) => condList.push({ where: `badge "${b.id}"`, conditions: b.conditions }));

  // 1. références d'événements
  for (const { where, id } of refs) {
    if (!eventsById.has(id)) throw new Error(`Événement inconnu "${id}" référencé par ${where}.`);
  }

  // 2 + 4a. effets (clés connues, métiers existants) ; récolte des flags posés
  const setFlags = new Set(SYSTEM_FLAGS);
  const counters = new Set(SYSTEM_COUNTERS);
  for (const { where, effects } of effectList) {
    for (const [key, value] of Object.entries(effects || {})) {
      if (!EFFECT_KEYS.has(key)) throw new Error(`Clé d'effet inconnue "${key}" dans ${where}.`);
      if (key === 'setFlags' || key === 'setDuoFlags') strings(value).forEach((f) => setFlags.add(f));
      if (key === 'compteurs') Object.keys(value).forEach((c) => counters.add(c));
      if (key === 'metier' && value !== null && !jobsById.has(value)) {
        throw new Error(`Métier inconnu "${value}" dans ${where}.`);
      }
    }
  }

  // 3 + 4b. flags posés quelque part, traits existants
  for (const { where, conditions } of condList) {
    for (const [key, cond] of Object.entries(conditions || {})) {
      if (key === 'flags' || key.endsWith('.flags')) {
        for (const f of strings(cond)) {
          if (!setFlags.has(f)) throw new Error(`Flag "${f}" jamais posé (condition "${key}" dans ${where}).`);
        }
      } else if (key === 'traits') {
        for (const t of strings(cond)) {
          if (!traitIds.has(t)) throw new Error(`Trait inconnu "${t}" dans ${where}.`);
        }
      }
    }
  }

  // 4c. compteurs des badges : incrémentés quelque part
  for (const b of badges) {
    for (const key of Object.keys(b.conditions || {})) {
      const m = key.match(/^(?:autre.)?compteurs.(.+)$/);
      if (m && !counters.has(m[1])) throw new Error(`Compteur "${m[1]}" jamais incrémenté (badge "${b.id}").`);
    }
  }

  // 6. placeholders ("file" est un chemin disque, pas du texte de jeu)
  events.forEach(({ file, ...e }) => checkPlaceholders(e, `événement "${e.id}" (${file})`));
  actions.forEach(({ file, ...a }) => checkPlaceholders(a, `action "${a.id}" (${file})`));
  checkPlaceholders(deaths, 'deaths.json');
  checkPlaceholders(duoTitles, 'duo_titles.json');
  checkPlaceholders(badges, 'badges.json');
  checkPlaceholders(duoReveals, 'duo_reveals.json');
  checkPlaceholders(jobs, 'jobs.json');

  return { events, eventsById, actions, actionsById, jobs, jobsById, traits, deaths, duoTitles, duoReveals, badges, names };
}

module.exports = { loadContent, PERSONAL_STATS, DUO_STATS, MENUS, NPC_ROLES, SYSTEM_FLAGS, REQUIRED_EVENT_IDS };
