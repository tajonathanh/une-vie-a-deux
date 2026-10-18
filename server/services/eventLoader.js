'use strict';

const fs = require('fs');
const path = require('path');
const { getFragmentsForFile } = require('./eventFragments');

// Repli pour l'ancien code (gameLogic) ; le nouveau code passe toujours le dossier.
const EVENTS_DIRECTORY = path.join(__dirname, '..', 'data');

function readJsonFiles(directory) {
  if (!fs.existsSync(directory)) return [];

  return fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return readJsonFiles(entryPath);
    if (entry.isFile() && entry.name.endsWith('.json')) return [entryPath];
    return [];
  });
}

function validateChoiceList(choices, context) {
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new Error(`Les choix doivent être une liste non vide (${context}).`);
  }
  for (const choice of choices) {
    if (!choice.id || !choice.title || !choice.description || (!choice.effects && !choice.outcomes)) {
      throw new Error(`Choix invalide (${context}).`);
    }
    if (choice.conditions !== undefined && typeof choice.conditions !== 'object') {
      throw new Error(`Le champ "conditions" d'un choix doit être un objet (${context}).`);
    }
  }
}

// Une étape "à perspectives" raconte deux scènes différentes (une par
// rôle p1/p2, ensuite assignées aléatoirement aux joueurs A/B côté
// gameStore) qui se rejoignent dans un même résultat. `title`/`description`
// sont obligatoires pour chaque rôle (le texte diffère forcément). `choices`
// est optionnel par rôle : s'il est omis, ce rôle utilise les `choices` de
// la racine en repli — pratique pour un événement aléatoire où seule la
// narration change d'un joueur à l'autre, mais où il n'y a de toute façon
// aucun choix à faire (le hasard tranche pour tout le monde).
function validatePerspectives(perspectives, filePath, eventId) {
  const expectedRoles = ['p1', 'p2'];
  const roles = Object.keys(perspectives);
  if (roles.length !== 2 || !expectedRoles.every((role) => roles.includes(role))) {
    throw new Error(`"perspectives" doit contenir exactement les rôles "p1" et "p2" pour "${eventId}" dans ${filePath}.`);
  }
  for (const role of expectedRoles) {
    const perspective = perspectives[role];
    if (!perspective || typeof perspective !== 'object' || Array.isArray(perspective)) {
      throw new Error(`Perspective "${role}" invalide pour "${eventId}" dans ${filePath}.`);
    }
    if (!perspective.title || !perspective.description) {
      throw new Error(`Perspective "${role}" doit avoir un "title" et une "description" pour "${eventId}" dans ${filePath}.`);
    }
    if (perspective.choices !== undefined) {
      validateChoiceList(perspective.choices, `perspective "${role}" de "${eventId}"`);
    }
  }
}

function validateEvent(event, filePath) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new Error(`Événement invalide dans ${filePath}.`);
  }

  for (const field of ['id', 'title', 'description', 'category']) {
    if (!event[field]) throw new Error(`Champ "${field}" manquant dans ${filePath}.`);
  }

  if (event.shared !== undefined && typeof event.shared !== 'boolean') {
    throw new Error(`Le champ "shared" doit être booléen dans ${filePath}.`);
  }

  const hasPerspectives = event.perspectives !== undefined;

  if (!hasPerspectives) {
    if (!event.choices) throw new Error(`Champ "choices" manquant dans ${filePath}.`);
    validateChoiceList(event.choices, `racine de "${event.id}"`);
    return;
  }

  if (typeof event.perspectives !== 'object' || Array.isArray(event.perspectives)) {
    throw new Error(`Le champ "perspectives" doit être un objet dans ${filePath}.`);
  }
  validatePerspectives(event.perspectives, filePath, event.id);
  if (event.choices !== undefined) validateChoiceList(event.choices, `racine de "${event.id}"`);

  // Chaque rôle doit finir avec au moins un choix, soit le sien, soit celui
  // hérité de la racine — sinon un joueur se retrouverait devant un écran
  // de choix vide.
  for (const role of ['p1', 'p2']) {
    const effectiveChoices = event.perspectives[role].choices || event.choices;
    if (!effectiveChoices || !effectiveChoices.length) {
      throw new Error(`Perspective "${role}" n'a pas de choix, et aucun "choices" racine en repli, pour "${event.id}" dans ${filePath}.`);
    }
  }
}

function normalizeChoices(choices, fragments = {}) {
  return (choices || []).map((choice) => ({
    id: choice.id,
    t: choice.title,
    d: choice.description,
    effects: choice.effects || {},
    outcomes: choice.outcomes
      ? choice.outcomes.map((o) => ({ weight: o.weight !== undefined ? o.weight : 1, text: o.text, effects: o.effects || {}, notifyOther: o.notifyOther || null }))
      : null,
    notifyOther: choice.notifyOther || null,
    stateEffects: choice.stateEffects || {},
    conditions: choice.conditions || {},
    nextEvents: choice.nextEvents || [],
    // Groupe nominal court ("la franchise, cash et sans détour") utilisé
    // pour composer une phrase de résultat commune aux deux joueurs. Pas de
    // conjugaison à accorder : ça évite d'avoir à gérer l'accord "l'un/l'une"
    // selon qui a choisi quoi. Optionnel : sans lui, le client retombe sur
    // un texte générique citant les titres des options choisies.
    outcomeFragment: choice.outcomeFragment || fragments[choice.id] || null,
    // Optionnel : sert uniquement aux événements aléatoires, pour tirer au
    // sort quelle variante se produit (les étapes normales continuent
    // d'ignorer ce champ, les joueurs choisissant eux-mêmes leur option).
    weight: choice.weight !== undefined ? choice.weight : 1,
  }));
}

function normalizeEvent(event, filePath) {
  const hasPerspectives = !!event.perspectives;
  const fragments = getFragmentsForFile(filePath);

  const normalized = {
    ...event,
    shared: !!event.shared,
    file: filePath,
    target: event.target || 'solo',
    conditions: event.conditions || {},
    weight: (event.probabilities && event.probabilities.weight !== undefined) ? event.probabilities.weight : (event.weight !== undefined ? event.weight : 1),
    repeatable: !!event.repeatable,
    hasPerspectives,
    // Repli "neutre" : utilisé tel quel pour les étapes classiques, comme
    // base d'historique/badges/highlights même pour les étapes à
    // perspectives, et comme pool de tirage pour les événements aléatoires
    // (le hasard tranche une seule fois pour tout le monde, peu importe la
    // perspective narrée à chaque joueur).
    options: normalizeChoices(event.choices, fragments),
  };

  if (hasPerspectives) {
    normalized.perspectives = {};
    for (const role of ['p1', 'p2']) {
      const perspective = event.perspectives[role];
      normalized.perspectives[role] = {
        title: perspective.title,
        description: perspective.description,
        // Si ce rôle ne définit pas ses propres choix, il hérite de ceux de
        // la racine (cas des événements aléatoires : narration différente,
        // mais aucun choix à faire de toute façon).
        options: normalizeChoices(perspective.choices || event.choices, fragments),
      };
    }
  }

  return normalized;
}

function loadEvents(eventsDir = EVENTS_DIRECTORY) {
  const events = [];
  const ids = new Set();

  for (const filePath of readJsonFiles(eventsDir)) {
    let content;
    try {
      content = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (err) {
      throw new Error(`JSON invalide dans ${filePath} (${err.message}).`);
    }
    const fileEvents = Array.isArray(content) ? content : [content];

    for (const event of fileEvents) {
      validateEvent(event, filePath);
      if (ids.has(event.id)) throw new Error(`ID d'événement dupliqué : "${event.id}".`);
      ids.add(event.id);
      events.push(normalizeEvent(event, filePath));
    }
  }

  return events;
}

module.exports = { loadEvents };