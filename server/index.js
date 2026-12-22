'use strict';

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const { REL_LABELS, otherSlot, buildContext } = require('./gameLogic');
const store = require('./gameStore');
const { getAvailableActions } = require('./services/actions');
const { renderText, resolvePlaceholder } = require('./services/npcs');
const { publicCatalog } = require('./services/badges');
const { areConditionsMet } = require('./services/conditionChecker');
const { analyze } = require('../scripts/analyze-traces'); // pur : le CLI ne démarre que si lancé directement

const app = express();
// Images gardées 1 h. HTML, JS et CSS toujours revalidés (304 si inchangés) : leurs noms n'ont pas
// d'empreinte, donc un JS en cache avec un HTML neuf casserait la page juste après un déploiement.
app.use(express.static(path.join(__dirname, '..', 'public'), {
  maxAge: '1h',
  setHeaders: (res, file) => { if (/\.(html|js|css)$/.test(file)) res.setHeader('Cache-Control', 'no-cache'); },
}));
// Catalogue public : jamais les conditions, secrets masqués.
app.get('/api/badges', (req, res) => res.json(publicCatalog(store.getContent().badges)));
app.get('/api/stats/public', (req, res) => res.json({ lives: store.publicLives() }));

const pct = (r) => (r === null ? '–' : `${Math.round(r * 100)} %`);
const dec = (v) => (v === null ? '–' : (Math.round(v * 10) / 10).toString().replace('.', ','));
const row = (label, c) => `<tr><td>${label}</td><td>${c.started}</td><td>${c.finished}</td><td>${pct(c.completionRate)}</td><td>${dec(c.avgTurns)}</td><td>${dec(c.avgMinutes)}</td></tr>`;

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const kv = (k, v) => `<tr><th>${k}</th><td>${v}</td></tr>`;
function observationHtml(r) {
  const bands = Object.entries(r.timeByBand).map(([b, v]) => `<tr><td>${escapeHtml(b)}</td><td>${Math.round(v.ms / 1000)} s</td><td>${dec(100 * v.share)} %</td></tr>`).join('');
  const drops = Object.entries(r.dropOff).map(([t, n]) => `<tr><td>${escapeHtml(t)}</td><td>${n}</td></tr>`).join('');
  const fakes = r.fakeChoices.map((f) => `<li>${escapeHtml(f.id)} : choix ${escapeHtml(f.choice)} à ${dec(f.pct)} % (${f.n} obs)</li>`).join('');
  return `<table>${kv('Parties', r.games)}${kv('Complétion', `${dec(100 * r.completionRate)} %`)}${kv('Jamais vus', r.neverSeen.length)}</table>
<h3>Temps de décision par tranche d'âge</h3><table><tbody>${bands}</tbody></table>
<h3>Abandons par tour</h3>${drops ? `<table><tbody>${drops}</tbody></table>` : '<p>aucun</p>'}
<h3>Faux choix</h3>${fakes ? `<ul>${fakes}</ul>` : '<p>aucun</p>'}`;
}

// Page privée : 404 identique sans clé configurée ou avec une mauvaise clé (on ne révèle pas qu'elle existe).
app.get('/stats', async (req, res, next) => {
  const expected = Buffer.from(process.env.STATS_KEY || '');
  const given = Buffer.from(typeof req.query.key === 'string' ? req.query.key : '');
  if (!expected.length || given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return next(); // le 404 par défaut d'Express répond, comme pour toute route inconnue
  }
  // Lectures en parallèle : un Upstash lent sur l'une ne doit pas s'ajouter à l'autre.
  const [{ days, total }, traces] = await Promise.all([store.statsReport(30), store.readTraces(30).catch((err) => { console.error('[traces] /stats', err.message); return []; })]);
  let observation = '<p>pas encore de données</p>';
  try {
    if (traces.length) observation = observationHtml(analyze(traces, store.getContent()));
  } catch (err) {
    console.error('[traces] /stats', err.message);
  }

  res.set('Cache-Control', 'no-store').type('html').send(`<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Statistiques</title>
<style>body{font:16px system-ui,sans-serif;margin:1rem;color:#111}table{border-collapse:collapse}td,th{border:1px solid #bbb;padding:.3rem .6rem;text-align:right}td:first-child,th:first-child{text-align:left}tfoot td{font-weight:bold}</style>
</head><body><h1>Statistiques (30 derniers jours, UTC)</h1>
<table><thead><tr><th>Date</th><th>Lancées</th><th>Finies</th><th>Taux</th><th>Tours moy.</th><th>Minutes moy.</th></tr></thead>
<tbody>${days.slice().reverse().map((d) => row(d.date, d)).join('')}</tbody>
<tfoot>${row('Total (depuis le début)', total)}</tfoot></table>
<h2>Observation (30 jours)</h2>${observation}</body></html>`);
});
// Sonde de santé pour Render (healthCheckPath) et UptimeRobot.
app.get('/healthz', (req, res) => res.send('ok'));

const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 16 * 1024 }); // nos paquets font quelques centaines d'octets

// Limites anti-abus (modifiables par les tests : des bots jouent plus vite qu'un humain).
const limits = { eventsPerSecond: 20, gamesPerIp: 10 }; // 10 : une classe ou une famille partage souvent une IP
const CREATE_WINDOW_MS = 10 * 60 * 1000;
const createdByIp = new Map(); // ip -> dates de création récentes

// Sur Render, Cloudflare pose toujours cf-connecting-ip et refuse qu'un client le falsifie
// (vérifié en prod) ; x-forwarded-for, lui, garde la valeur envoyée par le client.
const clientIp = (socket) => socket.handshake.headers['cf-connecting-ip'] || socket.handshake.address;

const recentCreations = (ip, now) => (createdByIp.get(ip) || []).filter((t) => now - t < CREATE_WINDOW_MS);
function pruneCreations(now = Date.now()) {
  for (const ip of createdByIp.keys()) {
    const recent = recentCreations(ip, now);
    if (recent.length) createdByIp.set(ip, recent); else createdByIp.delete(ip);
  }
}

const ERROR_MESSAGES = {
  introuvable: 'Code de partie introuvable.',
  complet: 'Cette partie a déjà deux joueurs.',
  phase_invalide: "Action impossible dans l'état actuel de la partie.",
  option_invalide: 'Option inconnue.',
  session_invalide: 'Impossible de reprendre cette session.',
  partenaire_parti: "L'autre joueur a quitté la partie.",
  nom_manquant: 'Merci de choisir un prénom.',
  evenement_invalide: "Cet événement n'est plus d'actualité.",
  pas_d_evenement_duo: "Aucun événement à deux en cours.",
  deja_repondu: 'Réponse déjà enregistrée.',
  mort: 'Les morts ne votent plus.',
  evenements_en_attente: "Réponds d'abord à tes événements.",
  evenement_duo_en_attente: "Réponds d'abord à l'événement à deux.",
  plus_d_actions: "Plus d'actions disponibles cette année.",
  action_invalide: 'Action indisponible.',
  serveur_plein: 'Le serveur est plein, réessaie dans quelques minutes.',
  trop_rapide: 'Doucement, trop de clics.',
  trop_de_parties: 'Trop de parties créées, réessaie plus tard.',
};

function err(code) {
  return { ok: false, error: ERROR_MESSAGES[code] || 'Une erreur est survenue.' };
}

// Titre, description et options visibles par CE joueur (conditions vérifiées, textes rendus).
function renderView(view, game, slot) {
  const ctx = buildContext(game, slot);
  const r = (text) => renderText(text, game, slot);
  return {
    title: r(view.title),
    description: r(view.description),
    options: view.options.filter((o) => areConditionsMet(o.conditions, ctx)).map((o) => ({ id: o.id, t: r(o.t), d: r(o.d) })),
  };
}

// Construit l'état à envoyer à UN joueur précis : jamais le choix de l'autre
// pour l'événement duo, jamais la file d'événements de l'autre.
function serializeState(game, slot) {
  const { eventsById, jobsById, badges } = store.getContent();
  const badgesById = new Map(badges.map((b) => [b.id, b]));
  const { queue, deferred, seen, duoReveal, ...me } = game.players[slot];
  const other = game.players[otherSlot(slot)];
  const playing = !!other; // false tant que B n'a pas rejoint

  const q = queue[0];
  const currentEvent = playing && q ? { id: q.eventId, from: q.from, ...renderView(eventsById.get(q.eventId), game, slot) } : null;

  const d = game.duoEvent;
  let duoEvent = null;
  if (playing && d && me.vivant) {
    const event = eventsById.get(d.eventId);
    const view = d.perspectiveMap ? event.perspectives[d.perspectiveMap[slot]] : event;
    duoEvent = { id: d.eventId, ...renderView(view, game, slot), answered: !!d.answers[slot], otherAnswered: !!d.answers[otherSlot(slot)] };
  }

  return {
    code: game.code,
    rel: game.rel,
    relLabel: REL_LABELS[game.rel] || game.rel,
    phase: game.phase,
    turn: game.turn,
    slot,
    me: { ...me, metier: jobsById.get(me.metier)?.label ?? null },
    autre: playing ? {
      nom: other.nom, age: other.age, vivant: other.vivant, fantome: other.fantome,
      metier: jobsById.get(other.metier)?.label ?? null, argent: other.argent, prison: other.prison,
      conjoint: resolvePlaceholder('autre.conjoint', game, slot), connected: other.connected,
      parti: game.left[otherSlot(slot)],
    } : null,
    duo: playing ? buildContext(game, slot).duo : null, // dette vue de ce joueur
    currentEvent,
    duoEvent,
    duoReveal: duoReveal || null, // le sien seulement
    actions: playing && game.phase === 'playing' && !queue.length && me.actionsLeft > 0 ? getAvailableActions(store.getContent(), game, slot) : {},
    actionsLeft: me.actionsLeft,
    ready: me.ready,
    otherReady: playing && other.ready,
    ending: game.ending && {
      ...game.ending,
      // badges gagnés révélés en clair (secrets compris), sans les conditions
      badges: Object.fromEntries(Object.entries(game.ending.badges).map(([k, ids]) => [k, ids.map((id) => {
        const { icon, name, description } = badgesById.get(id) || {};
        return { id, icon, name, description };
      })])),
    },
    topScores: store.getTopScores(5),
  };
}

function broadcastState(game) {
  for (const slot of ['A', 'B']) {
    const socketId = game.sockets[slot];
    if (socketId) {
      io.to(socketId).emit('state_update', serializeState(game, slot));
    }
  }
}

function cleanName(raw) {
  return (raw || '').toString().trim().slice(0, 16);
}

// Un paquet malformé (payload null, cb absent ou pas une fonction) ne doit jamais
// faire tomber le serveur : payload toujours objet, cb toujours appelable, erreurs loguées.
function safe(handler) {
  return (payload, cb) => {
    if (typeof payload === 'function') [payload, cb] = [{}, payload];
    const reply = (res) => typeof cb === 'function' && cb(res);
    try {
      handler(payload && typeof payload === 'object' ? payload : {}, reply);
    } catch (e) {
      console.error('[socket] erreur :', e);
      reply(err());
    }
  };
}

// Intention de jeu : on retrouve la partie du socket, on applique, puis on diffuse
// l'état AVANT l'accusé de réception (le client a déjà le nouvel état quand cb arrive).
function intent(socket, apply) {
  return safe((payload, cb) => {
    const { code, slot } = socket.data;
    const game = code && store.getGame(code);
    if (!game || !slot || game.left[slot]) return cb(err('session_invalide'));
    const result = apply(game, slot, payload);
    if (result.error) return cb(err(result.error));
    broadcastState(game);
    cb({ ok: true });
  });
}

io.on('connection', (socket) => {
  // Fenêtre fixe d'une seconde par socket ; au-delà, le paquet est refusé sans être traité.
  socket.use((packet, next) => {
    const now = Date.now();
    if (!socket.data.rate || now - socket.data.rate.start >= 1000) socket.data.rate = { start: now, n: 0 };
    if (++socket.data.rate.n <= limits.eventsPerSecond) return next();
    const cb = packet.at(-1);
    if (typeof cb === 'function') cb(err('trop_rapide'));
  });

  socket.on('create_game', safe(({ name, rel }, cb) => {
    const cleanedName = cleanName(name) || 'Joueur 1';
    const validRel = ['couple', 'siblings', 'friends'].includes(rel) ? rel : 'couple';

    const now = Date.now();
    const ip = clientIp(socket);
    const recent = recentCreations(ip, now);
    if (recent.length >= limits.gamesPerIp) return cb(err('trop_de_parties'));

    const game = store.createGame(validRel, cleanedName);
    if (game.error) return cb(err(game.error));
    createdByIp.set(ip, [...recent, now]);
    store.attachSocket(game, 'A', socket.id);
    socket.join(`game:${game.code}`);
    socket.data.code = game.code;
    socket.data.slot = 'A';

    broadcastState(game);
    cb({ ok: true, code: game.code, slot: 'A', token: game.tokens.A });
  }));

  socket.on('join_game', safe(({ name, code }, cb) => {
    const cleanedName = cleanName(name);
    if (!cleanedName) return cb(err('nom_manquant'));
    const normalizedCode = (code || '').toString().trim().toUpperCase();

    const result = store.joinGame(normalizedCode, cleanedName);
    if (result.error) return cb(err(result.error));

    store.attachSocket(result.game, 'B', socket.id);
    socket.join(`game:${normalizedCode}`);
    socket.data.code = normalizedCode;
    socket.data.slot = 'B';

    broadcastState(result.game);
    cb({ ok: true, code: normalizedCode, slot: 'B', token: result.game.tokens.B });
  }));

  // Permet de reprendre une partie après un rafraîchissement de page :
  // le client garde code/slot/jeton en local et tente une reconnexion.
  socket.on('rejoin', safe(({ code, slot, token }, cb) => {
    const normalizedCode = (code || '').toString().trim().toUpperCase();
    const game = store.getGame(normalizedCode);
    if (!game || !['A', 'B'].includes(slot) || typeof token !== 'string' || game.tokens[slot] !== token || game.left[slot]) {
      return cb(err('session_invalide'));
    }
    store.attachSocket(game, slot, socket.id);
    socket.join(`game:${normalizedCode}`);
    socket.data.code = normalizedCode;
    socket.data.slot = slot;

    broadcastState(game);
    cb({ ok: true, code: normalizedCode, slot });
  }));

  socket.on('answer_event', intent(socket, (game, slot, { eventId, choiceId }) => store.answerEvent(game, slot, eventId, choiceId)));
  socket.on('answer_duo_event', intent(socket, (game, slot, { choiceId }) => store.answerDuoEvent(game, slot, choiceId)));
  // Aussi utilisé par les fantômes (menu "fantome").
  socket.on('do_action', intent(socket, (game, slot, { actionId }) => store.doAction(game, slot, actionId)));
  socket.on('ready', intent(socket, (game, slot, { turn }) => store.setReady(game, slot, turn)));
  socket.on('replay', intent(socket, (game) => store.replay(game)));

  socket.on('leave_game', intent(socket, (game, slot) => {
    const result = store.leaveGame(game, slot);
    socket.leave(`game:${game.code}`);
    socket.data.code = null;
    socket.data.slot = null;
    return result;
  }));

  socket.on('disconnect', () => {
    const { code, slot } = socket.data;
    const game = code && store.getGame(code);
    // Un ancien socket qui tombe après une reprise ne doit pas déconnecter le nouveau.
    if (!game || !slot || game.sockets[slot] !== socket.id) return;
    store.markDisconnected(game, slot);
    broadcastState(game);
  });
});

async function start(port) {
  await Promise.all([store.initLeaderboard(), store.initStats()]); // charge le classement et les compteurs distants avant d'accepter des joueurs
  setInterval(() => { store.sweepGames(); pruneCreations(); }, 5 * 60 * 1000).unref(); // unref : ne garde pas le process en vie
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => resolve({
      port: server.address().port,
      close: () => new Promise((done) => io.close(() => done())), // io.close ferme aussi le serveur http
    }));
  });
}

if (require.main === module) {
  start(process.env.PORT || 3001).then(({ port }) => {
    console.log(`Une vie à deux — serveur sur http://localhost:${port}`);
  });
  // Render envoie SIGTERM au déploiement : on laisse finir les écritures Upstash en attente.
  process.once('SIGTERM', async () => {
    await Promise.all([store.flushLeaderboard(), store.flushStats(), store.flushTraces()]);
    process.exit(0);
  });
}

module.exports = { start, limits };
