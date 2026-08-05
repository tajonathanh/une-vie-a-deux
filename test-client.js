const { io } = require('socket.io-client');

const URL = 'http://localhost:3001';

function connect() {
  return io(URL, { transports: ['websocket'] });
}
function emitAsync(socket, event, payload) {
  return new Promise((resolve) => {
    if (payload === undefined) socket.emit(event, resolve);
    else socket.emit(event, payload, resolve);
  });
}
function waitFor(socket, event, predicate) {
  return new Promise((resolve) => {
    const handler = (state) => {
      if (!predicate || predicate(state)) {
        socket.off(event, handler);
        resolve(state);
      }
    };
    socket.on(event, handler);
  });
}

async function main() {
  const a = connect();
  const b = connect();
  await Promise.all([waitFor(a, 'connect'), waitFor(b, 'connect')]);

  const createRes = await emitAsync(a, 'create_game', { name: 'Alice', rel: 'couple' });
  const code = createRes.code;

  const firstChoosingA = waitFor(a, 'state_update', (s) => s.phase === 'choosing');
  const firstChoosingB = waitFor(b, 'state_update', (s) => s.phase === 'choosing');
  await emitAsync(b, 'join_game', { name: 'Bob', code });
  let stateA = await firstChoosingA;
  let stateB = await firstChoosingB;

  let step = 0;
  let sawPerspectiveDivergence = false;
  let sawRandomEvent = false;

  while (step < 60) {
    step += 1;
    console.log(`-- step ${step} : phase=${stateA.phase}`);

    if (stateA.phase === 'choosing') {
      // Vérifie que A et B peuvent recevoir des scènes différentes (titre
      // et/ou options) sur une même étape, et que chacun ne choisit que
      // dans SA propre liste.
      if (stateA.stage.title !== stateB.stage.title) {
        sawPerspectiveDivergence = true;
        console.log(`[étape ${stateA.stage.id}] A voit: "${stateA.stage.title}" | B voit: "${stateB.stage.title}"`);
      }

      const nextA = waitFor(a, 'state_update', (s) => s.phase !== 'choosing');
      const nextB = waitFor(b, 'state_update', (s) => s.phase !== 'choosing');
      const choiceA = stateA.stage.options[0].id;
      const choiceB = stateB.stage.options[stateB.stage.options.length - 1].id;
      const rA = await emitAsync(a, 'select_option', { optionId: choiceA });
      const rB = await emitAsync(b, 'select_option', { optionId: choiceB });
      if (!rA.ok || !rB.ok) throw new Error(`select_option a échoué: ${JSON.stringify({ rA, rB })}`);
      stateA = await nextA;
      stateB = await nextB;
      continue;
    }

    if (stateA.phase === 'processing') {
      const nextA = waitFor(a, 'state_update', (s) => s.phase === 'outcome');
      const nextB = waitFor(b, 'state_update', (s) => s.phase === 'outcome');
      await emitAsync(a, 'advance_stage');
      stateA = await nextA;
      stateB = await nextB;
      continue;
    }

    if (stateA.phase === 'outcome') {
      const isLast = stateA.outcome.isLast;
      const nextA = waitFor(a, 'state_update', (s) => (isLast ? s.phase === 'finished' : s.phase === 'choosing' || s.phase === 'random_event'));
      const nextB = waitFor(b, 'state_update', (s) => (isLast ? s.phase === 'finished' : s.phase === 'choosing' || s.phase === 'random_event'));
      const results = await Promise.all([
        emitAsync(a, 'advance_stage'),
        emitAsync(b, 'advance_stage'),
        emitAsync(a, 'advance_stage'), // double-clic volontaire : doit être un no-op silencieux
      ]);
      if (results.some((r) => r.ok === false && r.error !== 'Action impossible dans l\'état actuel de la partie.')) {
        throw new Error(`advance_stage a échoué de façon inattendue: ${JSON.stringify(results)}`);
      }
      stateA = await nextA;
      stateB = await nextB;
      continue;
    }

    if (stateA.phase === 'random_event') {
      sawRandomEvent = true;
      if (stateA.randomEvent.title !== stateB.randomEvent.title) {
        console.log(`[imprévu] A voit: "${stateA.randomEvent.title}" | B voit: "${stateB.randomEvent.title}"`);
      } else {
        console.log(`[imprévu] narration identique: "${stateA.randomEvent.title}"`);
      }
      const nextA = waitFor(a, 'state_update', (s) => s.phase === 'choosing' || s.phase === 'finished');
      const nextB = waitFor(b, 'state_update', (s) => s.phase === 'choosing' || s.phase === 'finished');
      await emitAsync(a, 'advance_stage');
      stateA = await nextA;
      stateB = await nextB;
      continue;
    }

    if (stateA.phase === 'finished') break;
  }

  console.log('\n=== ÉTAT FINAL ===');
  console.log('steps:', step, '| phase:', stateA.phase);
  console.log('sawPerspectiveDivergence:', sawPerspectiveDivergence, '| sawRandomEvent:', sawRandomEvent);
  console.log('stats finales:', stateA.stats);
  console.log('ending:', stateA.ending);
  console.log('badges:', (stateA.badges || []).map((x) => x.name));

  a.close(); b.close();
  process.exit(stateA.phase === 'finished' ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });