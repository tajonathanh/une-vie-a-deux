'use strict';

const { loadEvents } = require('./services/eventLoader');
const { getCompatibleEvents } = require('./services/eventEngine');

/**
 * Toute la "vérité" du jeu vit ici, côté serveur.
 * Le client ne fait jamais de calcul de score : il envoie des intentions
 * ("j'ai choisi telle option") et affiche ce que le serveur lui renvoie.
 *
 * v2 : arbre de choix étendu (12 étapes au lieu de 6), avec des étapes qui
 * changent de contenu selon le type de relation (couple / fratrie / amis),
 * et des badges de fin de partie plus riches.
 */

const STAT_KEYS = ['bonheur', 'argent', 'complicite', 'sante'];

const REL_LABELS = { couple: 'en couple', siblings: 'frère et sœur', friends: 'meilleurs amis' };
const REL_NOUN = { couple: 'Votre couple', siblings: 'Votre fratrie', friends: 'Votre duo' };
const RELATION_TYPES = ['couple', 'siblings', 'friends'];

// -----------------------------------------------------------------------
// STAGES
// -----------------------------------------------------------------------
// Chaque étape appartient à un "slot" (position dans la timeline). Un slot
// peut avoir UNE version commune (relationTypes absent = valable pour tous)
// ou PLUSIEURS versions spécifiques (une par type de relation). À la
// génération de la partie, on choisit pour chaque slot la version qui
// correspond au type de relation des deux joueurs.
//
// Chaque option porte ses propres effets : le prototype initial ne faisait
// monter une stat qu'en fonction du numéro de l'étape, peu importe l'option
// cliquée. Ici, chaque choix a un vrai coût et un vrai bénéfice.

// Les événements sont définis dans server/data et normalisés par eventLoader.
const ALL_STAGES = loadEvents();

// Ordre canonique des slots dans la timeline.
const SLOT_ORDER = [
  'enfance', 'adolescence', 'orientation', 'premier_emploi', 'choc_financier',
  'depart', 'tentation', 'engagement', 'epreuve', 'grande_decision', 'vieillesse', 'bilan',
];

/**
 * Retourne la liste ordonnée des étapes applicables à un type de relation
 * donné : une étape commune (sans relationTypes) si elle existe pour ce
 * slot, sinon la variante spécifique à ce type de relation.
 */
function getStagesForRelation(relationType, playerState = {}) {
  if (!RELATION_TYPES.includes(relationType)) {
    throw new Error(`Type de relation inconnu: ${relationType}`);
  }
  return SLOT_ORDER.map((slot) => {
    const candidates = getCompatibleEvents(
      ALL_STAGES.filter((s) => s.slot === slot),
      { traits: ['humour'], ...playerState, relation: relationType },
    );
    const common = candidates.find((s) => !s.relationTypes);
    if (common) return common;
    const specific = candidates.find((s) => s.relationTypes.includes(relationType));
    if (!specific) throw new Error(`Aucune étape pour le slot "${slot}" et la relation "${relationType}"`);
    return specific;
  });
}

// Rétro-compatibilité : STAGES pointait vers les 6 étapes d'origine.
// On garde l'export mais basé sur la version "couple" pour ne rien casser
// ailleurs ; le client devrait migrer vers getStagesForRelation(relationType).
const STAGES = getStagesForRelation('couple');

// -----------------------------------------------------------------------
// ENDINGS
// -----------------------------------------------------------------------
const ENDINGS = {
  bonheur: { icon: '☀️', name: 'Les épicuriens', desc: "Vous avez choisi le plaisir présent avant tout, et vous ne regrettez rien." },
  argent: { icon: '💰', name: 'Les bâtisseurs', desc: 'Patients et prévoyants, vous avez construit quelque chose de solide.' },
  complicite: { icon: '🤝', name: 'Les inséparables', desc: "Quoi qu'il arrive, vous êtes restés soudés." },
  sante: { icon: '🌱', name: 'Les équilibrés', desc: 'Vous avez pris soin de vous, envers et contre tout.' },
};

function clampStat(v) {
  return Math.max(0, Math.min(100, Math.round(v)));
}

function initialStats() {
  return { bonheur: 50, argent: 50, complicite: 50, sante: 50 };
}

// Résout un effet possiblement aléatoire ("risky") en un delta concret,
// et renvoie aussi une note pour l'affichage (utile pour rester transparent).
function resolveEffectValue(value) {
  if (value === 'risky') {
    // tirage affiché honnêtement au joueur : entre -12 et +18
    const delta = Math.floor(Math.random() * 31) - 12;
    return delta;
  }
  return value;
}

function resolveEffects(effects) {
  const resolved = {};
  for (const key of Object.keys(effects)) {
    resolved[key] = resolveEffectValue(effects[key]);
  }
  return resolved;
}

function mergeEffects(effectsA, effectsB) {
  const merged = {};
  const keys = new Set([...Object.keys(effectsA), ...Object.keys(effectsB)]);
  for (const key of keys) {
    const a = effectsA[key] || 0;
    const b = effectsB[key] || 0;
    merged[key] = (a + b) / 2;
  }
  return merged;
}

/**
 * Calcule le résultat d'une étape à partir des deux choix.
 * Retourne les deltas appliqués (pour affichage) et les nouvelles stats.
 */
function computeStageOutcome(stage, stats, choiceIdA, choiceIdB) {
  const optionA = stage.options.find((o) => o.id === choiceIdA);
  const optionB = stage.options.find((o) => o.id === choiceIdB);

  const resolvedA = resolveEffects(optionA.effects);
  const same = choiceIdA === choiceIdB;

  let appliedEffects;
  let complicityBonus = 0;

  if (same) {
    appliedEffects = resolvedA;
    complicityBonus = 5; // aligné sans se concerter : ça rapproche
  } else {
    const resolvedB = resolveEffects(optionB.effects);
    appliedEffects = mergeEffects(resolvedA, resolvedB);
    complicityBonus = -3; // le compromis a un léger coût relationnel
  }

  const newStats = { ...stats };
  for (const key of STAT_KEYS) {
    const delta = appliedEffects[key] || 0;
    newStats[key] = clampStat(newStats[key] + delta);
  }
  newStats.complicite = clampStat(newStats.complicite + complicityBonus);

  return {
    stageId: stage.id,
    optionA,
    optionB,
    same,
    appliedEffects,
    complicityBonus,
    newStats,
  };
}

function computeEnding(stats) {
  let bestKey = STAT_KEYS[0];
  for (const key of STAT_KEYS) {
    if (stats[key] > stats[bestKey]) bestKey = key;
  }
  return { statKey: bestKey, ...ENDINGS[bestKey] };
}

// Badges calculés sur l'historique complet de la partie (pas seulement l'état final).
function computeBadges(history, finalStats) {
  const badges = [];

  if (history.every((h) => h.same)) {
    badges.push({ icon: '🎯', name: "Toujours d'accord", desc: 'Les mêmes choix à chaque étape, sans jamais vous concerter.' });
  }

  const disagreements = history.filter((h) => !h.same).length;
  if (disagreements >= Math.ceil(history.length * 0.66)) {
    badges.push({ icon: '🔀', name: 'Deux tempéraments', desc: 'Vous avez rarement fait les mêmes choix, et pourtant vous voilà.' });
  }

  const bonheurValues = history.map((h) => h.newStats.bonheur);
  if (Math.max(...bonheurValues) - Math.min(...bonheurValues) >= 40) {
    badges.push({ icon: '🎢', name: 'Montagnes russes', desc: 'Votre bonheur a fait de grands écarts au fil du temps.' });
  }

  const spread = Math.max(...STAT_KEYS.map((k) => finalStats[k])) - Math.min(...STAT_KEYS.map((k) => finalStats[k]));
  if (spread <= 12) {
    badges.push({ icon: '⚖️', name: 'Équilibristes', desc: 'Aucune stat qui écrase les autres à la fin.' });
  }

  if (finalStats.argent < 30 && finalStats.complicite > 70) {
    badges.push({ icon: '❤️', name: 'Petit budget, grand cœur', desc: 'Pas riches, mais rarement aussi proches.' });
  }

  // Résilience : une stat est passée sous 15 à un moment, puis a fini au-dessus de 60.
  for (const key of STAT_KEYS) {
    const values = history.map((h) => h.newStats[key]);
    const min = Math.min(...values);
    if (min < 15 && finalStats[key] >= 60) {
      badges.push({ icon: '🔥', name: 'Résilients', desc: `Après un creux sur "${key}", vous avez su redresser la barre.` });
      break; // un seul badge de ce type suffit
    }
  }

  return badges;
}

module.exports = {
  STAT_KEYS,
  REL_LABELS,
  REL_NOUN,
  RELATION_TYPES,
  ALL_STAGES,
  SLOT_ORDER,
  STAGES, // rétro-compatibilité (= version "couple")
  ENDINGS,
  getStagesForRelation,
  initialStats,
  computeStageOutcome,
  computeEnding,
  computeBadges,
};
