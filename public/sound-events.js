/*
  sound-events.js — quels sons déclenche une transition d'état ?
  Pur (pas d'audio) pour pouvoir le tester sous Node.
*/
function soundsFor(prev, next) {
  // Premier état (rechargement, reconnexion) : on ne rejoue rien.
  if (!prev || !next) return [];
  const out = [];
  if (prev.phase === 'waiting' && next.phase === 'playing') out.push('partner');
  if (prev.phase === 'playing' && next.phase === 'playing' && next.turn > prev.turn) out.push('turn');
  if (next.duoEvent && (!prev.duoEvent || prev.duoEvent.id !== next.duoEvent.id)) out.push('duo');
  else if (next.duoReveal && !prev.duoReveal) out.push('duo'); // une seule fois par mise à jour
  if (prev.me && next.me && prev.me.vivant && !next.me.vivant) out.push('death');
  if (prev.phase !== 'finished' && next.phase === 'finished') out.push('end');
  return out;
}

if (typeof window !== 'undefined') window.soundsFor = soundsFor;
if (typeof module !== 'undefined') module.exports = { soundsFor };
