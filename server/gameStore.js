'use strict';

const { customAlphabet } = require('nanoid');
const {
  ALL_STAGES,
  SLOT_ORDER,
  SLOT_AGE_GAIN,
  RANDOM_EVENT_SLOT,
  REL_LABELS,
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
} = require('./gameLogic');
const {
  selectEventForSlot,
  getCompatibleEventById,
  getCompatibleOptions,
  getSlotCandidates,
  selectWeightedEvent,
} = require('./services/eventEngine');
const { computeFinalScore } = require('./services/scoring');
const leaderboard = require('./services/leaderboard');

// Probabilité qu'un événement aléatoire s'invite entre deux étapes de la
// timeline normale. Volontairement modeste : un imprévu de temps en temps,
// pas à chaque étape.
const RANDOM_EVENT_CHANCE = 0.35;

// Alphabet sans caractères ambigus (pas de 0/O, 1/I) : plus fiable à se dicter à l'oral.
const genCode = customAlphabet('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 6);

const games = new Map(); // code -> game

// Banque de blagues affichées pendant le calcul du résultat. Une étape peut
// porter un `tone` optionnel ('gênant', 'drole', ...) pour piocher dans une
// banque dédiée ; sinon on retombe sur la banque générique. Les auteurs de
// contenu (server/data) peuvent donc ajouter des tons sans toucher au code.
const PROCESSING_JOKES = {
  default: [
    "On laisse vos deux choix se rencontrer dans le saladier du destin...",
    "Vos réponses sont en train de faire du covoiturage vers le grand verdict.",
    "Le destin se réchauffe, on ajoute une pincée de chaos et de tendresse.",
    "Un peu de suspense, un peu d'horoscope, bientôt le résultat !",
    "Vos choix prennent le métro, il ne reste plus qu'à attendre l'arrivée.",
  ],
  gênant: [
    "Un petit silence gênant plane... on démêle ça dans la seconde.",
    "Aïe. On rassemble les morceaux avant de vous montrer la suite.",
    "On regarde ailleurs en attendant que ça passe...",
  ],
  drole: [
    "Ça sent le fou rire, patience...",
    "On retient notre souffle (et un peu notre sérieux).",
  ],
};

function getProcessingJoke(tone) {
  const bank = (tone && PROCESSING_JOKES[tone]) || PROCESSING_JOKES.default;
  return bank[Math.floor(Math.random() * bank.length)];
}

function getEventState(game) {
  return {
    ...game.lifeState,
    ...game.stats,
    relation: game.rel,
    historiqueChoix: game.history.flatMap((outcome) => [outcome.optionA.id, outcome.optionB.id]),
  };
}

function getGameStages(game) {
  return getStagesForRelation(game.rel, getEventState(game));
}

function getCurrentStage(game) {
  return game.currentStage || null;
}

// Ce qu'un joueur donné doit voir pour l'étape en cours : sa perspective
// dédiée (title/description/options propres) si l'étape en a une, sinon la
// version neutre partagée — inchangé pour toutes les étapes classiques.
function getStageViewForSlot(game, slot) {
  const stage = getCurrentStage(game);
  if (!stage) return null;
  const role = game.perspectiveMap && game.perspectiveMap[slot];
  return getPerspectiveView(stage, role);
}

// Même idée que getStageViewForSlot, mais pour l'imprévu affiché en phase
// 'random_event' : les deux joueurs subissent le même résultat, mais la
// narration peut différer si l'événement définit des perspectives.
function getRandomEventViewForSlot(game, slot) {
  const outcome = game.lastRandomEvent;
  if (!outcome) return null;
  const stage = ALL_STAGES.find((s) => s.id === outcome.stageId);
  const role = game.perspectiveMap && game.perspectiveMap[slot];
  const view = stage ? getPerspectiveView(stage, role) : null;
  return {
    title: (view && view.title) || outcome.stageTitle,
    description: (view && view.description) || outcome.stageDescription,
  };
}

function getVisitedEventIds(game) {
  const ids = new Set(game.history.map((outcome) => outcome.stageId));
  if (game.currentStage) ids.add(game.currentStage.id);
  return ids;
}

function selectNextStage(game, consumeNextEvent = true) {
  const state = getEventState(game);
  const forcedEventId = game.nextEventId;
  const visitedIds = getVisitedEventIds(game);
  if (consumeNextEvent) {
    game.nextEventId = null;
  }

  if (forcedEventId) {
    const forcedEvent = getCompatibleEventById(ALL_STAGES, forcedEventId, game.rel, state);
    if (forcedEvent && !visitedIds.has(forcedEvent.id)) return forcedEvent;
  }

  const currentStage = game.currentStage;
  if (!currentStage) {
    const firstSlot = SLOT_ORDER[0];
    return selectEventForSlot(
      ALL_STAGES.filter((event) => event.slot === firstSlot && !visitedIds.has(event.id)),
      firstSlot,
      game.rel,
      state,
    );
  }

  const currentSlotIndex = SLOT_ORDER.indexOf(currentStage.slot);
  for (let nextIndex = currentSlotIndex + 1; nextIndex < SLOT_ORDER.length; nextIndex += 1) {
    const slot = SLOT_ORDER[nextIndex];
    const nextStage = selectEventForSlot(
      ALL_STAGES.filter((event) => event.slot === slot && !visitedIds.has(event.id)),
      slot,
      game.rel,
      state,
    );
    if (nextStage) return nextStage;
  }

  return null;
}

function hasNextStage(game) {
  return !!selectNextStage(game, false);
}

// Vrai si la partie va s'arrêter juste après l'étape en cours, que ce soit
// parce qu'il n'y a plus d'étape compatible, ou parce que la relation vient
// de craquer (fin prématurée). Utile côté serveur pour annoncer "c'est la
// dernière étape" sans dupliquer la logique de fin.
function willEndAfterCurrentStage(game) {
  if (checkCrashEnding(game.stats, game.rel)) return true;
  return !hasNextStage(game);
}

function getVisitedRandomEventIds(game) {
  return new Set(game.history.filter((h) => h.kind === 'random').map((h) => h.stageId));
}

// Tente de déclencher un événement aléatoire, indépendant des choix des
// joueurs : petite chance de survenir, parmi les événements compatibles
// avec l'état actuel de la partie (âge, type de relation...) et pas déjà
// vécus. Applique directement ses effets et l'ajoute à l'historique ;
// retourne l'issue si un événement s'est produit, sinon null.
function maybeTriggerRandomEvent(game, random = Math.random) {
  if (random() > RANDOM_EVENT_CHANCE) return null;

  const state = getEventState(game);
  const visited = getVisitedRandomEventIds(game);
  const candidates = getSlotCandidates(ALL_STAGES, RANDOM_EVENT_SLOT, game.rel, state)
    .filter((event) => !visited.has(event.id));
  if (!candidates.length) return null;

  const picked = selectWeightedEvent(candidates, random);
  if (!picked) return null;

  const outcome = computeRandomEventOutcome(picked, game.stats, state, random);
  game.stats = outcome.newStats;
  game.history.push(outcome);
  applyStateEffects(game.lifeState, outcome.chosenOption.stateEffects || {});
  // La narration affichée pendant la phase 'random_event' peut différer par
  // joueur (perspectives) même si le tirage et les effets sont identiques
  // pour tout le monde.
  game.perspectiveMap = assignPerspectiveMap(picked, random);
  return outcome;
}

function applyStateEffects(lifeState, effects) {
  for (const [key, value] of Object.entries(effects)) {
    if (key === 'traits') {
      const addedTraits = Array.isArray(value) ? value : [value];
      lifeState.traits = [...new Set([...lifeState.traits, ...addedTraits])];
      continue;
    }
    if (typeof value === 'number' && typeof lifeState[key] === 'number') {
      lifeState[key] += value;
    } else if (typeof value === 'boolean' || typeof value === 'string') {
      lifeState[key] = value;
    }
  }
}

function applyChoiceStateEffects(game, optionA, optionB) {
  const effectsA = optionA.stateEffects || {};
  const effectsB = optionB.stateEffects || {};
  const sameChoice = optionA.id === optionB.id;
  const merged = {};

  for (const key of new Set([...Object.keys(effectsA), ...Object.keys(effectsB)])) {
    const valueA = effectsA[key];
    const valueB = effectsB[key];
    if (sameChoice || valueB === undefined) merged[key] = valueA;
    else if (valueA === undefined) merged[key] = valueB;
    else if (typeof valueA === 'number' && typeof valueB === 'number') merged[key] = (valueA + valueB) / 2;
  }

  applyStateEffects(game.lifeState, merged);
}

// Combien d'années la partie doit avancer après avoir vécu l'étape donnée.
function ageGainForStage(stage) {
  if (!stage) return 0;
  return SLOT_AGE_GAIN[stage.slot] ?? 3;
}

function createGame(rel, name) {
  let code;
  do {
    code = genCode();
  } while (games.has(code));

  const game = {
    code,
    rel,
    phase: 'waiting', // waiting -> choosing -> processing -> outcome -> [random_event] -> choosing -> ... -> finished
    stageIndex: 0,
    stats: initialStats(),
    lifeState: {
      age: 8,
      stress: 25,
      intelligence: 50,
      reputation: 50,
      etudes: 'college',
      metier: null,
      mariage: false,
      enfants: 0,
      entreprise: false,
      traits: ['humour'],
    },
    players: {
      A: { name, connected: true },
      B: { name: null, connected: false },
    },
    sockets: { A: null, B: null }, // socket.id courant par slot
    pending: { A: null, B: null },
    lastOutcome: null,
    lastRandomEvent: null,
    pendingNextStage: null,
    history: [],
    ending: null,
    badges: [],
    highlights: [],
    currentStage: null,
    // { A: 'p1'|'p2', B: 'p1'|'p2' } quand l'étape (ou l'imprévu) en cours a
    // des perspectives ; sinon null, et les deux joueurs voient la même chose.
    perspectiveMap: null,
    nextEventId: null,
    processingJoke: null,
    createdAt: Date.now(),
  };
  game.currentStage = selectNextStage(game);
  game.perspectiveMap = assignPerspectiveMap(game.currentStage);
  games.set(code, game);
  return game;
}

function getGame(code) {
  return games.get(code);
}

function joinGame(code, name) {
  const game = games.get(code);
  if (!game) return { error: 'introuvable' };
  if (game.players.B.name) return { error: 'complet' };
  game.players.B = { name, connected: true };
  game.phase = 'choosing';
  return { game, slot: 'B' };
}

function attachSocket(game, slot, socketId) {
  game.sockets[slot] = socketId;
  game.players[slot].connected = true;
}

function markDisconnected(game, slot) {
  if (game.sockets[slot]) {
    game.players[slot].connected = false;
    game.sockets[slot] = null;
  }
}

// Enregistre le choix d'un joueur. Idempotent : un second appel du même
// joueur pour la même étape est ignoré (pas de changement d'avis en cours
// de route, et surtout pas de double-application d'effets).
function selectOption(game, slot, optionId) {
  if (game.phase !== 'choosing') return { error: 'phase_invalide' };
  const stage = getCurrentStage(game);
  if (!stage) return { error: 'etape_introuvable' };
  // Chacun choisit dans SA scène : un joueur ne doit jamais pouvoir valider
  // un identifiant d'option qui n'existe que dans la perspective de l'autre.
  const myView = getStageViewForSlot(game, slot);
  const validOptions = getCompatibleOptions(myView.options, getEventState(game));
  const valid = validOptions.some((o) => o.id === optionId);
  if (!valid) return { error: 'option_invalide' };
  if (game.pending[slot]) return { error: 'deja_choisi' };

  game.pending[slot] = optionId;

  const otherSlot = slot === 'A' ? 'B' : 'A';
  if (game.pending[otherSlot]) {
    // Les deux ont choisi : on calcule l'issue une seule fois, tout de suite,
    // de façon synchrone (Node est mono-thread : aucune autre requête ne
    // peut s'intercaler ici), donc pas de risque de double calcul.
    const outcome = computeStageOutcome(stage, game.stats, game.pending.A, game.pending.B, game.perspectiveMap);
    game.stats = outcome.newStats;
    game.history.push(outcome);
    applyChoiceStateEffects(game, outcome.optionA, outcome.optionB);
    const sharedNextEvent = outcome.optionA.nextEvents?.find((eventId) => outcome.optionB.nextEvents?.includes(eventId));
    game.nextEventId = sharedNextEvent || null;
    game.lastOutcome = outcome;
    game.phase = 'processing';
    game.processingJoke = getProcessingJoke(stage.tone);
    game.pending = { A: null, B: null };
  }

  return { game };
}

// Termine la partie sur l'issue donnée (fin normale ou prématurée), en
// calculant badges et highlights sur l'historique complet (étapes ET
// événements aléatoires confondus).
function finishGame(game, ending) {
  game.pending = { A: null, B: null };
  game.lastOutcome = null;
  game.lastRandomEvent = null;
  game.pendingNextStage = null;
  game.ending = ending;
  game.badges = computeBadges(game.history, game.stats);
  game.highlights = computeHighlights(game.history);
  game.score = computeFinalScore({ stats: game.stats, badges: game.badges, ending });
  // Chaque partie terminée s'ajoute au classement global, tout de suite :
  // pas de bouton "publier", pas de choix à faire, ça fait juste partie du
  // bilan — cohérent avec le reste du jeu qui ne demande jamais confirmation.
  game.rankInfo = leaderboard.addScore({
    names: [game.players.A.name, game.players.B.name].filter(Boolean),
    rel: game.rel,
    score: game.score,
    endingName: ending.name,
    age: game.lifeState.age,
  });
  game.phase = 'finished';
  return { game };
}

// Bascule effectivement vers l'étape suivante et repasse la main aux joueurs.
function proceedToStage(game, nextStage) {
  game.pending = { A: null, B: null };
  game.lastOutcome = null;
  game.lastRandomEvent = null;
  game.pendingNextStage = null;
  game.stageIndex += 1;
  game.currentStage = nextStage;
  game.perspectiveMap = assignPerspectiveMap(nextStage);
  game.phase = 'choosing';
  return { game };
}

function advanceStage(game) {
  if (game.phase === 'processing') {
    game.phase = 'outcome';
    game.processingJoke = null;
    return { game };
  }

  // Un événement aléatoire vient d'être affiché : les joueurs ont pris
  // connaissance de l'imprévu, on continue simplement vers l'étape déjà
  // sélectionnée juste avant de le déclencher.
  if (game.phase === 'random_event') {
    return proceedToStage(game, game.pendingNextStage);
  }

  if (game.phase !== 'outcome') return { error: 'phase_invalide' };

  const finishedStage = game.currentStage;
  game.lifeState.age += ageGainForStage(finishedStage);

  // La relation vient de craquer (complicité au plus bas) : fin prématurée,
  // façon "game over", avant même de regarder s'il restait des étapes ou un
  // imprévu à raconter.
  const crash = checkCrashEnding(game.stats, game.rel);
  if (crash) return finishGame(game, crash);

  const nextStage = selectNextStage(game);
  if (!nextStage) return finishGame(game, computeEnding(game.stats));

  // La partie continue : petite chance qu'un imprévu s'invite avant la
  // prochaine étape, indépendamment de ce que les joueurs choisiront.
  const randomEvent = maybeTriggerRandomEvent(game);
  if (randomEvent) {
    game.pending = { A: null, B: null };
    game.lastOutcome = null;
    game.pendingNextStage = nextStage;
    game.lastRandomEvent = randomEvent;
    game.phase = 'random_event';
    return { game };
  }

  return proceedToStage(game, nextStage);
}

function relLabel(rel) {
  return REL_LABELS[rel] || rel;
}

function getTopScores(n = 10) {
  return leaderboard.getTop(n);
}

module.exports = {
  createGame,
  getGame,
  joinGame,
  attachSocket,
  markDisconnected,
  getGameStages,
  getCurrentStage,
  getStageViewForSlot,
  getRandomEventViewForSlot,
  hasNextStage,
  willEndAfterCurrentStage,
  selectOption,
  advanceStage,
  relLabel,
  getTopScores,
};