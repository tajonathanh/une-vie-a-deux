'use strict';

const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const { REL_LABELS } = require('./gameLogic');
const store = require('./gameStore');

const PORT = process.env.PORT || 3001;

const app = express();
app.use(express.static(path.join(__dirname, '..', 'public')));

const server = http.createServer(app);
const io = new Server(server);

const ERROR_MESSAGES = {
  introuvable: 'Code de partie introuvable.',
  complet: 'Cette partie a déjà deux joueurs.',
  phase_invalide: "Action impossible dans l'état actuel de la partie.",
  etape_introuvable: 'Aucune étape compatible avec l’état actuel de la partie.',
  option_invalide: 'Option inconnue.',
  deja_choisi: 'Choix déjà enregistré pour cette étape.',
  session_invalide: 'Impossible de reprendre cette session.',
  nom_manquant: 'Merci de choisir un prénom.',
};

function err(code) {
  return { ok: false, error: ERROR_MESSAGES[code] || 'Une erreur est survenue.' };
}

// Construit l'état à envoyer à UN joueur précis : jamais le choix de
// l'adversaire tant que les deux n'ont pas choisi (on ne veut pas influencer).
function serializeState(game, slot) {
  const otherSlot = slot === 'A' ? 'B' : 'A';
  const stage = store.getCurrentStage(game);

  const base = {
    code: game.code,
    rel: game.rel,
    relLabel: REL_LABELS[game.rel] || game.rel,
    phase: game.phase,
    stageIndex: game.stageIndex,
    totalStages: store.getTotalStages(),
    stats: game.stats,
    lifeState: game.lifeState,
    players: {
      me: { name: game.players[slot].name, connected: game.players[slot].connected },
      opponent: { name: game.players[otherSlot].name, connected: game.players[otherSlot].connected },
    },
  };

  if (game.phase === 'waiting') return base;

  const publicStage = stage && {
    id: stage.id,
    title: stage.title,
    options: stage.options.map((o) => ({ id: o.id, t: o.t, d: o.d })),
  };

  if (game.phase === 'choosing') {
    return {
      ...base,
      stage: publicStage,
      myChoice: game.pending[slot],
      opponentChosen: !!game.pending[otherSlot],
    };
  }

  if (game.phase === 'outcome') {
    const o = game.lastOutcome;
    return {
      ...base,
      stage: publicStage,
      outcome: {
        same: o.same,
        myOptionText: slot === 'A' ? o.optionA.t : o.optionB.t,
        opponentOptionText: slot === 'A' ? o.optionB.t : o.optionA.t,
        isLast: game.stageIndex === store.getTotalStages() - 1,
      },
    };
  }

  if (game.phase === 'finished') {
    return {
      ...base,
      ending: game.ending,
      badges: game.badges,
    };
  }

  return base;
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

io.on('connection', (socket) => {
  socket.on('create_game', ({ name, rel } = {}, cb) => {
    const cleanedName = cleanName(name) || 'Joueur 1';
    const validRel = ['couple', 'siblings', 'friends'].includes(rel) ? rel : 'couple';

    const game = store.createGame(validRel, cleanedName);
    store.attachSocket(game, 'A', socket.id);
    socket.join(`game:${game.code}`);
    socket.data.code = game.code;
    socket.data.slot = 'A';

    cb && cb({ ok: true, code: game.code, slot: 'A' });
    broadcastState(game);
  });

  socket.on('join_game', ({ name, code } = {}, cb) => {
    const cleanedName = cleanName(name);
    if (!cleanedName) return cb && cb(err('nom_manquant'));
    const normalizedCode = (code || '').toString().trim().toUpperCase();

    const result = store.joinGame(normalizedCode, cleanedName);
    if (result.error) return cb && cb(err(result.error));

    store.attachSocket(result.game, 'B', socket.id);
    socket.join(`game:${normalizedCode}`);
    socket.data.code = normalizedCode;
    socket.data.slot = 'B';

    cb && cb({ ok: true, code: normalizedCode, slot: 'B' });
    broadcastState(result.game);
  });

  // Permet de reprendre une partie après un rafraîchissement de page :
  // le client garde code/slot/nom en local et tente une reconnexion.
  socket.on('rejoin', ({ code, slot, name } = {}, cb) => {
    const normalizedCode = (code || '').toString().trim().toUpperCase();
    const game = store.getGame(normalizedCode);
    if (!game || !['A', 'B'].includes(slot) || game.players[slot].name !== cleanName(name)) {
      return cb && cb(err('session_invalide'));
    }
    store.attachSocket(game, slot, socket.id);
    socket.join(`game:${normalizedCode}`);
    socket.data.code = normalizedCode;
    socket.data.slot = slot;

    cb && cb({ ok: true, code: normalizedCode, slot });
    broadcastState(game);
  });

  socket.on('select_option', ({ optionId } = {}, cb) => {
    const { code, slot } = socket.data;
    const game = code && store.getGame(code);
    if (!game || !slot) return cb && cb(err('session_invalide'));

    const result = store.selectOption(game, slot, optionId);
    if (result.error) return cb && cb(err(result.error));

    cb && cb({ ok: true });
    broadcastState(game);
  });

  socket.on('advance_stage', (cb) => {
    const { code } = socket.data;
    const game = code && store.getGame(code);
    if (!game) return cb && cb(err('session_invalide'));

    const result = store.advanceStage(game);
    if (result.error) return cb && cb(err(result.error)); // double-clic : no-op silencieux
    cb && cb({ ok: true });
    broadcastState(game);
  });

  socket.on('disconnect', () => {
    const { code, slot } = socket.data;
    const game = code && store.getGame(code);
    if (!game || !slot) return;
    store.markDisconnected(game, slot);
    broadcastState(game);
  });
});

server.listen(PORT, () => {
  console.log(`Une vie à deux — serveur sur http://localhost:${PORT}`);
});
