'use strict';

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

const ALL_STAGES = [
  // --- slot: enfance (commun) ---
  {
    slot: 'enfance',
    id: 'enfance',
    title: "L'enfance : comment vous passiez vos mercredis ?",
    options: [
      { id: 'jeux', t: 'Toujours fourrés ensemble à inventer des jeux', d: '+ complicité, + bonheur', effects: { complicite: 8, bonheur: 3 } },
      { id: 'seul', t: 'Chacun de son côté, ses propres passions', d: '+ santé, - complicité', effects: { sante: 6, complicite: -3 } },
      { id: 'sport', t: 'Un club de sport en commun', d: '+ santé, + complicité', effects: { sante: 6, complicite: 4 } },
    ],
  },

  // --- slot: adolescence (commun) ---
  {
    slot: 'adolescence',
    id: 'adolescence',
    title: "L'adolescence : un premier vrai désaccord éclate.",
    options: [
      { id: 'conflit_ouvert', t: 'Vous vous engueulez, ça sort, puis ça passe', d: '+ complicité à terme, - bonheur immédiat', effects: { complicite: 6, bonheur: -3 } },
      { id: 'silence', t: 'Vous laissez couler sans en parler', d: '- complicité, + tranquillité apparente', effects: { complicite: -5, bonheur: 1 } },
      { id: 'mediation', t: "Quelqu'un d'autre vous aide à en discuter", d: '+ complicité, + santé', effects: { complicite: 5, sante: 3 } },
    ],
  },

  // --- slot: orientation (commun) ---
  {
    slot: 'orientation',
    id: 'orientation',
    title: "Le lycée : un choix d'orientation approche.",
    options: [
      { id: 'filiere_pro', t: 'Une filière courte, concrète, qui rassure', d: '+ argent, - bonheur', effects: { argent: 7, bonheur: -2 } },
      { id: 'filiere_gen', t: 'Une filière générale, ouverte, incertaine', d: 'équilibré, léger risque', effects: { argent: 2, bonheur: 2 } },
      { id: 'filiere_art', t: "Une voie artistique, contre l'avis de tous", d: '+ bonheur, - argent', effects: { bonheur: 8, argent: -6 } },
    ],
  },

  // --- slot: premier_emploi (commun) ---
  {
    slot: 'premier_emploi',
    id: 'premier_emploi',
    title: 'Le premier emploi : par où commencer ?',
    options: [
      { id: 'securite', t: 'Un CDI stable, même un peu ennuyeux', d: '+ argent, - bonheur', effects: { argent: 6, bonheur: -3 } },
      { id: 'passion', t: 'Un job précaire mais qui vous passionne', d: '+ bonheur, - argent', effects: { bonheur: 7, argent: -4 } },
      { id: 'independant', t: 'Vous vous lancez en freelance à deux', d: 'gain ou perte selon la chance', effects: { argent: 'risky', complicite: 3 } },
    ],
  },

  // --- slot: choc_financier (commun) ---
  {
    slot: 'choc_financier',
    id: 'choc_financier',
    title: 'Le premier vrai choc financier arrive.',
    options: [
      { id: 'epargne', t: 'Vous serrez la ceinture et épargnez ensemble', d: '+ argent, - bonheur', effects: { argent: 9, bonheur: -4 } },
      { id: 'depense', t: 'Vous profitez, advienne que pourra', d: '+ bonheur, - argent', effects: { bonheur: 8, argent: -7 } },
      { id: 'invest', t: 'Vous tentez un petit investissement risqué', d: 'gain ou perte selon la chance', effects: { argent: 'risky', sante: -2 } },
    ],
  },

  // --- slot: depart (commun) ---
  {
    slot: 'depart',
    id: 'depart',
    title: 'Une opportunité loin de chez vous se présente.',
    options: [
      { id: 'partir', t: 'Vous tentez le grand départ', d: '+ bonheur, - complicité', effects: { bonheur: 7, complicite: -5 } },
      { id: 'rester', t: "Vous restez, la stabilité d'abord", d: '+ complicité, - bonheur', effects: { complicite: 6, bonheur: -2 } },
      { id: 'moitie', t: 'Un compromis à mi-chemin', d: 'petit effet des deux côtés', effects: { bonheur: 2, complicite: 2 } },
    ],
  },

  // --- slot: tentation — version couple ---
  {
    slot: 'tentation',
    id: 'tentation_couple',
    relationTypes: ['couple'],
    title: "Quelqu'un d'autre attire l'attention de l'un de vous.",
    options: [
      { id: 'transparence', t: 'Vous en parlez cash, sans détour', d: '+ complicité, - bonheur court terme', effects: { complicite: 7, bonheur: -3 } },
      { id: 'silence', t: 'Vous gardez ça pour vous', d: '- complicité, + santé (moins de tension apparente)', effects: { complicite: -7, sante: 2 } },
      { id: 'distance', t: 'Vous mettez volontairement de la distance avec la tentation', d: '+ complicité, - bonheur', effects: { complicite: 5, bonheur: -2 } },
    ],
  },
  // --- slot: tentation — version fratrie / amis ---
  {
    slot: 'tentation',
    id: 'tentation_tiers',
    relationTypes: ['siblings', 'friends'],
    title: 'Une nouvelle personne commence à compter énormément pour l’un de vous.',
    options: [
      { id: 'inclure', t: "Vous l'intégrez pleinement dans votre duo", d: '+ bonheur, - complicité (le duo s’élargit)', effects: { bonheur: 5, complicite: -4 } },
      { id: 'ecarter', t: 'Vous gardez vos distances avec cette personne', d: '+ complicité, - bonheur', effects: { complicite: 5, bonheur: -3 } },
      { id: 'equilibre', t: 'Vous trouvez un rythme qui laisse de la place à tout le monde', d: 'petit effet des deux côtés', effects: { bonheur: 2, complicite: 2 } },
    ],
  },

  // --- slot: engagement — version couple ---
  {
    slot: 'engagement',
    id: 'union_couple',
    relationTypes: ['couple'],
    title: 'La question de vous engager pour de bon se pose.',
    options: [
      { id: 'total', t: 'Mariage ou pacs, vous officialisez tout', d: '+ complicité, + argent (avantages fiscaux), - bonheur (pression)', effects: { complicite: 8, argent: 3, bonheur: -2 } },
      { id: 'partiel', t: 'Vous emménagez ensemble sans plus formaliser', d: '+ complicité, + bonheur', effects: { complicite: 5, bonheur: 3 } },
      { id: 'non', t: 'Vous préférez rester libres, chacun chez soi', d: '+ bonheur, - complicité', effects: { bonheur: 5, complicite: -4 } },
    ],
  },
  // --- slot: engagement — version fratrie ---
  {
    slot: 'engagement',
    id: 'heritage_famille',
    relationTypes: ['siblings'],
    title: "Un héritage ou une affaire familiale est à reprendre : qu'en faites-vous ?",
    options: [
      { id: 'reprendre', t: 'Vous la reprenez à deux', d: '+ argent, + complicité, - santé (charge de travail)', effects: { argent: 7, complicite: 4, sante: -3 } },
      { id: 'vendre', t: 'Vous vendez et partagez équitablement', d: '+ argent, - complicité', effects: { argent: 8, complicite: -3 } },
      { id: 'un_seul', t: "Un seul d'entre vous la reprend", d: 'effet inégal selon le point de vue', effects: { argent: 3, complicite: -5 } },
    ],
  },
  // --- slot: engagement — version amis ---
  {
    slot: 'engagement',
    id: 'projet_commun',
    relationTypes: ['friends'],
    title: 'Vous avez une idée de projet commun (association, petite entreprise...).',
    options: [
      { id: 'lancer', t: 'Vous vous lancez à fond', d: '+ complicité, gain ou perte financier selon la chance', effects: { complicite: 6, argent: 'risky' } },
      { id: 'a_temps_perdu', t: 'Vous le faites en parallèle de vos jobs, tranquillement', d: '+ bonheur, petit effet complicité', effects: { bonheur: 4, complicite: 2 } },
      { id: 'abandonner', t: "Vous laissez tomber l'idée", d: '+ santé (moins de stress), - complicité', effects: { sante: 4, complicite: -3 } },
    ],
  },

  // --- slot: epreuve (commun) ---
  {
    slot: 'epreuve',
    id: 'epreuve',
    title: 'Une période difficile traverse votre lien.',
    options: [
      { id: 'parler', t: 'Vous en parlez ouvertement, quitte à ce que ça pique', d: '+ complicité, - bonheur court terme', effects: { complicite: 9, bonheur: -3 } },
      { id: 'eviter', t: 'Vous évitez le sujet, le temps arrangera les choses', d: '- complicité, - santé', effects: { complicite: -6, sante: -3 } },
      { id: 'aide', t: "Vous allez chercher de l'aide extérieure", d: '+ santé, + complicité', effects: { sante: 7, complicite: 4 } },
    ],
  },

  // --- slot: grande_decision — version couple ---
  {
    slot: 'grande_decision',
    id: 'enfants',
    relationTypes: ['couple'],
    title: "La question d'avoir des enfants se pose sérieusement.",
    options: [
      { id: 'oui', t: 'Vous vous lancez', d: '+ complicité, + bonheur, - argent, - santé (fatigue)', effects: { complicite: 6, bonheur: 4, argent: -6, sante: -3 } },
      { id: 'non', t: 'Vous choisissez de ne pas en avoir', d: '+ argent, + liberté (bonheur), risque de jugement extérieur', effects: { argent: 6, bonheur: 3 } },
      { id: 'pas_encore', t: 'Vous repoussez la décision', d: 'petit effet neutre, un peu de tension', effects: { complicite: -2, bonheur: -1 } },
    ],
  },
  // --- slot: grande_decision — version fratrie ---
  {
    slot: 'grande_decision',
    id: 'parents_vieillissants',
    relationTypes: ['siblings'],
    title: 'Vos parents vieillissent et ont besoin de plus en plus d’aide.',
    options: [
      { id: 'partage', t: 'Vous vous répartissez la charge équitablement', d: '+ complicité, - santé', effects: { complicite: 7, sante: -4 } },
      { id: 'un_seul_2', t: "L'un de vous prend l'essentiel en charge", d: '- complicité, + argent (l’autre compense financièrement)', effects: { complicite: -6, argent: 3 } },
      { id: 'aide_ext', t: 'Vous faites appel à une aide extérieure', d: '- argent, + santé, + complicité', effects: { argent: -6, sante: 5, complicite: 3 } },
    ],
  },
  // --- slot: grande_decision — version amis ---
  {
    slot: 'grande_decision',
    id: 'eloignement_pro',
    relationTypes: ['friends'],
    title: 'Vos carrières respectives vous éloignent géographiquement.',
    options: [
      { id: 'maintenir', t: 'Vous vous donnez les moyens de garder le lien (appels, visites)', d: '+ complicité, - argent (déplacements)', effects: { complicite: 6, argent: -4 } },
      { id: 'laisser_filer', t: 'Vous laissez la relation s’espacer naturellement', d: '- complicité, + santé (moins d’effort)', effects: { complicite: -7, sante: 2 } },
      { id: 'redemenager', t: "L'un de vous refuse une opportunité pour rester proche", d: '- argent, + complicité', effects: { argent: -5, complicite: 6 } },
    ],
  },

  // --- slot: vieillesse (commun) ---
  {
    slot: 'vieillesse',
    id: 'vieillesse',
    title: 'Le temps a passé. Comment envisagez-vous la suite ?',
    options: [
      { id: 'proches', t: 'Vous organisez votre vie pour rester proches', d: '+ complicité, - argent', effects: { complicite: 7, argent: -3 } },
      { id: 'voyages', t: 'Vous profitez pour voyager et découvrir', d: '+ bonheur, - argent, - santé (fatigue des trajets)', effects: { bonheur: 6, argent: -4, sante: -2 } },
      { id: 'calme', t: 'Vous ralentissez et misez sur une routine paisible', d: '+ santé, + bonheur modéré', effects: { sante: 7, bonheur: 3 } },
    ],
  },

  // --- slot: bilan (commun) ---
  {
    slot: 'bilan',
    id: 'bilan',
    title: 'Le grand bilan : à quoi avez-vous donné la priorité ?',
    options: [
      { id: 'reussite', t: 'La réussite matérielle, coûte que coûte', d: '+ argent, - complicité', effects: { argent: 9, complicite: -3 } },
      { id: 'lien', t: 'Le lien entre vous, avant tout', d: '+ complicité, - argent', effects: { complicite: 9, argent: -3 } },
      { id: 'liberte', t: 'La liberté individuelle de chacun', d: '+ bonheur, + santé, - complicité', effects: { bonheur: 4, sante: 4, complicite: -4 } },
    ],
  },
];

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
function getStagesForRelation(relationType) {
  if (!RELATION_TYPES.includes(relationType)) {
    throw new Error(`Type de relation inconnu: ${relationType}`);
  }
  return SLOT_ORDER.map((slot) => {
    const candidates = ALL_STAGES.filter((s) => s.slot === slot);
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