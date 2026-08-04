'use strict';

const fs = require('fs');
const path = require('path');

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

function validateEvent(event, filePath) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new Error(`Événement invalide dans ${filePath}.`);
  }

  for (const field of ['id', 'title', 'description', 'category', 'slot', 'choices']) {
    if (!event[field]) throw new Error(`Champ "${field}" manquant dans ${filePath}.`);
  }

  if (!Array.isArray(event.choices) || event.choices.length === 0) {
    throw new Error(`Les choix doivent être une liste non vide dans ${filePath}.`);
  }

  for (const choice of event.choices) {
    if (!choice.id || !choice.title || !choice.description || !choice.effects) {
      throw new Error(`Choix invalide pour l'événement "${event.id}" dans ${filePath}.`);
    }
  }
}

function normalizeEvent(event) {
  return {
    ...event,
    options: event.choices.map((choice) => ({
      id: choice.id,
      t: choice.title,
      d: choice.description,
      effects: choice.effects,
      stateEffects: choice.stateEffects || {},
      nextEvents: choice.nextEvents || [],
    })),
  };
}

function loadEvents() {
  const events = [];
  const ids = new Set();

  for (const filePath of readJsonFiles(EVENTS_DIRECTORY)) {
    const content = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const fileEvents = Array.isArray(content) ? content : [content];

    for (const event of fileEvents) {
      validateEvent(event, filePath);
      if (ids.has(event.id)) throw new Error(`ID d'événement dupliqué : "${event.id}".`);
      ids.add(event.id);
      events.push(normalizeEvent(event));
    }
  }

  return events;
}

module.exports = { loadEvents };
