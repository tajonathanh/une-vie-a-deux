'use strict';
const { MENUS, buildContext, otherSlot } = require('../gameLogic');
const { areConditionsMet } = require('./conditionChecker');
const { renderText, canRender } = require('./npcs');

const MENU_MIN_AGE = { activites: 6, travail: 6, amour: 14, argent: 18, crime: 12, sante: 6, autre: 6 };

// Menus ouverts au joueur selon son état (fantôme > prison > âge).
function openMenus(player, otherAlive) {
  if (player.fantome) return ['fantome'];
  if (player.prison > 0) return ['prison'];
  return MENUS.filter((m) => m in MENU_MIN_AGE && player.age >= MENU_MIN_AGE[m] && (m !== 'autre' || otherAlive));
}

const isAvailable = (action, game, slot, ctx) =>
  areConditionsMet(action.conditions, ctx) &&
  canRender([action.title, action.description, ...action.outcomes.map((o) => o.text)], game, slot);

function getAvailableActions(content, game, slot) {
  const ctx = buildContext(game, slot);
  const menus = openMenus(game.players[slot], game.players[otherSlot(slot)].vivant);
  const result = {};
  for (const menu of menus) {
    const list = content.actions
      .filter((a) => a.menu === menu && isAvailable(a, game, slot, ctx))
      .map((a) => ({ id: a.id, title: renderText(a.title, game, slot), description: renderText(a.description, game, slot) }));
    if (list.length) result[menu] = list;
  }
  return result;
}

function findAvailableAction(content, game, slot, actionId) {
  const available = getAvailableActions(content, game, slot);
  const listed = Object.values(available).some((l) => l.some((a) => a.id === actionId));
  return listed ? content.actionsById.get(actionId) : null;
}

module.exports = { MENU_MIN_AGE, getAvailableActions, findAvailableAction };
