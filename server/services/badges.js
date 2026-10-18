'use strict';
const { areConditionsMet } = require('./conditionChecker');

// ctx = buildContext(game, slot) + causeMort.
function evaluateBadges(badges, ctx) {
  return badges.filter((b) => areConditionsMet(b.conditions, ctx)).map((b) => b.id);
}

// Catalogue envoyé au client : jamais les conditions, et les secrets restent masqués.
function publicCatalog(badges) {
  return badges.map(({ id, icon, name, description, hint = null, secret }) => (secret
    ? { id, icon: '🔒', name: '???', description: null, hint, secret: true }
    : { id, icon, name, description, hint, secret: false }));
}

module.exports = { evaluateBadges, publicCatalog };
