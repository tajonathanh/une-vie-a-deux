(function () {
  'use strict';

  const socket = io();
  const SESSION_KEY = 'uvad_session';

  let currentMode = 'create';
  let currentRel = 'couple';
  let latestState = null;
  let prevStats = null; // pour détecter quelles stats viennent de bouger

  const el = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return (str || '').toString().replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function switchScreen(id) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    el(id).classList.add('active');
    window.scrollTo(0, 0);
  }

  function saveSession(session) {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }
  function loadSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }
  function clearSession() {
    localStorage.removeItem(SESSION_KEY);
  }

  function showHomeError(msg) {
    el('home-error').innerHTML = msg ? `<div class="error-banner">${escapeHtml(msg)}</div>` : '';
  }

  /* ---------------- Home screen ---------------- */
  function setMode(m) {
    currentMode = m;
    el('tab-create').classList.toggle('selected', m === 'create');
    el('tab-join').classList.toggle('selected', m === 'join');
    el('create-fields').style.display = m === 'create' ? 'block' : 'none';
    el('join-code-wrap').style.display = m === 'join' ? 'block' : 'none';
    el('home-btn').textContent = m === 'create' ? 'Créer la partie →' : 'Rejoindre →';
    showHomeError(null);
  }

  el('tab-create').addEventListener('click', () => setMode('create'));
  el('tab-join').addEventListener('click', () => setMode('join'));

  document.querySelectorAll('.rel-opt').forEach((opt) => {
    opt.addEventListener('click', () => {
      currentRel = opt.dataset.rel;
      document.querySelectorAll('.rel-opt').forEach((o) => o.classList.toggle('selected', o === opt));
    });
  });

  el('home-btn').addEventListener('click', () => {
    const name = el('input-name').value.trim();
    const btn = el('home-btn');
    showHomeError(null);
    btn.disabled = true;
    const originalText = btn.textContent;
    btn.textContent = 'Un instant…';

    const done = (res) => {
      btn.disabled = false;
      btn.textContent = originalText;
      if (!res.ok) { showHomeError(res.error); return; }
      saveSession({ code: res.code, slot: res.slot, name: name || 'Joueur 1' });
      switchScreen('screen-wait');
    };

    if (currentMode === 'create') {
      socket.emit('create_game', { name, rel: currentRel }, done);
    } else {
      const code = el('input-code').value.trim().toUpperCase();
      socket.emit('join_game', { name, code }, done);
    }
  });

  /* ---------------- Waiting room ---------------- */
  function renderWaiting(state) {
    el('wait-code').textContent = state.code;
    const rows = [state.players.me, state.players.opponent];
    el('wait-players').innerHTML = rows.map((r) => {
      const joined = !!r.name;
      return `
        <div class="p-row ${r.connected ? 'p-on' : ''}">
          <div class="p-dot ${r.connected ? 'on' : ''}"></div>
          <div class="p-name">${joined ? escapeHtml(r.name) : 'En attente…'}</div>
          ${joined ? `<div class="p-wait">${r.connected ? 'prêt' : 'déconnecté'}</div>` : '<div class="spinner"></div>'}
        </div>`;
    }).join('');
  }

  /* ---------------- Stage screen ---------------- */
  function renderStats(stats) {
    return `
      <div class="stat-pill"><div class="v">${stats.bonheur}</div><div class="l">Bonheur</div></div>
      <div class="stat-pill"><div class="v">${stats.argent}</div><div class="l">Argent</div></div>
      <div class="stat-pill"><div class="v">${stats.complicite}</div><div class="l">Complicité</div></div>
      <div class="stat-pill"><div class="v">${stats.sante}</div><div class="l">Santé</div></div>`;
  }

  // Fait clignoter (bump) uniquement les pastilles dont la valeur vient de
  // changer par rapport au rendu précédent — pas les 4 à chaque fois.
  function bumpChangedStats(stats) {
    if (prevStats) {
      const order = ['bonheur', 'argent', 'complicite', 'sante'];
      const pills = el('stats-row').children;
      order.forEach((key, i) => {
        if (prevStats[key] !== stats[key] && pills[i] && typeof bumpStat === 'function') {
          bumpStat(pills[i]);
        }
      });
    }
    prevStats = { ...stats };
  }

  function renderStage(state) {
    el('stage-age').textContent = `À ${state.lifeState.age} ans`;
    el('stats-row').innerHTML = renderStats(state.stats);
    bumpChangedStats(state.stats);

    const waitSlot = el('wait-banner-slot');
    const outcomeSlot = el('outcome-slot');

    // Un imprévu : pas de choix à faire, juste en prendre connaissance. Sa
    // narration (titre/description) peut différer d'un joueur à l'autre
    // même si le résultat, lui, est strictement le même pour les deux.
    if (state.phase === 'random_event') {
      el('stage-title').textContent = state.randomEvent.title;
      el('stage-desc').textContent = state.randomEvent.description || '';
      el('stage-type').textContent = 'Un imprévu';
      el('opt-list').innerHTML = '';
      waitSlot.innerHTML = !state.players.opponent.connected
        ? `<div class="wait-banner">⚠️ ${escapeHtml(state.players.opponent.name)} est déconnecté·e — il/elle peut reprendre en rouvrant la page.</div>`
        : '';
      outcomeSlot.innerHTML = buildRandomEventHTML(state);
      const advanceBtn = el('btn-advance');
      if (advanceBtn) advanceBtn.addEventListener('click', () => {
        advanceBtn.disabled = true;
        socket.emit('advance_stage', () => { /* le nouvel état arrive via state_update */ });
      });
      return;
    }

    el('stage-title').textContent = state.stage.title;
    el('stage-desc').textContent = state.stage.description || '';
    el('stage-type').textContent = state.stage.shared ? 'Choix du duo' : 'Choix individuel';

    let optsHtml = '';

    if (state.phase === 'choosing') {
      const myChoice = state.myChoice;
      optsHtml = state.stage.options.map((o) => {
        const selected = myChoice === o.id;
        const locked = state.phase !== 'choosing' || (myChoice && myChoice !== o.id);
        return `
          <div class="opt ${selected ? 'selected' : ''} ${locked ? 'locked' : ''}" data-id="${o.id}">
            <div class="t">${escapeHtml(o.t)}</div>
            <div class="d">${escapeHtml(o.d)}</div>
          </div>`;
      }).join('');
    }

    el('opt-list').innerHTML = optsHtml;

    if (state.phase === 'processing') {
      waitSlot.innerHTML = !state.players.opponent.connected
        ? `<div class="wait-banner">⚠️ ${escapeHtml(state.players.opponent.name)} est déconnecté·e — il/elle peut reprendre en rouvrant la page.</div>`
        : '';
      outcomeSlot.innerHTML = buildProcessingHTML(state);
      const advanceBtn = el('btn-advance');
      if (advanceBtn) advanceBtn.addEventListener('click', () => {
        advanceBtn.disabled = true;
        socket.emit('advance_stage', () => { /* le nouvel état arrive via state_update */ });
      });
    } else if (state.phase === 'outcome') {
      waitSlot.innerHTML = !state.players.opponent.connected
        ? `<div class="wait-banner">⚠️ ${escapeHtml(state.players.opponent.name)} est déconnecté·e — il/elle peut reprendre en rouvrant la page.</div>`
        : '';
      outcomeSlot.innerHTML = buildOutcomeHTML(state);
      const advanceBtn = el('btn-advance');
      if (advanceBtn) advanceBtn.addEventListener('click', () => {
        advanceBtn.disabled = true;
        socket.emit('advance_stage', () => { /* le nouvel état arrive via state_update */ });
      });
    } else if (state.myChoice) {
      waitSlot.innerHTML = `<div class="wait-banner"><div class="spinner"></div> En attente du choix de ${escapeHtml(state.players.opponent.name)}…</div>`;
      outcomeSlot.innerHTML = '';
    } else {
      waitSlot.innerHTML = !state.players.opponent.connected
        ? `<div class="wait-banner">⚠️ ${escapeHtml(state.players.opponent.name)} est déconnecté·e — il/elle peut reprendre en rouvrant la page.</div>`
        : '';
      outcomeSlot.innerHTML = '';
    }
  }

  // Tonalité de la carte : un choix individuel où les deux ont divergé se
  // scinde en deux teintes ; un même choix (ou une étape faite à deux) se
  // réunit sous un liseré doré. C'est l'élément visuel qui rend lisible la
  // mécanique centrale du jeu : deux joueurs, un seul résultat.
  function outcomeToneClass(state) {
    if (state.stage.shared) return 'converged';
    return state.outcome.same ? 'converged' : 'diverged';
  }

  function buildOutcomeHTML(state) {
    const o = state.outcome;
    const intro = state.stage.shared
      ? 'Vous avez choisi ensemble cette étape.'
      : o.same
        ? `Vous avez fait exactement le même choix, sans vous concerter : « ${escapeHtml(o.myOptionText)} ». Ce genre de coïncidence rapproche.`
        : `Toi, tu as choisi « ${escapeHtml(o.myOptionText)} », ${escapeHtml(state.players.opponent.name)} plutôt « ${escapeHtml(o.opponentOptionText)} ». Vous avez composé avec vos deux visions.`;
    const fragment = o.myOutcomeFragment
      ? `<p class="outcome-fragment">${escapeHtml(o.myOutcomeFragment)}</p>`
      : '';
    const text = state.stage.shared ? `${intro}` : intro;
    const nextLabel = o.isLast ? 'Voir le bilan final →' : 'Passer à la suite →';
    return `
      <div class="outcome-card ${outcomeToneClass(state)}">
        <div class="who">Ce que vous avez décidé</div>
        <p>${text}</p>
        ${fragment}
        <div class="outcome-delta">Statistiques ajustées.</div>
      </div>
      <button class="btn-primary" id="btn-advance">${nextLabel}</button>`;
  }

  function buildRandomEventHTML(state) {
    const o = state.randomEvent;
    const fragment = o.outcomeFragment
      ? `<p class="outcome-fragment">${escapeHtml(o.outcomeFragment)}</p>`
      : '';
    return `
      <div class="outcome-card converged">
        <div class="who">Ce qui vous arrive</div>
        <p>${escapeHtml(o.outcomeText)}${o.outcomeDetail ? ` — ${escapeHtml(o.outcomeDetail)}` : ''}</p>
        ${fragment}
        <div class="outcome-delta">Statistiques ajustées.</div>
      </div>
      <button class="btn-primary" id="btn-advance">Continuer →</button>`;
  }

  function buildProcessingHTML(state) {
    return `
      <div class="outcome-card processing-card">
        <div class="who">En attendant le verdict...</div>
        <p>${escapeHtml(state.processingJoke || 'On prépare le résultat pour vous.')}</p>
        <button class="btn-primary" id="btn-advance">Voir le résultat →</button>
      </div>`;
  }

  el('opt-list').addEventListener('click', (e) => {
    const optEl = e.target.closest('.opt');
    if (!optEl || optEl.classList.contains('locked')) return;
    if (!latestState || latestState.phase !== 'choosing' || latestState.myChoice) return;
    socket.emit('select_option', { optionId: optEl.dataset.id }, (res) => {
      if (!res.ok) console.warn(res.error);
    });
  });

  /* ---------------- Final screen ---------------- */
  function renderFinal(state) {
    el('final-date').textContent = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
    el('duo-title').textContent = `${state.players.me.name} & ${state.players.opponent.name}`;
    el('duo-sub').textContent = `Une vie vécue ${state.relLabel}`;
    el('ending-box').innerHTML = `
      <div class="t">${state.ending.icon} ${escapeHtml(state.ending.name)}</div>
      <div class="p">${escapeHtml(state.ending.desc)}</div>`;
    el('badges-row').innerHTML = (state.badges || []).map((b) => `
      <div class="badge-pill">${b.icon} ${escapeHtml(b.name)}</div>`).join('');
    el('final-stats').innerHTML = `
      <div class="fstat"><div class="v">${state.stats.bonheur}</div><div class="l">Bonheur</div></div>
      <div class="fstat"><div class="v">${state.stats.argent}</div><div class="l">Argent</div></div>
      <div class="fstat"><div class="v">${state.stats.complicite}</div><div class="l">Complicité</div></div>
      <div class="fstat"><div class="v">${state.stats.sante}</div><div class="l">Santé</div></div>`;

    renderScoreAndRanking(state);

    // Petite pluie de confettis pour marquer la fin de la vie commune.
    // Si un champ de "tonalité" est ajouté côté serveur plus tard
    // (ex: state.ending.tone === 'triste'), on pourra couper les confettis
    // pour les fins amères en changeant juste la condition ci-dessous.
    if (typeof triggerConfetti === 'function') {
      setTimeout(() => triggerConfetti(), 250);
    }
  }

  // Score chiffré + position dans le classement de toutes les parties
  // jouées sur ce serveur. C'est ce qui donne envie de relancer une partie
  // "pour faire mieux" — sans ça, le bilan n'était qu'une jolie carte à
  // regarder une fois.
  function renderScoreAndRanking(state) {
    const scoreBox = el('final-score');
    if (!scoreBox) return; // ancien index.html pas encore mis à jour

    scoreBox.innerHTML = `
      <div class="score-value">${state.score}</div>
      <div class="score-label">points</div>`;

    const rankBox = el('final-rank');
    if (rankBox && state.rankInfo) {
      const { rank, total, percentile } = state.rankInfo;
      rankBox.textContent = total > 1
        ? `#${rank} sur ${total} parties · mieux que ${percentile}% d'entre elles`
        : `Première partie enregistrée sur ce serveur !`;
    }

    const boardBox = el('final-leaderboard');
    if (boardBox && Array.isArray(state.topScores)) {
      boardBox.innerHTML = state.topScores.map((entry, i) => `
        <div class="board-row">
          <span class="board-rank">#${i + 1}</span>
          <span class="board-names">${escapeHtml((entry.names || []).join(' & ') || 'Anonymes')}</span>
          <span class="board-score">${entry.score}</span>
        </div>`).join('');
    }
  }

  el('btn-download').addEventListener('click', () => {
    html2canvas(el('share-card'), { backgroundColor: null, scale: 2 }).then((canvas) => {
      const link = document.createElement('a');
      link.download = 'notre-vie-a-deux.png';
      link.href = canvas.toDataURL('image/png');
      link.click();
    });
  });

  el('btn-replay').addEventListener('click', () => {
    clearSession();
    location.reload();
  });

  /* ---------------- Socket wiring ---------------- */
  socket.on('state_update', (state) => {
    latestState = state;
    if (state.phase === 'waiting') { renderWaiting(state); switchScreen('screen-wait'); }
    else if (state.phase === 'choosing' || state.phase === 'processing' || state.phase === 'outcome' || state.phase === 'random_event') { renderStage(state); switchScreen('screen-stage'); }
    else if (state.phase === 'finished') { renderFinal(state); switchScreen('screen-final'); }
  });

  socket.on('connect', () => {
    const session = loadSession();
    if (session) {
      socket.emit('rejoin', session, (res) => {
        if (!res.ok) clearSession();
      });
    }
  });
})();