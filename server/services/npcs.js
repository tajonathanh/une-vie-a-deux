'use strict';

const { NPC_ROLES } = require('./contentLoader');

const LIST_ROLES = ['ex', 'enfant'];
const pick = (list, random) => list[Math.floor(random() * list.length)];
const birthStat = (random) => 10 + Math.floor(random() * 81);

function addNpc(player, role, content, random = Math.random) {
  if (!NPC_ROLES.includes(role)) throw new Error(`Rôle de PNJ inconnu : "${role}".`);
  const npc = { nom: pick(content.names.prenoms, random), relation: 50, vivant: true };
  if (LIST_ROLES.includes(role)) (player.pnj[role] = player.pnj[role] || []).push(npc);
  else player.pnj[role] = npc;
  return npc;
}

function removeNpc(player, role) {
  const npc = player.pnj[role];
  if (!npc) return;
  delete player.pnj[role];
  // Un conjoint retiré devient un ex ; les rôles liste sont vidés en entier.
  if (role === 'conjoint') (player.pnj.ex = player.pnj.ex || []).push(npc);
}

function createPlayer(nom, content, random = Math.random) {
  const player = {
    nom, age: 0, vivant: true, fantome: false,
    bonheur: birthStat(random), sante: birthStat(random), intelligence: birthStat(random), apparence: birthStat(random),
    celebrite: 0, argent: 0, argentMax: 0, etudes: 'aucune', metier: null, salaire: 0, casier: 0, prison: 0, enfants: 0,
    traits: [pick(content.traits, random).id], flags: [], compteurs: {}, pnj: {}, causeMort: null, ageMort: null, moments: [],
  };
  addNpc(player, 'mere', content, random);
  addNpc(player, 'pere', content, random);
  return player;
}

function resolvePlaceholder(token, game, slot) {
  const [who, role] = token.split('.');
  const player = game.players[who === 'moi' ? slot : slot === 'A' ? 'B' : 'A'];
  if (!role) return player.nom;
  const npc = player.pnj[role];
  const last = Array.isArray(npc) ? npc[npc.length - 1] : npc;
  return last ? last.nom : null;
}

const TOKEN = /\{([^{}]*)\}/g;

function renderText(text, game, slot) {
  return text.replace(TOKEN, (m, t) => resolvePlaceholder(t, game, slot) ?? m);
}

function canRender(texts, game, slot) {
  return texts.every((s) => [...s.matchAll(TOKEN)].every((m) => resolvePlaceholder(m[1], game, slot) !== null));
}

module.exports = { createPlayer, addNpc, removeNpc, resolvePlaceholder, renderText, canRender };
