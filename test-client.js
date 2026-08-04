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
  console.log('create_game ->', createRes);
  const code = createRes.code;

  // Cet event "choosing" (stage 0) arrive dès que B rejoint : on le capture
  // directement, on ne le réattend pas ensuite (sinon deadlock).
  const firstChoosingA = waitFor(a, 'state_update', (s) => s.phase === 'choosing');
  const joinRes = await emitAsync(b, 'join_game', { name: 'Bob', code });
  console.log('join_game ->', joinRes);
  let stateA = await firstChoosingA;

  for (let i = 0; i < 6; i++) {
    const options = stateA.stage.options;
    const outcomeA = waitFor(a, 'state_update', (s) => s.phase === 'outcome');
    const outcomeB = waitFor(b, 'state_update', (s) => s.phase === 'outcome');

    const choiceA = options[0].id;
    const choiceB = i === 5 ? options[0].id : options[1].id; // divergent sauf dernière étape

    await emitAsync(a, 'select_option', { optionId: choiceA });
    await emitAsync(b, 'select_option', { optionId: choiceB });

    const oa = await outcomeA;
    await outcomeB;
    console.log(`Étape ${i + 1} — stats:`, oa.stats, '| same:', oa.outcome.same, '| isLast:', oa.outcome.isLast);

    const isLast = oa.outcome.isLast;
    const nextEventA = waitFor(a, 'state_update', (s) => (isLast ? s.phase === 'finished' : s.phase === 'choosing'));

    // Triple appel concurrent de "avancer" (double-clic + un troisième pour
    // faire bonne mesure) : un seul doit réellement produire un effet.
    const advanceResults = await Promise.all([
      emitAsync(a, 'advance_stage'),
      emitAsync(b, 'advance_stage'),
      emitAsync(a, 'advance_stage'),
    ]);
    console.log('  advance_stage x3 (A,B,A) ->', advanceResults.map((r) => (r.ok ? 'ok' : r.error)));

    stateA = await nextEventA;
  }

  console.log('\n=== ÉTAT FINAL ===');
  console.log('stageIndex final (doit être 6, pas plus):', stateA.stageIndex);
  console.log('stats finales:', stateA.stats);
  console.log('ending:', stateA.ending);
  console.log('badges:', stateA.badges);

  a.close(); b.close();
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
