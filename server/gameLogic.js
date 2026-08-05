'use strict';

const { loadEvents } = require('./services/eventLoader');
const { getCompatibleEvents, getCompatibleOptions, selectWeightedOption } = require('./services/eventEngine');

/**
 * Toute la "vérité" du jeu vit ici, côté serveur.
 * Le client ne fait jamais de calcul de score : il envoie des intentions
 * ("j'ai choisi telle option") et affiche ce que le serveur lui renvoie.
 *
 * v3 : évolution d'âge réaliste (chaque étape ne "dure" pas le même temps),
 * fins prématurées quand la relation se dégrade trop (rupture / éloignement,
 * façon BitLife game over), et un système de moments marquants (drôles,
 * gênants, chanceux) construit à partir de l'historique de la partie.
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

// Slot spécial pour les événements aléatoires (server/data/random/*.json) :
// volontairement absent de SLOT_ORDER, donc jamais choisi par la timeline
// normale ni par les joueurs. Ils sont piochés à part par gameStore, avec
// une petite probabilité, entre deux étapes classiques.
const RANDOM_EVENT_SLOT = 'aleatoire';

// Nombre d'années "vécues" pendant chaque étape : l'enfance et l'adolescence
// couvrent une longue période de la vie, les étapes adultes sont plus
// rapprochées, et la vieillesse fait un grand bond avant le bilan final.
// Remplace l'ancien "+5 ans" fixe qui donnait le même rythme à "l'enfance"
// et à "la tentation", ce qui n'avait pas grand sens.
const SLOT_AGE_GAIN = {
  enfance: 8,
  adolescence: 5,
  orientation: 3,
  premier_emploi: 3,
  choc_financier: 2,
  depart: 2,
  tentation: 2,
  engagement: 3,
  epreuve: 3,
  grande_decision: 4,
  vieillesse: 20,
  bilan: 0,
};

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
    // Une variante écrite spécifiquement pour ce type de relation (ex :
    // "voyage_noces" pour les couples mariés) doit primer sur une variante
    // commune plus générique, sinon elle ne serait jamais choisie ici.
    const specific = candidates.find((s) => s.relationTypes && s.relationTypes.includes(relationType));
    if (specific) return specific;
    const common = candidates.find((s) => !s.relationTypes);
    if (!common) throw new Error(`Aucune étape pour le slot "${slot}" et la relation "${relationType}"`);
    return common;
  });
}

// -----------------------------------------------------------------------
// PERSPECTIVES
// -----------------------------------------------------------------------
// Une étape peut être vécue de façon symétrique (même titre, même
// description, même liste d'options pour les deux joueurs — le cas
// historique) ou "à perspectives" : deux mini-scènes séparées (rôles
// p1/p2), chacune avec son propre texte et ses propres options, qui se
// rejoignent ensuite dans un seul résultat (cf. computeStageOutcome).

// Retourne ce qu'un rôle donné doit voir pour une étape : sa perspective
// dédiée si l'étape en a une et qu'un rôle est fourni, sinon la version
// neutre (comportement identique à avant l'introduction des perspectives).
function getPerspectiveView(stage, role) {
  if (stage && stage.hasPerspectives && role && stage.perspectives[role]) {
    return stage.perspectives[role];
  }
  return { title: stage.title, description: stage.description, options: stage.options };
}

// Associe aléatoirement les rôles p1/p2 aux joueurs A/B pour une étape
// donnée. `null` pour les étapes sans perspectives : rien à assigner, les
// deux joueurs voient la même chose. Le tirage se refait à chaque nouvelle
// étape à perspectives (pas une fois pour toute la partie), pour qu'un
// même joueur ne soit pas systématiquement cantonné au même rôle.
function assignPerspectiveMap(stage, random = Math.random) {
  if (!stage || !stage.hasPerspectives) return null;
  return random() < 0.5 ? { A: 'p1', B: 'p2' } : { A: 'p2', B: 'p1' };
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

// Fins prématurées : la relation ne tient pas jusqu'au bilan normal. Comme
// un "game over" à la BitLife, la partie s'arrête dès que la complicité
// s'effondre — le label change selon le type de relation.
const CRASH_STAT = 'complicite';
const CRASH_THRESHOLD = 8;
const NEAR_CRASH_THRESHOLD = 20;

const CRASH_ENDINGS = {
  couple: { icon: '💔', name: 'La rupture', desc: "Vous vous êtes trop éloignés l'un de l'autre : votre histoire s'arrête ici." },
  siblings: { icon: '🥶', name: "L'éloignement", desc: 'Le lien s\'est distendu au fil du temps, jusqu\'à devenir presque silence.' },
  friends: { icon: '🥶', name: "Fin de l'amitié", desc: "Votre amitié n'a pas survécu à toutes ces divergences." },
};

function clampStat(v) {
  return Math.max(0, Math.min(100, Math.round(v)));
}

function initialStats() {
  return { bonheur: 50, argent: 50, complicite: 50, sante: 50 };
}

// Résout un effet possiblement aléatoire ("risky") en un delta concret. On
// garde aussi la trace des clés tirées au hasard, pour pouvoir les afficher
// honnêtement au joueur et les réutiliser dans les moments marquants du bilan.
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
  const riskyKeys = [];
  for (const key of Object.keys(effects)) {
    if (effects[key] === 'risky') riskyKeys.push(key);
    resolved[key] = resolveEffectValue(effects[key]);
  }
  return { resolved, riskyKeys };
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
 * Calcule le résultat d'une étape à partir des deux choix. Les deux joueurs
 * n'ont jamais à choisir la même option : s'ils divergent, les effets sont
 * mélangés (compromis) et la complicité paie un petit prix ; s'ils
 * convergent sans se concerter, la complicité grimpe.
 *
 * `perspectiveMap` (optionnel, `{ A: 'p1'|'p2', B: 'p1'|'p2' }`) indique,
 * pour une étape à perspectives, dans quel pool d'options aller chercher le
 * choix de chaque joueur — chacun choisit dans SA scène, pas dans celle de
 * l'autre. Pour une étape classique (ou si `perspectiveMap` est omis), les
 * deux pools sont les mêmes `stage.options` qu'avant : comportement inchangé.
 * Notez que pour une étape à perspectives, les identifiants d'option des
 * deux scènes appartiennent à des espaces de noms différents : `same` sera
 * donc naturellement `false` la plupart du temps, et le résultat passe par
 * la branche "compromis" ci-dessous — ce qui est le comportement voulu, il
 * n'y a pas de notion de "même choix" entre deux scènes différentes.
 *
 * Retourne les deltas appliqués (pour affichage) et les nouvelles stats.
 */
function computeStageOutcome(stage, stats, choiceIdA, choiceIdB, perspectiveMap = null) {
  const viewA = getPerspectiveView(stage, perspectiveMap && perspectiveMap.A);
  const viewB = getPerspectiveView(stage, perspectiveMap && perspectiveMap.B);
  const optionA = viewA.options.find((o) => o.id === choiceIdA);
  const optionB = viewB.options.find((o) => o.id === choiceIdB);

  const { resolved: resolvedA, riskyKeys: riskyKeysA } = resolveEffects(optionA.effects);
  const same = choiceIdA === choiceIdB;

  let appliedEffects;
  let complicityBonus = 0;
  let riskyRolls = riskyKeysA.map((key) => ({ source: same ? 'both' : 'A', key, value: resolvedA[key] }));

  if (same) {
    appliedEffects = resolvedA;
    complicityBonus = 5; // aligné sans se concerter : ça rapproche
  } else {
    const { resolved: resolvedB, riskyKeys: riskyKeysB } = resolveEffects(optionB.effects);
    appliedEffects = mergeEffects(resolvedA, resolvedB);
    complicityBonus = -3; // le compromis a un léger coût relationnel
    riskyRolls = riskyRolls.concat(riskyKeysB.map((key) => ({ source: 'B', key, value: resolvedB[key] })));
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
    riskyRolls,
    newStats,
  };
}

/**
 * Résout un événement ALÉATOIRE : contrairement à une étape normale, les
 * deux joueurs ne choisissent rien — c'est le hasard qui tranche parmi les
 * variantes possibles de l'événement (pondérées par `weight`). Le résultat
 * a la même forme que computeStageOutcome (mêmes clés utilisées par
 * computeBadges / computeHighlights), avec `kind: 'random'` pour le
 * distinguer d'un vrai choix des joueurs.
 */
function computeRandomEventOutcome(stage, stats, state, random = Math.random) {
  const compatibleOptions = getCompatibleOptions(stage.options, state);
  const pool = compatibleOptions.length ? compatibleOptions : stage.options;
  const chosen = selectWeightedOption(pool, random);

  const { resolved, riskyKeys } = resolveEffects(chosen.effects);
  const riskyRolls = riskyKeys.map((key) => ({ source: 'both', key, value: resolved[key] }));

  const newStats = { ...stats };
  for (const key of STAT_KEYS) {
    const delta = resolved[key] || 0;
    newStats[key] = clampStat(newStats[key] + delta);
  }

  return {
    stageId: stage.id,
    stageTitle: stage.title,
    stageDescription: stage.description,
    kind: 'random',
    same: true, // subi ensemble, pas un choix qui peut diverger
    optionA: chosen,
    optionB: chosen,
    chosenOption: chosen,
    appliedEffects: resolved,
    complicityBonus: 0, // pas de bonus d'alignement : ce n'est pas une décision commune
    riskyRolls,
    newStats,
  };
}

// À appeler après chaque étape : si la complicité s'effondre, la relation
// ne survit pas jusqu'au bilan et la partie se termine immédiatement sur
// une fin dédiée (différente selon couple / fratrie / amis).
function checkCrashEnding(stats, rel) {
  if (stats[CRASH_STAT] > CRASH_THRESHOLD) return null;
  return { statKey: CRASH_STAT, crashed: true, ...(CRASH_ENDINGS[rel] || CRASH_ENDINGS.couple) };
}

function computeEnding(stats) {
  let bestKey = STAT_KEYS[0];
  for (const key of STAT_KEYS) {
    if (stats[key] > stats[bestKey]) bestKey = key;
  }
  return { statKey: bestKey, crashed: false, ...ENDINGS[bestKey] };
}

// Badges calculés sur l'historique complet de la partie (pas seulement l'état final).
function computeBadges(history, finalStats) {
  const badges = [];
  // Les événements aléatoires sont subis, pas choisis : on les exclut des
  // badges qui jugent l'accord/désaccord entre les deux joueurs, sinon un
  // simple coup du sort compterait à tort comme un moment de complicité.
  const choiceHistory = history.filter((h) => h.kind !== 'random');

  if (choiceHistory.length && choiceHistory.every((h) => h.same)) {
    badges.push({ icon: '🎯', name: "Toujours d'accord", desc: 'Les mêmes choix à chaque étape, sans jamais vous concerter.' });
  }

  const disagreements = choiceHistory.filter((h) => !h.same).length;
  if (disagreements >= Math.ceil(choiceHistory.length * 0.66)) {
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

  // A frôlé la fin prématurée (complicité très basse) sans y passer.
  const complicites = history.map((h) => h.newStats.complicite);
  if (Math.min(...complicites) <= NEAR_CRASH_THRESHOLD && finalStats.complicite > NEAR_CRASH_THRESHOLD) {
    badges.push({ icon: '😅', name: 'Presque la rupture', desc: 'Vous avez frôlé la fin, avant de vous ressaisir de justesse.' });
  }

  // Moments gênants ou chanceux issus des tirages "risky".
  const allRolls = history.flatMap((h) => h.riskyRolls || []);
  if (allRolls.some((r) => r.value >= 15)) {
    badges.push({ icon: '🍀', name: 'Coup de chance', desc: "Un pari risqué s'est transformé en jolie surprise." });
  }
  if (allRolls.some((r) => r.value <= -10)) {
    badges.push({ icon: '🙈', name: 'Moment gênant', desc: "Un pari risqué a mal tourné, et ça s'est vu." });
  }

  const randomEventsCount = history.filter((h) => h.kind === 'random').length;
  if (randomEventsCount >= 3) {
    badges.push({ icon: '🎲', name: 'Enfants du hasard', desc: 'La vie ne vous a pas épargné les imprévus, et vous avez fait avec.' });
  }

  return badges;
}

// Petit "best-of" de la partie pour l'écran de bilan : quelques moments
// marquants (drôles, tendus, gênants) plutôt qu'un simple récap stat par
// stat. Chaque entrée pointe vers l'étape concernée pour donner du contexte.
function computeHighlights(history) {
  if (!history.length) return [];
  const highlights = [];
  const withStage = history.map((h) => ({ ...h, stage: ALL_STAGES.find((s) => s.id === h.stageId) }));

  // Le plus gros écart de bonheur en une seule étape.
  let biggest = null;
  for (const h of withStage) {
    const delta = h.appliedEffects.bonheur || 0;
    if (!biggest || Math.abs(delta) > Math.abs(biggest.delta)) biggest = { h, delta };
  }
  if (biggest && Math.abs(biggest.delta) >= 10) {
    highlights.push({
      icon: biggest.delta > 0 ? '🎉' : '😬',
      text: `"${biggest.h.stage ? biggest.h.stage.title : biggest.h.stageId}" : ${biggest.delta > 0 ? 'un vrai pic de bonheur.' : 'un sacré coup dur.'}`,
    });
  }

  // Un désaccord marquant, choisi au hasard parmi ceux de la partie.
  const disagreements = withStage.filter((h) => !h.same);
  if (disagreements.length) {
    const pick = disagreements[Math.floor(Math.random() * disagreements.length)];
    highlights.push({
      icon: '🔀',
      text: `"${pick.stage ? pick.stage.title : pick.stageId}" : vous n'étiez clairement pas sur la même longueur d'onde.`,
    });
  }

  // Le tirage risqué le plus extrême de la partie (bonne ou mauvaise surprise).
  const allRolls = withStage.flatMap((h) => (h.riskyRolls || []).map((r) => ({ ...r, stage: h.stage, stageId: h.stageId })));
  if (allRolls.length) {
    const extreme = allRolls.reduce((a, b) => (Math.abs(b.value) > Math.abs(a.value) ? b : a));
    highlights.push({
      icon: extreme.value >= 0 ? '🍀' : '🙈',
      text: `"${extreme.stage ? extreme.stage.title : extreme.stageId}" : un pari risqué qui a ${extreme.value >= 0 ? 'payé' : 'mal tourné'} (${extreme.value >= 0 ? '+' : ''}${extreme.value} sur ${extreme.key}).`,
    });
  }

  // L'imprévu (événement aléatoire, indépendant de vos choix) qui a le plus
  // pesé sur la partie, en positif comme en négatif.
  const randomEntries = withStage.filter((h) => h.kind === 'random');
  if (randomEntries.length) {
    const weightOf = (h) => Object.values(h.appliedEffects).reduce((sum, v) => sum + Math.abs(v), 0);
    const pick = randomEntries.reduce((a, b) => (weightOf(b) > weightOf(a) ? b : a));
    highlights.push({
      icon: '🎲',
      text: `"${pick.stage ? pick.stage.title : pick.stageId}" : un imprévu, totalement indépendant de vos choix, qui a changé la donne.`,
    });
  }

  return highlights;
}

module.exports = {
  STAT_KEYS,
  REL_LABELS,
  REL_NOUN,
  RELATION_TYPES,
  ALL_STAGES,
  SLOT_ORDER,
  SLOT_AGE_GAIN,
  RANDOM_EVENT_SLOT,
  STAGES, // rétro-compatibilité (= version "couple")
  ENDINGS,
  CRASH_ENDINGS,
  getStagesForRelation,
  getPerspectiveView,
  assignPerspectiveMap,
  initialStats,
  computeStageOutcome,
  computeRandomEventOutcome,
  checkCrashEnding,
  computeEnding,
  computeBadges,
  computeHighlights,
};