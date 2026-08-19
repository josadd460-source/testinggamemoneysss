// Unit tests (money conservation, no negative stacks) + full end-to-end HTTP simulation.
// Run: node test.js
const assert = require('assert');
const http = require('http');
const { GAMES, GAMES_BY_ID } = require('./games');

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL: ' + msg); }
}

// ---------------- Unit tests: every game, many random scenarios ----------------
function randPlayers(n) {
  const players = {};
  for (let i = 0; i < n; i++) {
    const id = 'p' + i;
    players[id] = { id, name: 'Player' + i, stack: 200 + Math.floor(Math.random() * 2000), connected: true };
  }
  return players;
}

function randEntryFor(gameDef, playerId, players) {
  const stack = players[playerId].stack;
  if (gameDef.inputType === 'number') {
    const max = typeof gameDef.numberMax === 'number' ? gameDef.numberMax : stack;
    return Math.round(Math.random() * max);
  } else if (gameDef.inputType === 'choiceAndAmount') {
    const nChoices = (gameDef.id === 'crowdCall') ? 4 : (gameDef.id === 'horseBetting' ? 4 : (gameDef.id === 'weatherBetting' ? 4 : (gameDef.id === 'diceDuel' ? 3 : (gameDef.id === 'luckyWheel' ? 6 : (gameDef.id === 'oddOrEven' ? 2 : 2)))));
    const amount = Math.random() < 0.15 ? 0 : Math.round(Math.random() * Math.min(stack, 300));
    return { choice: Math.floor(Math.random() * nChoices), amount };
  } else if (gameDef.inputType === 'guessAndAmount') {
    const amount = Math.random() < 0.15 ? 0 : Math.round(Math.random() * Math.min(stack, 300));
    return { guess: gameDef.guessMin + Math.floor(Math.random() * (gameDef.guessMax - gameDef.guessMin + 1)), amount };
  }
  return 0;
}

console.log('--- Unit tests: money math for all 10 games ---');
for (const gameDef of GAMES) {
  const ITER = 300;
  let minPlayerCount = gameDef.minPlayers || 2;
  for (let iter = 0; iter < ITER; iter++) {
    let n = minPlayerCount + Math.floor(Math.random() * 5);
    if (gameDef.evenPlayersOnly && n % 2 !== 0) n += 1;
    n = Math.max(n, gameDef.minPlayers || 2);
    const players = randPlayers(n);
    const { public: pub, secret } = gameDef.buildRound(players);
    const entries = {};
    for (const id of Object.keys(players)) entries[id] = randEntryFor(gameDef, id, players);

    const isFinal = iter % 5 === 0; // exercise the finale jackpot-bonus branch sometimes
    const jackpotBefore = isFinal ? Math.round(Math.random() * 500) : 0;
    const result = gameDef.resolve(entries, players, secret, isFinal, jackpotBefore);

    // No player should ever be told to lose more than they had.
    for (const id of Object.keys(players)) {
      const delta = result.deltas[id] || 0;
      if (delta < 0) {
        check(-delta <= players[id].stack + 0.01, `${gameDef.id}: player ${id} loses ${-delta} but only has ${players[id].stack} (iter ${iter})`);
      }
    }

    // NOTE: these games are intentionally NOT zero-sum across players ("win what you bet" means
    // a winner's stack grows by their own bet amount, funded by the house, not by other players).
    // Only losers' forfeited bets feed the jackpot. So instead of an aggregate conservation check,
    // verify jackpot bounds plus exact per-entry win/lose math.
    if (!isFinal) {
      check((result.jackpotDelta || 0) >= -0.02, `${gameDef.id}: non-final round jackpotDelta went negative (${result.jackpotDelta}) with no bonus to pay out (iter ${iter})`);
    } else {
      // Final round: the jackpot bonus payout must never drain more than was actually available,
      // and (the bug this guards against) must never be silently deducted when nobody won it.
      check((result.jackpotDelta || 0) >= -jackpotBefore - 0.05, `${gameDef.id}: final round jackpotDelta ${result.jackpotDelta} drains more than available jackpot ${jackpotBefore} (iter ${iter})`);
    }

    if (!['secondPlace', 'mysteryItem', 'trustOrBetray'].includes(gameDef.id)) {
      // Generic "choiceAndAmount" / "guessAndAmount" win-what-you-bet games.
      for (const id of Object.keys(entries)) {
        const raw = entries[id];
        const amount = (raw && typeof raw === 'object') ? (raw.amount || 0) : 0;
        const role = result.entryMeta[id] && result.entryMeta[id].role;
        const delta = result.deltas[id] || 0;
        if (amount === 0) {
          check(Math.abs(delta) < 0.02, `${gameDef.id}: sat-out player ${id} should have delta 0, got ${delta} (iter ${iter})`);
        } else if (role === 'lose') {
          check(Math.abs(delta + amount) < 0.02, `${gameDef.id}: loser ${id} delta ${delta} should be exactly -amount (${-amount}) (iter ${iter})`);
        } else if (role === 'win') {
          check(delta >= amount - 0.02, `${gameDef.id}: winner ${id} delta ${delta} should be at least their bet amount ${amount} (iter ${iter})`);
          check(delta <= amount * 5 + jackpotBefore + 1, `${gameDef.id}: winner ${id} delta ${delta} implausibly large for amount ${amount}, jackpotBefore ${jackpotBefore} (iter ${iter})`);

          // Payout-rebalance checks: Horse Betting always pays 3x profit on a win; Dice Duel
          // pays 3x profit specifically on the rare "Seven" outcome (index 1), 1x otherwise;
          // Weather Watch scales by rarity (Clear 1x, Rain 1.5x, Snow 2.5x, Tornado 5x).
          // Isolate the jackpot-bonus share by only asserting the tight multiplier on non-final
          // rounds (where bonusShare is always 0), same pattern the mysteryItem branch uses below.
          if (!isFinal) {
            if (gameDef.id === 'horseBetting') {
              check(Math.abs(delta - amount * 3) < 0.02, `horseBetting: winner ${id} delta ${delta} should be exactly 3x their bet ${amount} (=${amount * 3}) (iter ${iter})`);
            } else if (gameDef.id === 'diceDuel') {
              const roleLabel = result.entryMeta[id] && result.entryMeta[id].roleLabel;
              const isSeven = /Seven/i.test(roleLabel || '');
              const expectedMult = isSeven ? 3 : 1;
              check(Math.abs(delta - amount * expectedMult) < 0.02, `diceDuel: winner ${id} delta ${delta} should be exactly ${expectedMult}x their bet ${amount} (=${amount * expectedMult}) for ${isSeven ? 'a Seven' : 'a Low/High'} win (iter ${iter})`);
            } else if (gameDef.id === 'weatherBetting') {
              const WEATHER_MULT = { Clear: 1, Rain: 1.5, Snow: 2.5, Tornado: 5 };
              const label = (result.entryMeta[id] && result.entryMeta[id].label) || '';
              const mLabel = label.match(/Picked [^\s]+ (\w+),/);
              const pickedName = mLabel ? mLabel[1] : null;
              const expectedMult = pickedName && WEATHER_MULT[pickedName] != null ? WEATHER_MULT[pickedName] : null;
              if (expectedMult != null) {
                check(Math.abs(delta - amount * expectedMult) < 0.02, `weatherBetting: winner ${id} delta ${delta} should be exactly ${expectedMult}x their bet ${amount} (=${amount * expectedMult}) for ${pickedName} (iter ${iter})`);
              }
            }
          }
        }
      }
    } else if (gameDef.id === 'mysteryItem') {
      for (const id of Object.keys(entries)) {
        const bid = Math.max(0, entries[id]);
        const role = result.entryMeta[id] && result.entryMeta[id].role;
        const delta = result.deltas[id] || 0;
        if (role === 'lose') check(Math.abs(delta + bid) < 0.02, `mysteryItem: loser ${id} delta ${delta} should be exactly -bid (${-bid}) (iter ${iter})`);
        if (role === 'win') {
          check(delta >= bid - 0.02, `mysteryItem: winner ${id} delta ${delta} should be at least their bid ${bid} (iter ${iter})`);
          check(delta <= bid + jackpotBefore + 1, `mysteryItem: winner ${id} delta ${delta} implausibly large for bid ${bid} (iter ${iter})`);
        }
      }
    } else if (gameDef.id === 'trustOrBetray') {
      for (const id of Object.keys(entries)) {
        const role = result.entryMeta[id] && result.entryMeta[id].role;
        const delta = result.deltas[id] || 0;
        if (role === 'neutral') check(Math.abs(delta) < 0.02, `trustOrBetray: neutral (sat out) player ${id} should have delta 0, got ${delta} (iter ${iter})`);
        if (role === 'lose') check(delta <= 0.02, `trustOrBetray: loser ${id} should have non-positive delta, got ${delta} (iter ${iter})`);
        if (role === 'win') check(delta >= -0.02, `trustOrBetray: winner ${id} should have non-negative delta, got ${delta} (iter ${iter})`);
      }
    }

    // entryMeta should exist for every player that has a delta
    for (const id of Object.keys(result.deltas)) {
      check(result.entryMeta && (id in result.entryMeta), `${gameDef.id}: missing entryMeta for ${id} (iter ${iter})`);
    }
  }
  console.log(`  ${gameDef.id}: ${ITER} iterations OK`);
}

// Weather Watch: confirm it's excluded from finaleEligible (per explicit requirement -- must never be round 6)
check(!GAMES_BY_ID.weatherBetting.finaleEligible, 'weatherBetting must NOT be finaleEligible (would stack the finale 4x on its own Tornado 5x)');

// pickGameSequence-equivalent check: re-derive the logic locally against games.js exports to confirm round 6 is always finaleEligible and never weatherBetting.
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function pickGameSequence(playerCount) {
  const eligible = GAMES.filter((g) => (!g.minPlayers || playerCount >= g.minPlayers) && (!g.evenPlayersOnly || playerCount % 2 === 0));
  const finaleCandidates = eligible.filter((g) => g.finaleEligible);
  const finalGame = finaleCandidates[Math.floor(Math.random() * finaleCandidates.length)];
  const restPool = eligible.filter((g) => g.id !== finalGame.id);
  const first5 = shuffle(restPool).slice(0, 5);
  return [...first5.map((g) => g.id), finalGame.id];
}
console.log('--- pickGameSequence checks ---');
for (const n of [2, 3, 4, 5, 6, 7, 8]) {
  for (let i = 0; i < 100; i++) {
    const seq = pickGameSequence(n);
    check(seq.length === 6, `pickGameSequence(${n}) should return 6 games, got ${seq.length}`);
    check(new Set(seq).size === seq.length, `pickGameSequence(${n}) has duplicate games: ${seq}`);
    check(GAMES_BY_ID[seq[5]].finaleEligible, `pickGameSequence(${n}) round 6 game ${seq[5]} is not finaleEligible`);
    check(seq[5] !== 'weatherBetting', `pickGameSequence(${n}) picked weatherBetting for round 6 (forbidden)`);
    if (n < 4) check(!seq.includes('secondPlace'), `pickGameSequence(${n}) included secondPlace despite minPlayers 4`);
    if (n % 2 !== 0) check(!seq.includes('trustOrBetray'), `pickGameSequence(${n}) included trustOrBetray with odd player count`);
  }
}
console.log('  OK across player counts 2-8, 100 iterations each');

if (failures) {
  console.error(`\n${failures} unit test failure(s). Aborting before E2E run.`);
  process.exit(1);
}
console.log('\nAll unit tests passed.\n');

// ---------------- End-to-end HTTP simulation ----------------
console.log('--- End-to-end simulation ---');

function startServer() {
  return new Promise((resolve) => {
    delete require.cache[require.resolve('./server.js')];
    process.env.PORT = 0; // ephemeral port
    const mod = require('./server.js');
    // server.js calls listen() itself; grab the underlying http server via a hack:
    // we instead just re-implement a tiny wait since server.js doesn't export the server.
    setTimeout(resolve, 300);
  });
}

// server.js doesn't export its http.Server or chosen port, so spawn it as a child process instead.
const { spawn } = require('child_process');

async function run() {
  const PORT = 3900 + Math.floor(Math.random() * 500);
  const child = spawn('node', ['server.js'], { cwd: __dirname, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverLog = '';
  child.stdout.on('data', (d) => { serverLog += d.toString(); });
  child.stderr.on('data', (d) => { serverLog += d.toString(); });

  await new Promise((res, rej) => {
    const start = Date.now();
    (function poll() {
      http.get(`http://localhost:${PORT}/`, (r) => { r.resume(); res(); })
        .on('error', () => {
          if (Date.now() - start > 5000) return rej(new Error('server did not start: ' + serverLog));
          setTimeout(poll, 100);
        });
    })();
  });

  function call(path, method, body) {
    return new Promise((resolve, reject) => {
      const data = body ? JSON.stringify(body) : null;
      const req = http.request(`http://localhost:${PORT}${path}`, {
        method, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
      }, (res) => {
        let raw = '';
        res.on('data', (c) => raw += c);
        res.on('end', () => { try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('bad json: ' + raw)); } });
      });
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
  }

  try {
    // 1. Create a public room with 8 players, 30s talk time, cap 8.
    const host = await call('/api/create', 'POST', { name: 'HostPlayer', isPublic: true, maxPlayers: 8, talkSeconds: 30 });
    check(host.ok, 'create room should succeed: ' + JSON.stringify(host));
    const code = host.code;

    // 2. Public room list should show it.
    const listed = await call('/api/publicRooms', 'GET');
    check(listed.ok && listed.rooms.some((r) => r.code === code), 'created public room should appear in /api/publicRooms');

    // 2b. Lobby lineup should be pre-built and visible before the match starts.
    let hostState = await call(`/api/state?code=${code}&playerId=${host.playerId}`, 'GET');
    check(Array.isArray(hostState.room.lineup) && hostState.room.lineup.length === 6, 'lobby room.lineup should have 6 slots');
    check(hostState.room.lineup.every((s, i) => s.round === i + 1), 'lineup slots should be numbered rounds 1-6 in order');
    check(hostState.room.lineup[5].isFinale === true, 'lineup slot 6 should be flagged isFinale');
    check(hostState.room.lineup.slice(0, 5).every((s) => s.isFinale === false), 'lineup slots 1-5 should not be flagged isFinale');
    check(hostState.room.lineup[5].gameId !== 'weatherBetting', 'lineup finale slot must never be weatherBetting');
    check(new Set(hostState.room.lineup.map((s) => s.gameId)).size === 6, 'lineup should have 6 distinct games, got: ' + hostState.room.lineup.map((s) => s.gameId).join(','));
    check(Array.isArray(hostState.room.swapOptions), 'lobby room.swapOptions should be an array while in lobby');

    // 2c. Solo practice bots -- only available while exactly 1 real player is in the room.
    const addBot1 = await call('/api/addBot', 'POST', { code, playerId: host.playerId });
    check(addBot1.ok, 'addBot should succeed when solo: ' + JSON.stringify(addBot1));
    hostState = await call(`/api/state?code=${code}&playerId=${host.playerId}`, 'GET');
    check(hostState.room.players.some((p) => p.isBot === true), 'a bot should appear in room.players after addBot');
    check(hostState.room.players.length === 2, 'room should have 2 players (1 real + 1 bot) after addBot');

    const addBot2 = await call('/api/addBot', 'POST', { code, playerId: host.playerId });
    check(addBot2.ok, 'a second addBot should still succeed while still solo (real count unaffected by existing bots)');
    hostState = await call(`/api/state?code=${code}&playerId=${host.playerId}`, 'GET');
    check(hostState.room.players.filter((p) => p.isBot).length === 2, 'room should have 2 bots after a second addBot');

    // 2d. Host-only swap for rounds 1-5.
    const swapOptionsBefore = hostState.room.swapOptions;
    check(swapOptionsBefore.length > 0, 'swapOptions should offer at least one alternate game to swap in');
    const swapTarget = swapOptionsBefore[0];
    const swapRes = await call('/api/swapGame', 'POST', { code, playerId: host.playerId, slotIndex: 0, newGameId: swapTarget.id });
    check(swapRes.ok, 'host swapping round-1 game should succeed: ' + JSON.stringify(swapRes));
    hostState = await call(`/api/state?code=${code}&playerId=${host.playerId}`, 'GET');
    check(hostState.room.lineup[0].gameId === swapTarget.id, `round-1 lineup slot should now be ${swapTarget.id}, got ${hostState.room.lineup[0].gameId}`);
    check(hostState.room.lineup[0].locked === true, 'a manually swapped slot should be marked locked');

    const swapFinaleAttempt = await call('/api/swapGame', 'POST', { code, playerId: host.playerId, slotIndex: 5, newGameId: swapTarget.id });
    check(swapFinaleAttempt.ok === false, 'swapping the finale slot (index 5) should be rejected');

    // 3. Join 5 more players (total 6, even count -> trustOrBetray eligible; >=4 -> secondPlace eligible).
    // Joining a second real player should immediately clear out the solo practice bots.
    const players = [{ id: host.playerId, name: 'HostPlayer' }];
    for (let i = 0; i < 5; i++) {
      const j = await call('/api/join', 'POST', { name: 'Guest' + i, code });
      check(j.ok, `join #${i} should succeed: ` + JSON.stringify(j));
      players.push({ id: j.playerId, name: 'Guest' + i });
    }

    // 3b. The 2 solo-practice bots should have been cleared out the moment a second real player joined.
    const afterJoinState = await call(`/api/state?code=${code}&playerId=${host.playerId}`, 'GET');
    check(!afterJoinState.room.players.some((p) => p.isBot), 'practice bots should be cleared once a second real player joins');
    check(afterJoinState.room.players.length === players.length, `room should have exactly ${players.length} (real) players after bots were cleared, got ${afterJoinState.room.players.length}`);

    // 3c. Bots should no longer be addable now that there's more than 1 real player.
    const addBotTooLate = await call('/api/addBot', 'POST', { code, playerId: host.playerId });
    check(addBotTooLate.ok === false, 'addBot should be rejected once more than 1 real player is in the room');

    // 4. Profanity filter check on name.
    const badName = await call('/api/join', 'POST', { name: 'total fag idiot', code });
    check(badName.ok === false, 'banned-word name should be rejected');

    // 5. Kick check (lobby only): host kicks nobody real, invalid target rejected.
    const badKick = await call('/api/kick', 'POST', { code, playerId: host.playerId, targetId: 'not-a-real-id' });
    check(badKick.ok === false, 'kicking an invalid player id should fail');

    // 6. Non-host cannot start.
    const badStart = await call('/api/start', 'POST', { code, playerId: players[1].id });
    check(badStart.ok === false, 'non-host starting the match should fail');

    // 7. Chat works and filters bad words.
    const chatOk = await call('/api/chat', 'POST', { code, playerId: host.playerId, message: 'good luck everyone!' });
    check(chatOk.ok, 'normal chat message should succeed');
    const chatBad = await call('/api/chat', 'POST', { code, playerId: host.playerId, message: 'you are a cunt' });
    check(chatBad.ok === false, 'slur in chat should be rejected');

    // 8. Host starts the match.
    const started = await call('/api/start', 'POST', { code, playerId: host.playerId });
    check(started.ok, 'host starting match should succeed: ' + JSON.stringify(started));

    let state = await call(`/api/state?code=${code}&playerId=${host.playerId}`, 'GET');
    check(state.ok && state.room.state === 'talk', 'after start, room should be in talk phase, got ' + (state.room && state.room.state));
    check(state.room.round === 1, 'round should be 1 after start');
    check(state.room.numRounds === 6, 'numRounds should be 6');

    const seenGames = [];
    let finalRoundSeen = false;

    // Real clients poll /api/state roughly every 900ms, which is what keeps a player's
    // "connected" flag alive server-side (the stale sweep marks anyone idle >12s as away).
    // Simulate that heartbeat for every player so nobody spuriously drops during a wait.
    async function heartbeatAll() {
      await Promise.all(players.map((p) => call(`/api/state?code=${code}&playerId=${p.id}`, 'GET').catch(() => null)));
    }
    async function waitUntilState(predicate, maxMs, heartbeatEveryMs) {
      const start = Date.now();
      let s = await call(`/api/state?code=${code}&playerId=${host.playerId}`, 'GET');
      while (!predicate(s.room) && Date.now() - start < maxMs) {
        await heartbeatAll();
        await new Promise((r) => setTimeout(r, heartbeatEveryMs));
        s = await call(`/api/state?code=${code}&playerId=${host.playerId}`, 'GET');
      }
      return s;
    }

    // Drive through all 6 rounds.
    for (let round = 1; round <= 6; round++) {
      state = await call(`/api/state?code=${code}&playerId=${host.playerId}`, 'GET');
      check(state.ok, `state fetch ok for round ${round}`);
      const gameId = state.room.game && state.room.game.id;
      check(!!gameId, `round ${round} should have an active game`);
      seenGames.push(gameId);
      if (round === 1) check(gameId === swapTarget.id, `round 1 should be the manually-swapped game ${swapTarget.id}, got ${gameId}`);
      if (state.room.isFinalRound) finalRoundSeen = true;
      if (round === 6) check(state.room.isFinalRound, 'round 6 should be flagged isFinalRound');
      if (round === 6) check(GAMES_BY_ID[gameId].finaleEligible, 'round 6 game must be finaleEligible');
      check(gameId !== 'weatherBetting' || round !== 6, 'weatherBetting must never be round 6');

      // Wait for bidding phase to open (talk timer), heartbeating everyone the whole time.
      state = await waitUntilState((r) => r.state === 'bidding', 65000, 2500);
      check(state.room.state === 'bidding', `round ${round} should reach bidding state, got ${state.room.state}`);

      const gameDef = GAMES_BY_ID[state.room.game.id];
      // All players submit.
      for (const p of players) {
        let body = { code, playerId: p.id };
        if (gameDef.inputType === 'number') {
          body.amount = 25 + Math.floor(Math.random() * 50);
        } else if (gameDef.inputType === 'choiceAndAmount') {
          const nChoices = (state.room.game.public && state.room.game.public.choices) ? state.room.game.public.choices.length : 2;
          body.choice = Math.floor(Math.random() * nChoices);
          body.amount = 10 + Math.floor(Math.random() * 40);
        } else if (gameDef.inputType === 'guessAndAmount') {
          body.guess = gameDef.guessMin + Math.floor(Math.random() * (gameDef.guessMax - gameDef.guessMin + 1));
          body.amount = 10 + Math.floor(Math.random() * 40);
        }
        const sub = await call('/api/submit', 'POST', body);
        check(sub.ok, `submit for ${p.name} round ${round} (${gameDef.id}) should succeed: ` + JSON.stringify(sub));
      }

      // Resolution should be near-immediate once all bids are in, but allow a short grace
      // window for the connectivity sweep to catch up if it hasn't ticked yet.
      state = await waitUntilState((r) => r.state === 'reveal', 6000, 500);
      check(state.room.state === 'reveal', `round ${round} should auto-resolve to reveal once all bids in, got ${state.room.state}`);
      check(state.room.history.length === round, `history should have ${round} entries, has ${state.room.history.length}`);

      // No player stack should ever go negative.
      for (const p of state.room.players) {
        check(p.stack >= 0, `player ${p.name} has negative stack ${p.stack} after round ${round}`);
      }

      const cont = await call('/api/continue', 'POST', { code, playerId: host.playerId });
      check(cont.ok, `continue after round ${round} should succeed`);
    }

    check(finalRoundSeen, 'should have seen isFinalRound true at some point');
    check(new Set(seenGames).size === 6, `all 6 rounds should use distinct games, got: ${seenGames.join(',')}`);

    state = await call(`/api/state?code=${code}&playerId=${host.playerId}`, 'GET');
    check(state.room.state === 'finished', 'room should be finished after 6 rounds, got ' + state.room.state);

    // 9. Play Again -- same room/code, same players, back to lobby, stacks reset.
    const again = await call('/api/playAgain', 'POST', { code, playerId: host.playerId });
    check(again.ok, 'playAgain should succeed');
    state = await call(`/api/state?code=${code}&playerId=${host.playerId}`, 'GET');
    check(state.room.state === 'lobby', 'after playAgain, room should be back in lobby');
    check(state.room.code === code, 'playAgain should keep the same room code');
    check(state.room.players.length === players.length, 'playAgain should keep all players');
    check(state.room.players.every((p) => p.stack === 1000), 'playAgain should reset every stack to 1000');

    // 10. Leave: a non-host leaves; room persists with fewer players.
    const leaveRes = await call('/api/leave', 'POST', { code, playerId: players[1].id });
    check(leaveRes.ok, 'leave should succeed');
    state = await call(`/api/state?code=${code}&playerId=${host.playerId}`, 'GET');
    check(state.room.players.length === players.length - 1, 'room should have one fewer player after leave');

    // 11. Kick in lobby: host kicks another real player.
    const kickRes = await call('/api/kick', 'POST', { code, playerId: host.playerId, targetId: players[2].id });
    check(kickRes.ok, 'valid lobby kick should succeed');
    state = await call(`/api/state?code=${code}&playerId=${host.playerId}`, 'GET');
    check(!state.room.players.some((p) => p.id === players[2].id), 'kicked player should be gone from room');

    // 12. Host leaves -- host role should transfer, room should NOT be deleted (players remain).
    const oldHost = host.playerId;
    const hostLeave = await call('/api/leave', 'POST', { code, playerId: oldHost });
    check(hostLeave.ok, 'host leave should succeed');
    state = await call(`/api/state?code=${code}&playerId=${players[3].id}`, 'GET');
    check(state.ok, 'room should still exist after host leaves (other players remain)');
    check(state.room.hostId !== oldHost, 'host role should have transferred away from the player who left');

    console.log(`\nGames played across the match: ${seenGames.join(', ')}`);
  } finally {
    child.kill();
  }
}

run().then(() => {
  if (failures) {
    console.error(`\n${failures} E2E failure(s).`);
    process.exit(1);
  }
  console.log('\nAll end-to-end checks passed.');
  process.exit(0);
}).catch((err) => {
  console.error('E2E run crashed:', err);
  process.exit(1);
});
