/*
  motion.js — petites fonctions d'appoint, à appeler depuis app.js.
  Rien ici ne touche à la logique de jeu : ce sont juste des animations
  déclenchées par des classes/éléments déjà présents dans index.html.
*/

// Confettis dans #confetti-layer (écran final, fins positives)
function triggerConfetti(count = 26) {
  const layer = document.getElementById('confetti-layer');
  if (!layer) return;
  const colors = ['#FF5D5D', '#1FA69A', '#FFD23F', '#7C6FE8'];
  layer.innerHTML = '';
  for (let i = 0; i < count; i++) {
    const el = document.createElement('div');
    el.className = 'confetti-piece';
    el.style.left = Math.random() * 100 + '%';
    el.style.background = colors[i % colors.length];
    el.style.animationDelay = (Math.random() * 0.4) + 's';
    el.style.transform = `rotate(${Math.random() * 360}deg)`;
    layer.appendChild(el);
  }
}

// Petit "bump" sur une stat qui vient de changer (ex: stat-pill argent/moral)
function bumpStat(el) {
  if (!el) return;
  el.classList.remove('bump');
  void el.offsetWidth; // relance l'animation si déjà présente
  el.classList.add('bump');
}

// Pose la bonne tonalité sur la carte de résultat :
//   setOutcomeTone(card, 'diverged')  -> les 2 joueurs ont choisi différemment
//   setOutcomeTone(card, 'converged') -> même choix des 2 côtés
//   setOutcomeTone(card, null)        -> neutre
function setOutcomeTone(cardEl, tone) {
  if (!cardEl) return;
  cardEl.classList.remove('diverged', 'converged');
  if (tone) cardEl.classList.add(tone);
}