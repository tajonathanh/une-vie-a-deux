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
    if (el(id).classList.contains('active')) return;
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
      // l'ack arrive après le state_update : ne pas ré-afficher l'attente par-dessus la partie
      if (!latestState) switchScreen('screen-wait');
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
    const rows = [{ name: state.me.nom, connected: state.me.connected }, { name: state.autre && state.autre.nom, connected: state.autre && state.autre.connected }];
    rows.forEach((r) => { r.connected = !!r.connected; });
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

  /* ---------------- Year screen ---------------- */
  const MENUS = {
    activites: '🎉 Activités', travail: '🎓 École / Travail', amour: '❤️ Amour', argent: '🎰 Casino & argent',
    crime: '🚔 Crime', sante: '🏥 Santé', prison: '🔒 Prison', fantome: '👻 Fantôme',
  };
  let activeTab = null;
  const money = (n) => new Intl.NumberFormat('fr-FR').format(n) + ' €';
  const prettyJob = (m) => (m ? m.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'Sans emploi');

  // Construit un élément ; le texte passe par textContent (noms = saisie utilisateur).
  function h(tag, cls, text, attrs) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    if (attrs) Object.assign(n, attrs);
    return n;
  }

  let toastTimer;
  function toast(msg) {
    const t = el('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
  }

  // Envoie une intention ; le bouton reste désactivé jusqu'au prochain state_update.
  function send(btn, evt, payload) {
    btn.disabled = true;
    const cb = (res) => {
      if (res && res.ok) return;
      btn.disabled = false;
      toast((res && res.error) || 'Une erreur est survenue.');
    };
    if (payload === undefined) socket.emit(evt, cb); else socket.emit(evt, payload, cb);
  }

  function bar(label, value) {
    const b = h('div', 'bar');
    b.appendChild(h('span', 'bar-l', label));
    const track = h('span', 'bar-t');
    const fill = h('span', 'bar-f');
    fill.style.width = Math.max(0, Math.min(100, value)) + '%';
    track.appendChild(fill);
    b.appendChild(track);
    b.appendChild(h('span', 'bar-v', String(value)));
    return b;
  }

  const PERSO = [['bonheur', 'Bonheur'], ['sante', 'Santé'], ['intelligence', 'Intelligence'], ['apparence', 'Apparence'], ['celebrite', 'Célébrité']];
  const DUO = [['complicite', 'Complicité'], ['confiance', 'Confiance'], ['rivalite', 'Rivalité']];

  function renderHeader(state) {
    const { me, autre, duo } = state;
    el('y-name').textContent = me.nom + (me.fantome ? ' 👻' : '');
    el('y-age').textContent = `${me.age} ans`;
    el('y-money').textContent = money(me.argent);
    el('y-job').textContent = ' · ' + prettyJob(me.metier);
    el('y-prison').hidden = !(me.prison > 0);
    el('y-prison').textContent = `🔒 prison (${me.prison} an${me.prison > 1 ? 's' : ''})`;
    const stats = el('y-stats');
    stats.replaceChildren(...PERSO.map(([k, l]) => bar(l, me[k])));
    if (prevStats) PERSO.forEach(([k], i) => { if (prevStats[k] !== me[k]) bumpStat(stats.children[i]); });
    prevStats = {};
    PERSO.forEach(([k]) => { prevStats[k] = me[k]; });

    el('d-stats').replaceChildren(...DUO.map(([k, l]) => bar(l, duo[k])));
    const d = el('d-dette');
    d.hidden = !duo.dette;
    d.textContent = duo.dette > 0 ? `${autre.nom} te doit ${money(duo.dette)}` : duo.dette < 0 ? `Tu dois ${money(-duo.dette)} à ${autre.nom}` : '';
    el('d-fache').hidden = !duo.fache;
    const bits = [`${autre.nom} · ${autre.age} ans`, autre.metier || 'Sans emploi', money(autre.argent)];
    if (autre.prison > 0) bits.push('en prison 🚔');
    if (autre.fantome) bits.push('👻 fantôme');
    if (!autre.connected) bits.push('déconnecté·e');
    el('d-other').textContent = bits.join(' · ');
  }

  function choiceCard(kicker, ev, onPick) {
    const card = h('section', 'card ev-card');
    if (kicker) card.appendChild(h('div', 'ev-kicker', kicker));
    card.appendChild(h('h2', 'ev-title', ev.title));
    if (ev.description) card.appendChild(h('p', 'ev-desc', ev.description));
    const list = h('div', 'opt-list');
    ev.options.forEach((o) => {
      const b = h('button', 'opt', null, { type: 'button' });
      b.appendChild(h('span', 't', o.t));
      if (o.d) b.appendChild(h('span', 'd', o.d));
      b.addEventListener('click', () => onPick(b, o));
      list.appendChild(b);
    });
    card.appendChild(list);
    return card;
  }

  let duoInit = false;
  function renderYear(state) {
    if (!duoInit) { duoInit = true; el('duo-panel').open = window.innerWidth > 480; }
    renderHeader(state);
    const { me, autre } = state;
    const main = el('y-main');
    main.replaceChildren();

    const de = state.duoEvent;
    if (de) {
      if (de.answered) {
        const c = h('section', 'card ev-card');
        c.appendChild(h('div', 'ev-kicker', 'À deux'));
        c.appendChild(h('h2', 'ev-title', de.title));
        c.appendChild(h('p', 'wait-banner', `⏳ En attente de ${autre.nom}…`));
        main.appendChild(c);
      } else {
        main.appendChild(choiceCard('À deux', de, (b, o) => send(b, 'answer_duo_event', { choiceId: o.id })));
      }
    }
    const ce = state.currentEvent;
    if (ce) {
      main.appendChild(choiceCard(ce.from ? `De la part de ${autre.nom}` : 'Événement', ce,
        (b, o) => send(b, 'answer_event', { eventId: ce.id, choiceId: o.id })));
    }

    if (state.results && state.results.length) {
      const r = h('section', 'card results');
      r.appendChild(h('div', 'ev-kicker', 'Cette année'));
      const ul = h('ul');
      state.results.forEach((line) => ul.appendChild(h('li', null, line)));
      r.appendChild(ul);
      main.appendChild(r);
    }

    const keys = Object.keys(state.actions || {});
    if (keys.length) main.appendChild(renderMenus(state, keys));

    const pending = !!ce || !!(de && !de.answered && me.vivant);
    const btn = h('button', 'btn-primary btn-age', 'Vieillir ▶', { type: 'button' });
    if (me.ready) {
      btn.disabled = true;
      if (!state.otherReady) btn.textContent = `⏳ ${autre.nom} hésite encore…`;
    } else {
      btn.disabled = pending;
      btn.addEventListener('click', () => send(btn, 'ready', { turn: state.turn }));
    }
    main.appendChild(btn);
  }

  function renderMenus(state, keys) {
    const wrap = h('section', 'card menus');
    if (!keys.includes(activeTab)) activeTab = keys[0];
    const head = h('div', 'menus-head');
    head.appendChild(h('div', 'ev-kicker', 'Actions'));
    head.appendChild(h('span', 'actions-left', `${state.actionsLeft} action${state.actionsLeft > 1 ? 's' : ''} restante${state.actionsLeft > 1 ? 's' : ''}`));
    wrap.appendChild(head);
    const tabs = h('div', 'menu-tabs', null, { role: 'tablist' });
    keys.forEach((k) => {
      const t = h('button', 'menu-tab' + (k === activeTab ? ' selected' : ''), k === 'autre' ? `👥 ${state.autre.nom}` : MENUS[k] || k, { type: 'button' });
      t.setAttribute('role', 'tab');
      t.setAttribute('aria-selected', String(k === activeTab));
      t.addEventListener('click', () => { activeTab = k; renderYear(latestState); });
      tabs.appendChild(t);
    });
    wrap.appendChild(tabs);
    const list = h('div', 'opt-list');
    state.actions[activeTab].forEach((a) => {
      const b = h('button', 'opt', null, { type: 'button' });
      b.appendChild(h('span', 't', a.title));
      if (a.description) b.appendChild(h('span', 'd', a.description));
      b.addEventListener('click', () => send(b, 'do_action', { actionId: a.id }));
      list.appendChild(b);
    });
    wrap.appendChild(list);
    return wrap;
  }

  /* ---------------- Final screen ---------------- */
  function renderFinal(state) {
    const end = state.ending || {};
    el('final-date').textContent = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
    el('duo-title').textContent = `${state.me.nom} & ${state.autre.nom}`;
    el('duo-sub').textContent = `Une vie vécue ${state.relLabel}`;
    el('ending-box').replaceChildren(...(end.duoTitle ? [h('div', 't', end.duoTitle.title), h('div', 'p', end.duoTitle.desc)] : []));
    el('badges-row').replaceChildren();
    el('final-stats').replaceChildren(...[['bonheur', 'Bonheur'], ['argent', 'Argent'], ['sante', 'Santé'], ['intelligence', 'Intel.']].map(([k, l]) => {
      const f = h('div', 'fstat');
      f.append(h('div', 'v', String(state.me[k])), h('div', 'l', l));
      return f;
    }));
    el('final-score').replaceChildren(...(typeof end.score === 'number' ? [h('div', 'score-value', String(end.score)), h('div', 'score-label', 'points')] : []));
    el('final-rank').textContent = '';
    el('final-leaderboard').replaceChildren(...(state.topScores || []).map((e, i) => {
      const r = h('div', 'board-row');
      r.append(h('span', 'board-rank', `#${i + 1}`), h('span', 'board-names', (e.names || []).join(' & ') || 'Anonymes'), h('span', 'board-score', String(e.score)));
      return r;
    }));
    if (typeof triggerConfetti === 'function') setTimeout(() => triggerConfetti(), 250);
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
    else if (state.phase === 'playing') { renderYear(state); switchScreen('screen-year'); }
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