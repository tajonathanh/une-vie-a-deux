'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const store = require('../server/gameStore');
const { createLeaderboard } = require('../server/services/leaderboard');

const opt = (id, extra = {}) => ({ id, t: `Choix ${id}`, d: '', effects: {}, outcomes: null, nextEvents: [], notifyOther: null, conditions: {}, ...extra });
const ev = (id, options, extra = {}) => ({
  id, title: id, description: '', category: 'vie', target: 'solo', conditions: {}, weight: 1, repeatable: false, hasPerspectives: false,
  options, ...extra,
});
const act = (id, menu, effects, extra = {}) => ({
  id, menu, title: id, description: '', conditions: {}, outcomes: [{ weight: 1, text: `${id} fait.`, effects }], ...extra,
});
const clown = { id: 'clown', label: 'Clown', salaire: 10 };

function makeContent() {
  const events = [
    ev('d1', [opt('x', { effects: { 'duo.complicite': 10, bonheur: 5 } }), opt('y')], { target: 'duo' }),
    ev('coucou', [opt('ok')], { target: 'reaction' }),
    ev('funerailles', [opt('pleurer', { effects: { bonheur: -8 } })], { target: 'reaction', title: 'Les funérailles de {autre}' }),
  ];
  const actions = [
    act('saluer', 'activites', {}, { outcomes: [{ weight: 1, text: 'Salut.', effects: {}, notifyOther: 'coucou' }] }),
    act('sauter', 'activites', { mort: 1 }),
    act('hanter', 'fantome', { 'autre.bonheur': -5 }),
  ];
  return {
    events, eventsById: new Map(events.map((e) => [e.id, e])),
    actions, actionsById: new Map(actions.map((a) => [a.id, a])),
    jobs: [clown], jobsById: new Map([['clown', clown]]),
    traits: [{ id: 'sportif' }], deaths: [], names: { prenoms: ['Josiane'] },
    duoTitles: [
      { conditions: { 'duo.complicite': { min: 999 } }, title: 'Jamais', desc: 'non' },
      { conditions: { age: { min: 50 } }, title: 'Les vieux', desc: 'Ils ont duré.' },
      { conditions: {}, title: 'Défaut', desc: 'repli' },
    ],
    badges: [
      { id: 'tous', icon: '🎂', name: 'Tous', description: '', secret: false, conditions: {} },
      { id: 'clown', icon: '🤡', name: 'Clown', description: '', secret: true, conditions: { metier: 'clown' } },
    ],
  };
}

// Classement jetable : les tests n'écrivent jamais dans server/runtime/.
test.beforeEach(() => {
  store._setLeaderboard(createLeaderboard(path.join(os.tmpdir(), `lb-${process.pid}-${Math.random()}.json`)));
  store._setStats(require('../server/services/stats').createStats()); // compteurs en mémoire : jamais d'Upstash réel
  store._setTraces(require('../server/services/traces').createTraces()); // traces en mémoire : jamais d'Upstash réel
  store._setContent(makeContent());
});

// 0.2 : 0 solo, pas de chaos, duo tiré. 0.5 : ni chaos ni duo (aucun solo dans ce contenu).
const low = () => 0.2;
const mid = () => 0.5;

function newGame(random) {
  const game = store.createGame('friends', 'Ana', random);
  const g = store.joinGame(game.code, 'Bob', random).game;
  for (const s of ['A', 'B']) { g.players[s].age = 20; g.players[s].flags.push('frole_la_mort'); } // frayeur déjà utilisée ; menus d'actions ouverts dès 6 ans
  return g;
}

test('mid-turn death unblocks the survivor', () => {
  const game = newGame(low);
  assert.equal(game.duoEvent.eventId, 'd1');
  store.doAction(game, 'A', 'saluer', low);
  assert.deepEqual(game.players.B.queue, [{ eventId: 'coucou', from: 'A' }]);
  const bonheurB = game.players.B.bonheur;

  store.doAction(game, 'A', 'sauter', low);
  const A = game.players.A;
  assert.equal(A.vivant, false);
  assert.equal(A.ready, true);
  assert.equal(A.actionsLeft, 0);
  assert.deepEqual(A.queue, []);
  assert.ok(game.duoEvent); // B n'a pas encore répondu

  assert.deepEqual(store.answerEvent(game, 'B', 'coucou', 'ok', low), { ok: true });
  assert.deepEqual(store.answerDuoEvent(game, 'B', 'x', low), { ok: true });
  assert.equal(game.duoEvent, null);
  assert.equal(game.duo.complicite, 60); // non moyenné, ni bonus ni malus
  assert.equal(game.players.B.bonheur, Math.min(100, bonheurB + 5));
  assert.equal(game.turn, 1);
  assert.deepEqual(store.setReady(game, 'B', 1, mid), { ok: true });
  assert.equal(game.turn, 2);
  assert.deepEqual(game.players.B.queue[0], { eventId: 'funerailles', from: null });
  assert.equal(game.players.B.queue.filter((q) => q.eventId === 'funerailles').length, 1);
});

test('survivor already answered: duo resolves at once with that answer alone', () => {
  const game = newGame(low);
  store.answerDuoEvent(game, 'B', 'x', low);
  const bonheurB = game.players.B.bonheur;
  store.doAction(game, 'A', 'sauter', low);
  assert.equal(game.duoEvent, null);
  assert.equal(game.duo.complicite, 60);
  assert.equal(game.players.B.bonheur, Math.min(100, bonheurB + 5));
});

test('dead player had answered: none of their effects apply', () => {
  const game = newGame(low);
  const bonheurA = game.players.A.bonheur;
  store.answerDuoEvent(game, 'A', 'x', low);
  store.doAction(game, 'A', 'sauter', low);
  store.answerDuoEvent(game, 'B', 'y', low);
  assert.equal(game.duoEvent, null);
  assert.equal(game.duo.complicite, 50); // seul y (aucun effet) compte
  assert.equal(game.players.A.bonheur, bonheurA);
});

test('ghost gets one action then auto-ready', () => {
  const game = newGame(mid);
  store.doAction(game, 'A', 'sauter', mid);
  store.setReady(game, 'B', 1, mid);
  assert.equal(game.turn, 2);
  const A = game.players.A;
  assert.equal(A.actionsLeft, 1);
  assert.equal(A.ready, false);
  assert.deepEqual(A.queue, []);
  assert.equal(game.duoEvent, null);
  assert.deepEqual(store.doAction(game, 'A', 'saluer', mid), { error: 'action_invalide' });
  const bonheurB = game.players.B.bonheur;
  assert.deepEqual(store.doAction(game, 'A', 'hanter', mid), { ok: true });
  assert.equal(game.players.B.bonheur, Math.max(0, bonheurB - 5));
  assert.equal(A.ready, true);
  assert.deepEqual(store.doAction(game, 'A', 'hanter', mid), { error: 'plus_d_actions' });
  // Tour suivant : le fantôme peut aussi passer son tour, et pas de 2e enterrement.
  store.answerEvent(game, 'B', 'funerailles', 'pleurer', mid);
  store.setReady(game, 'B', 2, mid);
  assert.equal(game.turn, 3);
  assert.deepEqual(game.players.B.queue, []);
  assert.deepEqual(store.setReady(game, 'A', 3, mid), { ok: true });
  assert.equal(A.ready, true);
});

test('game finishes when both dead, ending has both obituaries and a duo title', () => {
  const game = newGame(mid);
  game.players.A.metier = 'clown';
  game.players.A.age = 60;
  game.players.A.moments.push('A gagné au loto');
  store.doAction(game, 'A', 'sauter', mid);
  store.doAction(game, 'B', 'sauter', mid);
  assert.equal(game.phase, 'finished');
  const e = game.ending;
  assert.equal(e.obituaries.A.nom, 'Ana');
  assert.equal(e.obituaries.A.metier, 'Clown');
  assert.equal(e.obituaries.A.age, 60);
  assert.equal(e.obituaries.A.causeMort, 'sauter');
  assert.equal(e.obituaries.A.moment, 'A gagné au loto'); // jamais la ligne « Mort : … »
  assert.equal(e.obituaries.B.moment, null);
  assert.equal(e.obituaries.B.nom, 'Bob');
  assert.equal(e.obituaries.B.metier, null);
  for (const k of ['argent', 'casier', 'enfants']) assert.equal(typeof e.obituaries.B[k], 'number');
  assert.deepEqual(e.duoTitle, { title: 'Les vieux', desc: 'Ils ont duré.' });
  assert.deepEqual(e.badges, { A: ['tous', 'clown'], B: ['tous'] });
  assert.equal(typeof e.score, 'number');
  assert.deepEqual(e.rankInfo, { rank: 1, total: 1, percentile: 100 });
  store.finishGame(game, mid); // idempotent : pas de 2e entrée au classement
  assert.equal(game.ending, e);
  assert.equal(e.rankInfo.total, 1);
});

test('offensive names are masked on the leaderboard only', () => {
  const lb = createLeaderboard(path.join(os.tmpdir(), `lb-${process.pid}-${Math.random()}.json`));
  store._setLeaderboard(lb);
  const game = store.createGame('friends', 'Connard', mid);
  const g = store.joinGame(game.code, 'Bob', mid).game;
  for (const s of ['A', 'B']) { g.players[s].age = 20; g.players[s].flags.push('frole_la_mort'); }
  store.doAction(g, 'A', 'sauter', mid);
  store.doAction(g, 'B', 'sauter', mid);
  assert.equal(g.phase, 'finished');
  const newest = lb.getTop(10)[0];
  assert.equal(newest.names[0], 'Joueur');
  assert.equal(newest.names[1], 'Bob');
  assert.equal(g.players.A.nom, 'Connard');
});

test('obituary age is the age at death', () => {
  const game = newGame(mid);
  store.doAction(game, 'A', 'sauter', mid);
  store.setReady(game, 'B', 1, mid);
  assert.equal(game.turn, 2);
  assert.ok(game.players.A.age > 20); // le fantôme a vieilli
  store.answerEvent(game, 'B', 'funerailles', 'pleurer', mid);
  store.doAction(game, 'B', 'sauter', mid);
  const { A, B } = game.ending.obituaries;
  assert.equal(A.age, 20);
  assert.equal(B.age, game.players.B.age);
  assert.notEqual(A.age, B.age);
});

test('replay resets ages and keeps names', () => {
  const game = newGame(mid);
  assert.deepEqual(store.replay(game, mid), { error: 'phase_invalide' });
  game.players.A.connected = false;
  store.doAction(game, 'A', 'sauter', mid);
  store.doAction(game, 'B', 'sauter', mid);
  const { code, sockets } = game;
  assert.deepEqual(store.replay(game, mid), { ok: true });
  assert.equal(game.phase, 'playing');
  assert.equal(game.turn, 1);
  assert.equal(game.code, code);
  assert.equal(game.sockets, sockets);
  assert.equal(game.ending, null);
  assert.equal(game.players.A.nom, 'Ana');
  assert.equal(game.players.B.nom, 'Bob');
  assert.equal(game.players.A.connected, false);
  for (const s of ['A', 'B']) {
    assert.equal(game.players[s].age, 0);
    assert.equal(game.players[s].vivant, true);
    assert.equal(game.players[s].actionsLeft, 3);
  }
  assert.equal(game.duo.complicite, 50);
});

function withD1(options, extra = {}) {
  const c = makeContent();
  c.events[0] = ev('d1', options, { target: 'duo', ...extra });
  c.eventsById = new Map(c.events.map((e) => [e.id, e]));
  store._setContent(c);
}

test('risky duo.* is rolled before averaging', () => {
  withD1([opt('x', { effects: { 'duo.complicite': 'risky' } }), opt('y', { effects: { 'duo.complicite': 10 } })]);
  const game = newGame(low);
  store.answerDuoEvent(game, 'A', 'x', low);
  store.answerDuoEvent(game, 'B', 'y', low);
  assert.equal(game.duo.complicite, 50 + 2 - 3); // (−6 + 10) / 2, choix différents
});

test('forced next duo respects seenDuo unless repeatable', () => {
  for (const repeatable of [false, true]) {
    withD1([opt('x', { nextEvents: ['d1'] })], { repeatable });
    const game = newGame(low);
    store.answerDuoEvent(game, 'A', 'x', low);
    store.answerDuoEvent(game, 'B', 'x', low);
    store.setReady(game, 'A', 1, low);
    store.setReady(game, 'B', 1, low);
    assert.equal(game.turn, 2);
    assert.equal(game.duoEvent?.eventId ?? null, repeatable ? 'd1' : null);
  }
});
