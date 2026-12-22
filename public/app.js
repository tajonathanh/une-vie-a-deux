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

  /* ---------------- Quitter ---------------- */
  // Question oui/non ; Échap vaut non. Renvoie une promesse de booléen.
  function ask(title, text, yes, no) {
    const d = el('confirm');
    if (d.open) return Promise.resolve(false);
    el('confirm-title').textContent = title;
    el('confirm-text').textContent = text;
    el('confirm-yes').textContent = yes;
    el('confirm-no').textContent = no;
    d.returnValue = 'no';
    d.showModal();
    return new Promise((resolve) => { d.addEventListener('close', () => resolve(d.returnValue === 'yes'), { once: true }); });
  }

  // Le code d'un lien déjà traité ne doit pas revenir au prochain rechargement.
  function clearInviteUrl() {
    if (location.search) history.replaceState(null, '', location.pathname);
  }

  // Oublie la partie en cours et revient à l'accueil, avec une explication si besoin.
  function goHome(msg) {
    clearSession();
    latestState = null;
    prevStats = null;
    finalKey = null;
    activeTab = null;
    inflight = false;
    stopMusic();
    if (el('confirm').open) el('confirm').close('no');
    switchScreen('screen-home');
    showHomeError(msg);
  }

  // Hors ligne, on ne peut pas prévenir le serveur : mieux vaut attendre la reconnexion.
  function leave() {
    return new Promise((resolve) => {
      if (!socket.connected) { toast('Connexion perdue, réessaie dans un instant.'); resolve(false); return; }
      socket.timeout(5000).emit('leave_game', (e, res) => {
        if (e || !res.ok) toast((res && res.error) || 'Une erreur est survenue.');
        else goHome(null);
        resolve(!e && res.ok);
      });
    });
  }

  el('btn-quit-wait').addEventListener('click', () => { clearInviteUrl(); leave(); });
  el('btn-quit-final').addEventListener('click', leave);
  el('btn-quit-year').addEventListener('click', async () => {
    const { me, autre } = latestState;
    const text = !me.vivant ? `${autre.nom} finira sa vie sans ton fantôme. Tu ne pourras pas revenir.`
      : autre.parti ? 'Tu ne pourras pas revenir dans cette vie.'
        : `La partie s'arrêtera aussi pour ${autre.nom}, et tu ne pourras pas revenir.`;
    if (await ask('Quitter la partie ?', text, 'Quitter', 'Rester')) leave();
  });

  /* ---------------- Home screen ---------------- */
  // Compteur public : la ligne reste cachée si le total est trop bas (null) ou si la requête échoue.
  fetch('/api/stats/public').then((r) => r.json()).then(({ lives }) => {
    if (!Number.isInteger(lives)) return;
    el('lives-count').textContent = `${lives.toLocaleString('fr-FR')} vies vécues`;
    el('lives-count').hidden = false;
  }).catch(() => {});

  function setMode(m) {
    currentMode = m;
    el('tab-create').classList.toggle('selected', m === 'create');
    el('tab-join').classList.toggle('selected', m === 'join');
    el('tab-create').setAttribute('aria-pressed', m === 'create');
    el('tab-join').setAttribute('aria-pressed', m === 'join');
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
      document.querySelectorAll('.rel-opt').forEach((o) => {
        o.classList.toggle('selected', o === opt);
        o.setAttribute('aria-pressed', o === opt);
      });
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
      saveSession({ code: res.code, slot: res.slot, token: res.token });
      clearInviteUrl();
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
  let inflight = false; // une intention est partie, pas encore de state_update

  // Construit un élément ; le texte passe par textContent (noms = saisie utilisateur).
  function h(tag, cls, text, attrs) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    if (attrs) Object.assign(n, attrs);
    return n;
  }

  let toastTimer;
  function toast(msg, ms = 4000) {
    const t = el('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  // Envoie une intention ; le bouton reste désactivé jusqu'au prochain state_update.
  function send(btn, evt, payload) {
    // socket.io garderait l'envoi en file et le rejouerait avant la reprise de session
    if (!socket.connected) { toast('Connexion perdue, réessaie dans un instant.'); return; }
    btn.disabled = true;
    inflight = true;
    const cb = (res) => {
      if (res && res.ok) return;
      inflight = false;
      btn.disabled = false;
      if (latestState && latestState.phase === 'playing') renderYear(latestState);
      playSound('error');
      toast((res && res.error) || 'Une erreur est survenue.');
    };
    if (payload === undefined) socket.emit(evt, cb); else socket.emit(evt, payload, cb);
  }

  function bar(label, value) {
    const b = h('div', 'bar');
    b.appendChild(h('span', 'bar-l', label));
    const track = h('span', 'bar-t');
    const fill = h('span', 'bar-f');
    value = Number(value) || 0;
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
    el('y-job').textContent = ' · ' + (me.metier || 'Sans emploi');
    el('y-prison').hidden = !(me.prison > 0);
    el('y-prison').textContent = `🔒 prison (${me.prison} an${me.prison > 1 ? 's' : ''})`;
    const stats = el('y-stats');
    stats.replaceChildren(...PERSO.map(([k, l]) => bar(l, me[k])));
    if (prevStats && typeof bumpStat === 'function') PERSO.forEach(([k], i) => { if (prevStats[k] !== me[k]) bumpStat(stats.children[i]); });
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
    if (autre.parti) bits.push('a quitté la partie');
    else if (!autre.connected) bits.push('hors ligne');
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
      b.addEventListener('click', () => { playSound('pop'); onPick(b, o); });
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

    if (me.fantome) main.appendChild(h('p', 'ghost-banner', `👻 Tu hantes désormais la vie de ${autre.nom}`));

    if (autre.parti) {
      main.appendChild(h('p', 'wait-banner', autre.vivant
        ? `${autre.nom} a quitté la partie. Elle ne peut plus avancer : tu peux la quitter aussi.`
        : `Le fantôme de ${autre.nom} a quitté la partie. Ta vie continue.`));
    }

    const dr = state.duoReveal;
    if (dr) {
      const c = h('section', 'card duo-reveal');
      c.appendChild(h('div', 'ev-kicker', 'À deux'));
      c.appendChild(h('h2', 'ev-title', dr.title));
      c.appendChild(h('p', 'dr-choice', `Toi : ${dr.mine}`));
      c.appendChild(h('p', 'dr-choice', `${autre.nom} : ${dr.other}`));
      c.appendChild(h('p', 'dr-line', dr.line));
      const sign = dr.complicite > 0 ? '+' : dr.complicite < 0 ? '−' : '';
      c.appendChild(h('div', `dr-delta ${dr.agree ? 'agree' : 'disagree'}`, `Complicité ${sign}${Math.abs(dr.complicite)}`));
      main.appendChild(c);
    }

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

    if (state.me.results && state.me.results.length) {
      const r = h('section', 'card results');
      r.appendChild(h('div', 'ev-kicker', 'Cette année'));
      const ul = h('ul');
      state.me.results.forEach((line) => ul.appendChild(h('li', null, line)));
      r.appendChild(ul);
      main.appendChild(r);
    }

    const keys = Object.keys(state.actions || {});
    if (keys.length) main.appendChild(renderMenus(state, keys));

    const pending = !!ce || !!(de && !de.answered && me.vivant);
    const btn = h('button', 'btn-primary btn-age', 'Vieillir ▶', { type: 'button' });
    if (me.ready) {
      btn.disabled = true;
      if (!state.otherReady) btn.textContent = autre.parti ? 'Partie arrêtée' : `⏳ ${autre.nom} hésite encore…`;
    } else {
      btn.disabled = pending;
      btn.addEventListener('click', () => send(btn, 'ready', { turn: state.turn }));
    }
    main.appendChild(btn);
    // un re-rendu (changement d'onglet) ne doit pas réactiver un bouton dont l'envoi est en cours
    if (inflight) main.querySelectorAll('button:not(.menu-tab)').forEach((b) => { b.disabled = true; });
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
      b.addEventListener('click', () => { playSound('pop'); send(b, 'do_action', { actionId: a.id }); });
      list.appendChild(b);
    });
    wrap.appendChild(list);
    return wrap;
  }

  /* ---------------- Badges (localStorage + catalogue) ---------------- */
  const BADGES_KEY = 'uvad-badges';
  function loadBadges() {
    try {
      const o = JSON.parse(localStorage.getItem(BADGES_KEY));
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch (e) { return {}; }
  }
  function saveBadges(o) {
    try { localStorage.setItem(BADGES_KEY, JSON.stringify(o)); } catch (e) { /* mode privé : on ignore */ }
  }
  let catalogPromise;
  function getCatalog() {
    if (!catalogPromise) {
      catalogPromise = fetch('/api/badges').then((r) => r.json()).then((a) => (Array.isArray(a) ? a : []))
        .catch(() => { catalogPromise = null; return []; });
    }
    return catalogPromise;
  }

  /* ---------------- Final screen ---------------- */
  let finalKey = null;
  let finalFresh = new Set();

  function obituaryCard(o, isMe) {
    const c = h('div', 'obit');
    c.appendChild(h('div', 'obit-name', `${o.nom} · ${o.age} ans${isMe ? ' (toi)' : ''}`));
    c.appendChild(h('div', 'obit-cause', o.causeMort || ''));
    const bits = [o.metier || 'Sans emploi', money(o.argent)];
    if (o.casier) bits.push(`casier ${o.casier}`);
    if (o.enfants) bits.push(`${o.enfants} enfant${o.enfants > 1 ? 's' : ''}`);
    c.appendChild(h('div', 'obit-bits', bits.join(' · ')));
    if (o.moment) c.appendChild(h('div', 'obit-moment', `« ${o.moment} »`));
    return c;
  }

  function renderFinal(state) {
    const end = state.ending || {};
    const slot = state.slot;
    const other = slot === 'A' ? 'B' : 'A';
    const mine = (end.badges && end.badges[slot]) || [];
    const mineIds = mine.map((b) => b.id);
    el('final-date').textContent = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
    el('duo-title').textContent = `${state.me.nom} & ${state.autre.nom}`;
    el('duo-sub').textContent = `Une vie vécue ${state.relLabel}`;
    el('ending-box').replaceChildren(...(end.duoTitle ? [h('div', 't', end.duoTitle.title), h('div', 'p', end.duoTitle.desc)] : []));
    const ob = end.obituaries || {};
    el('obits').replaceChildren(...[[slot, true], [other, false]].filter(([k]) => ob[k]).map(([k, isMe]) => obituaryCard(ob[k], isMe)));

    // "Nouveau" est calculé une seule fois par fin de partie, avant d'écrire dans le stockage
    const key = state.code + '|' + mineIds.join(',');
    if (key !== finalKey) {
      finalKey = key;
      const stored = loadBadges();
      const fresh = new Set(mineIds.filter((id) => !stored[id]));
      const date = new Date().toISOString();
      const duo = `${state.me.nom} & ${state.autre.nom}`;
      mine.forEach(({ id, icon, name, description }) => { if (fresh.has(id)) stored[id] = { date, duo, icon, name, description }; });
      if (fresh.size) saveBadges(stored);
      finalFresh = fresh;
      if (fresh.size) playSound('badge');
    }
    el('badges-row').replaceChildren(...mine.map((b) => {
      const p = h('div', 'badge-pill');
      p.appendChild(h('span', null, b.icon || '🏅'));
      p.appendChild(h('span', null, b.name || b.id));
      if (finalFresh.has(b.id)) p.appendChild(h('span', 'badge-new', '✨ Nouveau !'));
      return p;
    }));

    el('final-stats').replaceChildren(...[['bonheur', 'Bonheur'], ['argent', 'Argent'], ['sante', 'Santé'], ['intelligence', 'Intel.']].map(([k, l]) => {
      const f = h('div', 'fstat');
      f.append(h('div', 'v', String(state.me[k])), h('div', 'l', l));
      return f;
    }));
    el('final-score').replaceChildren(...(typeof end.score === 'number' ? [h('div', 'score-value', String(end.score)), h('div', 'score-label', 'points')] : []));
    el('btn-replay').hidden = state.autre.parti;
    el('final-left').hidden = !state.autre.parti;
    el('final-left').textContent = `${state.autre.nom} a quitté la partie : pour rejouer, crée-en une nouvelle.`;
    const ri = end.rankInfo;
    el('share-url').textContent = location.host;
    el('final-rank').textContent = ri ? `Rang ${ri.rank} sur ${ri.total} partie${ri.total > 1 ? 's' : ''}` : '';
    el('final-leaderboard').replaceChildren(...(state.topScores || []).map((e, i) => {
      const r = h('div', 'board-row');
      r.append(h('span', 'board-rank', `#${i + 1}`), h('span', 'board-names', (e.names || []).join(' & ') || 'Anonymes'), h('span', 'board-score', String(e.score)));
      return r;
    }));
    if (typeof triggerConfetti === 'function') setTimeout(() => triggerConfetti(), 250);
  }

  // html2canvas (37 Ko) n'est chargé qu'au clic : il bloquait l'affichage de chaque visite.
  let html2canvasLoading = null;
  function loadHtml2canvas() {
    if (!html2canvasLoading) {
      html2canvasLoading = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';
        s.integrity = 'sha384-ZZ1pncU3bQe8y31yfZdMFdSpttDoPmOZg2wguVK9almUodir1PghgT0eY7Mrty8H';
        s.crossOrigin = 'anonymous';
        s.onload = () => resolve(window.html2canvas);
        s.onerror = () => { html2canvasLoading = null; reject(new Error('html2canvas')); };
        document.head.appendChild(s);
      });
    }
    return html2canvasLoading;
  }

  el('btn-download').addEventListener('click', () => {
    loadHtml2canvas()
      .then((h2c) => h2c(el('share-card'), { backgroundColor: null, scale: 2 }))
      .then((canvas) => {
        const link = document.createElement('a');
        link.download = 'notre-vie-a-deux.png';
        link.href = canvas.toDataURL('image/png');
        link.click();
      })
      .catch(() => toast('Téléchargement impossible, réessaie.'));
  });

  el('btn-replay').addEventListener('click', (e) => { if (latestState && latestState.ending) send(e.currentTarget, 'replay'); });

  /* ---------------- Collection ---------------- */
  function openCollection() {
    switchScreen('screen-collection');
    el('collection-grid').replaceChildren(h('p', 'fine', 'Chargement…'));
    getCatalog().then(renderCollection);
  }
  function renderCollection(cat) {
    const stored = loadBadges();
    const plain = cat.filter((b) => !b.secret);
    const secrets = cat.filter((b) => b.secret);
    const n = (a) => a.filter((b) => stored[b.id]).length;
    el('collection-count').textContent = `${n(plain)} / ${plain.length} débloqués · ${n(secrets)} / ${secrets.length} secrets`;
    el('collection-grid').replaceChildren(...cat.map((b) => {
      const got = stored[b.id];
      const c = h('div', 'badge-card ' + (got ? 'got' : 'locked'));
      const rev = got && b.secret; // secret gagné : infos mémorisées à la victoire
      c.appendChild(h('div', 'bc-icon', rev ? got.icon || '🏅' : b.icon));
      c.appendChild(h('div', 'bc-name', rev ? got.name || 'Secret débloqué' : b.name));
      const txt = rev ? got.description : b.secret ? b.hint : b.description;
      if (txt) c.appendChild(h('div', 'bc-desc', txt));
      if (got && got.duo) c.appendChild(h('div', 'bc-duo', `${got.duo} · ${String(got.date || '').slice(0, 10)}`));
      return c;
    }));
  }
  el('btn-collection-home').addEventListener('click', openCollection);
  el('btn-collection-final').addEventListener('click', openCollection);
  el('btn-collection-back').addEventListener('click', () => {
    if (latestState) renderByPhase(latestState); else switchScreen('screen-home');
  });

  /* ---------------- Socket wiring ---------------- */
  function renderByPhase(state) {
    if (state.phase === 'waiting') { renderWaiting(state); switchScreen('screen-wait'); }
    else if (state.phase === 'playing') { renderYear(state); switchScreen('screen-year'); }
    else if (state.phase === 'finished') { renderFinal(state); switchScreen('screen-final'); }
  }

  socket.on('state_update', (state) => {
    // sons : comparés à l'état précédent (null au premier état, donc muet après rechargement)
    soundsFor(latestState, state).forEach(playSound);
    if (state.phase === 'playing') startMusic(); else stopMusic();
    latestState = state;
    inflight = false;
    if (state.phase === 'playing') finalKey = null;
    // la collection reste ouverte : on ne change pas d'écran
    if (el('screen-collection').classList.contains('active')) return;
    renderByPhase(state);
  });

  /* ---------------- Lien d'invitation ---------------- */
  el('btn-invite').addEventListener('click', async () => {
    if (!latestState) return;
    const url = location.origin + '/?code=' + latestState.code;
    if (navigator.share) {
      // annuler le partage (AbortError) est normal ; toute autre erreur -> copie du lien
      try { await navigator.share({ title: 'Une vie à deux', text: 'Rejoins ma partie !', url }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast('Lien copié');
    } catch (e) {
      toast(url, 10000); // copie impossible : on affiche le lien à copier à la main
    }
  });

  // code valide dans l'URL (?code=...) ou null ; même alphabet que genCode côté serveur
  function inviteCodeFromUrl() {
    const c = (new URLSearchParams(location.search).get('code') || '').replace(/\s+/g, '').toUpperCase();
    return /^[A-HJKMNP-Z2-9]{6}$/.test(c) ? c : null;
  }
  function prefillInviteCode() {
    const c = inviteCodeFromUrl();
    if (!c) return;
    setMode('join');
    el('input-code').value = c;
    el('input-name').focus();
  }

  if (!loadSession()) prefillInviteCode();

  // Lien vers une autre partie alors qu'une partie est en cours : on demande, une seule fois.
  async function offerInvite(session) {
    const code = inviteCodeFromUrl();
    if (!code || code === session.code) { clearInviteUrl(); return; }
    const over = latestState && latestState.phase === 'finished';
    const yes = over || await ask('Rejoindre une autre partie ?',
      `Tu as déjà une partie en cours. La quitter pour rejoindre la partie ${code} ?`, 'Quitter et rejoindre', 'Garder ma partie');
    if (!yes) clearInviteUrl();
    else if (await leave()) prefillInviteCode();
  }

  socket.on('disconnect', () => { el('offline').hidden = !latestState; });
  socket.on('connect', () => {
    const session = loadSession();
    if (!session) { el('offline').hidden = true; return; }
    socket.emit('rejoin', session, (res) => {
      el('offline').hidden = true;
      if (res.ok) { offerInvite(session); return; }
      if (inviteCodeFromUrl() === session.code) clearInviteUrl();
      prefillInviteCode(); // avant goHome : changer d'onglet efface le message
      goHome("Ta partie n'est plus disponible : elle a expiré ou le serveur a redémarré. Tu peux en créer une nouvelle.");
    });
  });
})();