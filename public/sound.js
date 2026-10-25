/*
  sound.js — sons générés (Web Audio), aucun fichier. Doux et discrets :
  sinus/triangle, attaque >= 10 ms et relâche progressive pour éviter les clics.
*/
const SFX_VOLUME = 0.12;   // gain max d'une note d'effet
const MUSIC_VOLUME = 0.035; // l'ambiance reste bien plus basse que les effets

(function () {
  'use strict';
  const PREF_KEY = 'uvad_sound';
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const prefs = { sfxOn: true, musicOn: true };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem(PREF_KEY)) || {}); } catch (e) { /* stockage indisponible */ }
  const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) { /* ignoré */ } };

  let ctx = null;
  function audio() {
    if (!Ctx) return null;
    if (!ctx) { try { ctx = new Ctx(); } catch (e) { return null; } }
    return ctx;
  }
  // Les navigateurs bloquent l'audio avant un geste : on réveille le contexte au premier.
  // Au réveil, on relance l'ambiance si la partie en cours en attendait un geste.
  function unlock() { const c = audio(); if (c && c.state === 'suspended') c.resume().then(sync).catch(() => {}); }
  ['pointerdown', 'keydown'].forEach((e) => document.addEventListener(e, unlock, { passive: true }));

  /* ---------- Effets ---------- */
  // Une note : enveloppe attaque/relâche, freq (ou glissando freq -> to).
  function note(freq, start, dur, { type = 'sine', vol = 1, to } = {}) {
    const c = audio(); if (!c) return;
    const t = c.currentTime + start;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const peak = SFX_VOLUME * vol;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }

  const SOUNDS = {
    pop:     () => note(520, 0, 0.12, { to: 660, vol: 0.7 }),
    turn:    () => [392, 494, 587].forEach((f, i) => note(f, i * 0.11, 0.3)),
    duo:     () => { note(659, 0, 0.25, { type: 'triangle', vol: 0.7 }); note(880, 0.13, 0.3, { type: 'triangle', vol: 0.7 }); },
    partner: () => [330, 440, 554].forEach((f, i) => note(f, i * 0.09, 0.45, { type: 'triangle' })),
    death:   () => note(247, 0, 0.5, { to: 185, vol: 0.9 }),
    end:     () => [262, 330, 392, 523].forEach((f, i) => note(f, i * 0.2, i === 3 ? 0.7 : 0.4, { type: 'triangle' })),
    badge:   () => [784, 988, 1175, 1568].forEach((f, i) => note(f, i * 0.07, 0.25, { vol: 0.5 })),
    error:   () => note(180, 0, 0.18, { type: 'triangle', vol: 0.8 }),
  };

  function playSound(name) {
    if (!prefs.sfxOn || !SOUNDS[name] || !audio()) return;
    try { SOUNDS[name](); } catch (e) { /* un son raté ne doit jamais gêner le jeu */ }
  }

  /* ---------- Ambiance ---------- */
  // Accords lents (Hz) ; on change toutes les 6 s pour ne pas sentir de boucle.
  const CHORDS = [[196, 247, 294], [175, 220, 262], [165, 208, 247], [196, 262, 330]];
  let pad = null;       // { master, filter, voices, timer, idx }
  let wantMusic = false; // la partie est en cours : la musique doit jouer si les prefs le permettent

  function setChord(idx) {
    const t = ctx.currentTime;
    pad.voices.forEach((o, i) => o.frequency.setTargetAtTime(CHORDS[idx % CHORDS.length][i], t, 1.2));
  }

  function padUp() {
    const c = audio();
    if (!c || pad || document.hidden || c.state !== 'running') return; // suspendu : on attend le premier geste (unlock)
    const master = c.createGain(), filter = c.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 600;
    master.gain.setValueAtTime(0.0001, c.currentTime);
    master.gain.linearRampToValueAtTime(MUSIC_VOLUME, c.currentTime + 1);
    filter.connect(master).connect(c.destination);
    const voices = [0, 1, 2].map((i) => {
      const o = c.createOscillator();
      o.type = i === 1 ? 'triangle' : 'sine';
      o.detune.value = (i - 1) * 7; // léger désaccord = effet chorus
      o.connect(filter); o.start();
      return o;
    });
    pad = { master, voices, idx: 0, timer: null };
    setChord(0);
    pad.timer = setInterval(() => setChord(++pad.idx), 6000);
  }

  function padDown() {
    if (!pad) return;
    const p = pad; pad = null;
    clearInterval(p.timer);
    const t = ctx.currentTime;
    p.master.gain.cancelScheduledValues(t);
    p.master.gain.setValueAtTime(Math.max(p.master.gain.value, 0.0001), t);
    p.master.gain.linearRampToValueAtTime(0.0001, t + 1);
    setTimeout(() => p.voices.forEach((o) => { try { o.stop(); } catch (e) { /* déjà arrêté */ } }), 1100);
  }

  function sync() { if (wantMusic && prefs.musicOn) padUp(); else padDown(); }
  function startMusic() { wantMusic = true; sync(); }
  function stopMusic() { wantMusic = false; sync(); }
  document.addEventListener('visibilitychange', () => (document.hidden ? padDown() : sync()));

  /* ---------- Boutons ---------- */
  function control(label, onClick) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'snd-btn'; b.setAttribute('aria-label', label);
    b.addEventListener('click', () => { onClick(); savePrefs(); render(); });
    return b;
  }
  const bar = document.createElement('div');
  bar.className = 'snd-bar';
  const sfxBtn = control('Effets sonores', () => { prefs.sfxOn = !prefs.sfxOn; });
  const musBtn = control('Musique', () => { prefs.musicOn = !prefs.musicOn; sync(); });
  bar.append(sfxBtn, musBtn);
  function render() {
    sfxBtn.textContent = prefs.sfxOn ? '🔊' : '🔇';
    sfxBtn.setAttribute('aria-pressed', String(prefs.sfxOn));
    musBtn.textContent = '🎵';
    musBtn.classList.toggle('off', !prefs.musicOn);
    musBtn.setAttribute('aria-pressed', String(prefs.musicOn));
  }
  render();
  document.body.prepend(bar); // premier dans l'ordre de tabulation

  window.playSound = playSound;
  window.startMusic = startMusic;
  window.stopMusic = stopMusic;
})();
