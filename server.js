const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { GAMES, GAMES_BY_ID } = require('./games');

const STARTING_STACK = 1000;
const NUM_ROUNDS = 6;
const BID_TIME_MS = 30000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const rooms = {};

// ---------------- Basic profanity / slur filter ----------------
// Not exhaustive -- a real product would use a maintained moderation service.
// This blocks the room from ever showing raw slurs in names or chat.
const BANNED_SUBSTRINGS = [
  'nigger', 'nigga', 'faggot', 'fag', 'retard', 'tranny', 'chink', 'spic', 'kike',
  'wetback', 'coon', 'gook', 'dyke', 'cunt', 'rape', 'rapist', 'kys', 'nazi', 'hitler',
  'whore', 'slut',
];
function normalizeText(str) {
  return (str || '').toString().toLowerCase().replace(/[^a-z0-9]/g, '');
}
function containsBannedWord(text) {
  const norm = normalizeText(text);
  return BANNED_SUBSTRINGS.some((w) => norm.includes(w));
}

const BOT_NAMES = ['Bot Vinny', 'Bot Roxie', 'Bot Duke', 'Bot Sharky', 'Bot Lucky', 'Bot Nova', 'Bot Ace', 'Bot Jinx', 'Bot Remy', 'Bot Cleo'];

function botAmountNear(humanAmount, botStack) {
  const jitter = (Math.random() * 2 - 1) * 50; // +/- $50 of the human's bet
  let amt = Math.max(0, Math.round((Number(humanAmount) || 0) + jitter));
  amt = Math.min(amt, botStack);
  return Math.round(amt * 100) / 100;
}

// Bots only ever exist in a solo practice room, so the only bet they need to react to is
// the one human's just-submitted bet. Called synchronously right after that bet is recorded.
function autoSubmitBots(room, gameDef, humanValue) {
  const bots = Object.values(room.players).filter((p) => p.isBot);
  for (const bot of bots) {
    if (Object.prototype.hasOwnProperty.call(room.bids, bot.id)) continue;
    let value;
    if (gameDef.inputType === 'number') {
      const humanNum = typeof humanValue === 'number' ? humanValue : 0;
      let val = botAmountNear(humanNum, bot.stack);
      val = Math.max(gameDef.numberMin || 0, val);
      if (typeof gameDef.numberMax === 'number') val = Math.min(gameDef.numberMax, val);
      value = val;
    } else if (gameDef.inputType === 'choiceAndAmount') {
      const humanAmt = (humanValue && humanValue.amount) || 0;
      const numChoices = (room.roundPublic && room.roundPublic.choices) ? room.roundPublic.choices.length : 2;
      value = { choice: Math.floor(Math.random() * numChoices), amount: botAmountNear(humanAmt, bot.stack) };
    } else if (gameDef.inputType === 'guessAndAmount') {
      const humanAmt = (humanValue && humanValue.amount) || 0;
      const gMin = gameDef.guessMin || 1;
      const gMax = gameDef.guessMax || 10;
      const guess = gMin + Math.floor(Math.random() * (gMax - gMin + 1));
      value = { guess, amount: botAmountNear(humanAmt, bot.stack) };
    } else {
      value = 0;
    }
    room.bids[bot.id] = value;
  }
}

function makeRoomCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do {
    code = Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
  } while (rooms[code]);
  return code;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function publicPlayers(room) {
  return Object.values(room.players).map((p) => {
    const stats = (room.winStats && room.winStats[p.id]) || { wins: 0, bestStreak: 0 };
    return {
      id: p.id,
      name: p.name,
      stack: Math.round(p.stack * 100) / 100,
      connected: p.connected,
      isBot: !!p.isBot,
      hasBid: room.state === 'bidding' ? Object.prototype.hasOwnProperty.call(room.bids, p.id) : undefined,
      wins: stats.wins,
      bestStreak: stats.bestStreak,
    };
  });
}

function currentGameDef(room) {
  const gameId = room.gameSequence[room.round - 1];
  return gameId ? GAMES_BY_ID[gameId] : null;
}

function lineupFor(room) {
  if (!Array.isArray(room.gameSequence) || room.gameSequence.length !== 6) return null;
  return room.gameSequence.map((id, i) => ({
    round: i + 1,
    gameId: id,
    title: id ? GAMES_BY_ID[id].title : null,
    isFinale: i === 5,
    locked: !!(room.lockedSlots && room.lockedSlots[i]),
  }));
}

function swapOptionsFor(room) {
  const playerCount = Object.keys(room.players).length;
  const used = new Set(room.gameSequence || []);
  return eligibleGamesFor(playerCount)
    .filter((g) => !used.has(g.id))
    .map((g) => ({ id: g.id, title: g.title }));
}

function roomState(room) {
  const inRound = room.state === 'talk' || room.state === 'bidding' || room.state === 'reveal';
  const gameDef = inRound ? currentGameDef(room) : null;
  return {
    code: room.code,
    hostId: room.hostId,
    isPublic: room.isPublic,
    maxPlayers: room.maxPlayers,
    talkTimeMs: room.talkTimeMs,
    state: room.state,
    round: room.round,
    numRounds: NUM_ROUNDS,
    isFinalRound: room.round === NUM_ROUNDS,
    jackpot: Math.round(room.jackpot * 100) / 100,
    players: publicPlayers(room),
    deadline: room.roundDeadline || null,
    history: room.history,
    chat: room.chat,
    version: room.version,
    lineup: lineupFor(room),
    swapOptions: room.state === 'lobby' ? swapOptionsFor(room) : null,
    game: gameDef ? {
      id: gameDef.id,
      title: gameDef.title,
      blurb: gameDef.blurb,
      inputType: gameDef.inputType,
      numberLabel: gameDef.numberLabel,
      numberMin: gameDef.numberMin,
      numberMax: gameDef.numberMax,
      guessLabel: gameDef.guessLabel,
      guessMin: gameDef.guessMin,
      guessMax: gameDef.guessMax,
      amountLabel: gameDef.amountLabel,
      public: room.roundPublic,
    } : null,
  };
}

function touch(room) {
  room.version = (room.version || 0) + 1;
}

function clearTimer(room) {
  if (room.timer) {
    clearTimeout(room.timer);
    room.timer = null;
  }
}

function startRound(room) {
  clearTimer(room);
  const gameDef = currentGameDef(room);
  const { public: pub, secret } = gameDef.buildRound(room.players);
  room.roundPublic = pub;
  room.roundSecret = secret;
  room.state = 'talk';
  room.bids = {};
  room.roundDeadline = Date.now() + room.talkTimeMs;
  room.timer = setTimeout(() => startBidding(room), room.talkTimeMs);
  touch(room);
}

function startBidding(room) {
  clearTimer(room);
  room.state = 'bidding';
  room.roundDeadline = Date.now() + BID_TIME_MS;
  room.timer = setTimeout(() => resolveRound(room), BID_TIME_MS);
  touch(room);
}

function allBidsIn(room) {
  const connectedIds = Object.values(room.players).filter((p) => p.connected).map((p) => p.id);
  if (connectedIds.length === 0) return false;
  return connectedIds.every((id) => Object.prototype.hasOwnProperty.call(room.bids, id));
}

function resolveRound(room) {
  clearTimer(room);
  const gameDef = currentGameDef(room);
  const players = room.players;

  let defaultVal = 0;
  if (gameDef.inputType === 'choiceAndAmount') defaultVal = { choice: 0, amount: 0 };
  else if (gameDef.inputType === 'guessAndAmount') defaultVal = { guess: gameDef.guessMin || 1, amount: 0 };

  const entries = {};
  for (const p of Object.values(players)) {
    entries[p.id] = Object.prototype.hasOwnProperty.call(room.bids, p.id) ? room.bids[p.id] : defaultVal;
  }

  const isFinalRound = room.round === NUM_ROUNDS;
  const result = gameDef.resolve(entries, players, room.roundSecret, isFinalRound, room.jackpot);

  // Finale bonus: every WIN this round pays out at 4x. Losses are unaffected.
  if (isFinalRound) {
    for (const id of Object.keys(result.deltas)) {
      if (result.deltas[id] > 0) {
        result.deltas[id] = Math.round(result.deltas[id] * 4 * 100) / 100;
      }
    }
  }

  for (const [id, delta] of Object.entries(result.deltas)) {
    if (players[id]) players[id].stack = Math.max(0, Math.round((players[id].stack + delta) * 100) / 100);
  }
  room.jackpot = Math.max(0, Math.round((room.jackpot + (result.jackpotDelta || 0)) * 100) / 100);

  room.history.push({
    round: room.round,
    gameId: gameDef.id,
    gameTitle: gameDef.title,
    extraText: result.extraText,
    isFinalRound,
    entries: Object.values(players).map((p) => ({
      id: p.id,
      name: p.name,
      delta: result.deltas[p.id] || 0,
      ...(result.entryMeta[p.id] || {}),
    })),
  });

  room.state = 'reveal';
  room.roundDeadline = null;
  touch(room);
}

// Room-persistent win tracking: how many matches (full 6-round games) each player has won in
// this room, and their longest-ever winning streak (consecutive Play Again matches won). Lives
// on room.winStats and survives /api/playAgain resets -- only cleared if the room itself is torn
// down (empties out or the server restarts).
function finalizeMatchStats(room) {
  if (!room.winStats) room.winStats = {};
  const players = Object.values(room.players);
  if (!players.length) return;
  const topStack = Math.max(...players.map((p) => p.stack));
  const winnerIds = new Set(players.filter((p) => p.stack === topStack).map((p) => p.id));
  for (const p of players) {
    if (!room.winStats[p.id]) room.winStats[p.id] = { wins: 0, currentStreak: 0, bestStreak: 0 };
    const stats = room.winStats[p.id];
    if (winnerIds.has(p.id)) {
      stats.wins += 1;
      stats.currentStreak += 1;
      if (stats.currentStreak > stats.bestStreak) stats.bestStreak = stats.currentStreak;
    } else {
      stats.currentStreak = 0;
    }
  }
}

function nextRoundOrFinish(room) {
  if (room.round >= NUM_ROUNDS) {
    room.state = 'finished';
    finalizeMatchStats(room);
    touch(room);
  } else {
    room.round += 1;
    startRound(room);
  }
}

function eligibleGamesFor(playerCount) {
  return GAMES.filter((g) =>
    (!g.minPlayers || playerCount >= g.minPlayers) &&
    (!g.evenPlayersOnly || playerCount % 2 === 0)
  );
}

// Builds/repairs the room's 6-game lineup so it's visible in the lobby before the match starts.
// Manually-swapped rounds 1-5 (room.lockedSlots) are preserved across player-count changes as long
// as they're still eligible; anything else (including the never-swappable finale slot) gets re-rolled.
function ensureLineup(room) {
  const playerCount = Object.keys(room.players).length;
  const eligible = eligibleGamesFor(playerCount);
  const eligibleIds = new Set(eligible.map((g) => g.id));
  const finaleCandidates = eligible.filter((g) => g.finaleEligible);
  const finaleIds = new Set(finaleCandidates.map((g) => g.id));

  if (!Array.isArray(room.gameSequence) || room.gameSequence.length !== 6) room.gameSequence = new Array(6).fill(null);
  if (!Array.isArray(room.lockedSlots) || room.lockedSlots.length !== 6) room.lockedSlots = new Array(6).fill(false);

  if (!room.gameSequence[5] || !finaleIds.has(room.gameSequence[5])) {
    room.gameSequence[5] = finaleCandidates.length ? finaleCandidates[Math.floor(Math.random() * finaleCandidates.length)].id : null;
  }

  const used = new Set([room.gameSequence[5]].filter(Boolean));
  // Keep every slot (locked or not) whose current pick is still valid and not a duplicate --
  // only genuinely broken slots (ineligible now, or empty) get re-rolled. This keeps the lineup
  // stable as players join/leave instead of reshuffling picks that were already fine.
  for (let i = 0; i < 5; i++) {
    const current = room.gameSequence[i];
    if (current && eligibleIds.has(current) && !used.has(current)) {
      used.add(current);
    } else {
      room.lockedSlots[i] = false;
      room.gameSequence[i] = null;
    }
  }
  const pool = shuffle(eligible.filter((g) => !used.has(g.id)));
  let poolIdx = 0;
  for (let i = 0; i < 5; i++) {
    if (room.gameSequence[i]) continue;
    const pick = pool[poolIdx++];
    room.gameSequence[i] = pick ? pick.id : null;
    if (pick) used.add(pick.id);
  }
}

// ---------------- HTTP plumbing (zero external dependencies) ----------------

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

function serveStatic(req, res) {
  let filePath = req.url.split('?')[0];
  if (filePath === '/') filePath = '/index.html';
  const full = path.join(PUBLIC_DIR, filePath);
  if (!full.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
    res.end(data);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => {
      try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); }
    });
  });
}

function cleanName(raw) {
  return (raw || 'Player').toString().trim().slice(0, 20) || 'Player';
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, 'http://localhost');
  const pathname = urlObj.pathname;

  if (pathname === '/api/create' && req.method === 'POST') {
    const { name, isPublic, maxPlayers, talkSeconds } = await readBody(req);
    const playerName = cleanName(name);
    if (containsBannedWord(playerName)) return sendJson(res, 200, { ok: false, error: 'That name is not allowed' });
    const code = makeRoomCode();
    const playerId = crypto.randomUUID();
    const cap = Math.min(8, Math.max(2, Math.round(Number(maxPlayers)) || 8));
    const talkTimeMs = Number(talkSeconds) === 60 ? 60000 : 30000;
    const room = {
      code,
      hostId: playerId,
      isPublic: !!isPublic,
      maxPlayers: cap,
      talkTimeMs,
      state: 'lobby',
      round: 0,
      jackpot: 0,
      bids: {},
      timer: null,
      roundDeadline: null,
      history: [],
      players: {},
      gameSequence: [],
      roundPublic: null,
      roundSecret: null,
      chat: [],
      version: 0,
      winStats: {},
    };
    room.players[playerId] = { id: playerId, name: playerName, stack: STARTING_STACK, connected: true, lastSeen: Date.now() };
    rooms[code] = room;
    ensureLineup(room);
    touch(room);
    return sendJson(res, 200, { ok: true, code, playerId });
  }

  if (pathname === '/api/join' && req.method === 'POST') {
    const { name, code } = await readBody(req);
    const room = rooms[(code || '').toUpperCase()];
    if (!room) return sendJson(res, 200, { ok: false, error: 'Room not found' });
    if (room.state !== 'lobby') return sendJson(res, 200, { ok: false, error: 'Game already in progress' });
    // Bots only exist for solo practice -- clear them out the moment a second real player joins.
    for (const [pid, p] of Object.entries(room.players)) {
      if (p.isBot) delete room.players[pid];
    }
    if (Object.keys(room.players).length >= room.maxPlayers) return sendJson(res, 200, { ok: false, error: 'Room is full' });
    const playerName = cleanName(name);
    if (containsBannedWord(playerName)) return sendJson(res, 200, { ok: false, error: 'That name is not allowed' });
    const playerId = crypto.randomUUID();
    room.players[playerId] = { id: playerId, name: playerName, stack: STARTING_STACK, connected: true, lastSeen: Date.now() };
    ensureLineup(room);
    touch(room);
    return sendJson(res, 200, { ok: true, code: room.code, playerId });
  }

  if (pathname === '/api/publicRooms' && req.method === 'GET') {
    const list = Object.values(rooms)
      .filter((r) => r.isPublic && r.state === 'lobby' && Object.keys(r.players).length < r.maxPlayers)
      .map((r) => ({
        code: r.code,
        hostName: r.players[r.hostId] ? r.players[r.hostId].name : '?',
        playerCount: Object.keys(r.players).length,
        maxPlayers: r.maxPlayers,
      }));
    return sendJson(res, 200, { ok: true, rooms: list });
  }

  if (pathname === '/api/state' && req.method === 'GET') {
    const code = (urlObj.searchParams.get('code') || '').toUpperCase();
    const playerId = urlObj.searchParams.get('playerId');
    const room = rooms[code];
    if (!room) return sendJson(res, 200, { ok: false, error: 'Room not found' });
    if (room.players[playerId]) room.players[playerId].lastSeen = Date.now();
    return sendJson(res, 200, { ok: true, room: roomState(room), myId: playerId });
  }

  if (pathname === '/api/start' && req.method === 'POST') {
    const { code, playerId } = await readBody(req);
    const room = rooms[(code || '').toUpperCase()];
    if (!room || room.hostId !== playerId || room.state !== 'lobby') return sendJson(res, 200, { ok: false });
    const playerCount = Object.keys(room.players).length;
    if (playerCount < 2) return sendJson(res, 200, { ok: false, error: 'Need at least 2 players' });
    ensureLineup(room);
    if (room.gameSequence.some((id) => !id)) return sendJson(res, 200, { ok: false, error: 'Lineup not ready yet' });
    room.round = 1;
    startRound(room);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/swapGame' && req.method === 'POST') {
    const { code, playerId, slotIndex, newGameId } = await readBody(req);
    const room = rooms[(code || '').toUpperCase()];
    if (!room || room.state !== 'lobby' || room.hostId !== playerId) return sendJson(res, 200, { ok: false });
    const idx = Number(slotIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx > 4) return sendJson(res, 200, { ok: false, error: 'Only rounds 1-5 can be swapped' });
    const gameDef = GAMES_BY_ID[newGameId];
    if (!gameDef) return sendJson(res, 200, { ok: false, error: 'Unknown game' });
    const playerCount = Object.keys(room.players).length;
    const eligible = (!gameDef.minPlayers || playerCount >= gameDef.minPlayers) && (!gameDef.evenPlayersOnly || playerCount % 2 === 0);
    if (!eligible) return sendJson(res, 200, { ok: false, error: 'Not enough players for that game right now' });
    if (room.gameSequence.includes(newGameId)) return sendJson(res, 200, { ok: false, error: 'That game is already in the lineup' });
    room.gameSequence[idx] = newGameId;
    room.lockedSlots[idx] = true;
    touch(room);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/submit' && req.method === 'POST') {
    const { code, playerId, amount, choice, guess } = await readBody(req);
    const room = rooms[(code || '').toUpperCase()];
    if (!room || room.state !== 'bidding') return sendJson(res, 200, { ok: false });
    const player = room.players[playerId];
    if (!player) return sendJson(res, 200, { ok: false });
    const gameDef = currentGameDef(room);
    let value;
    if (gameDef.inputType === 'number') {
      let val = Number(amount);
      if (!Number.isFinite(val)) val = 0;
      val = Math.max(gameDef.numberMin || 0, val);
      if (typeof gameDef.numberMax === 'number') val = Math.min(gameDef.numberMax, val);
      else val = Math.min(val, player.stack);
      value = Math.round(val * 100) / 100;
    } else if (gameDef.inputType === 'choiceAndAmount') {
      let amt = Number(amount);
      if (!Number.isFinite(amt) || amt < 0) amt = 0;
      amt = Math.min(Math.round(amt * 100) / 100, player.stack);
      const ch = Math.max(0, Math.round(Number(choice)) || 0);
      value = { choice: ch, amount: amt };
    } else if (gameDef.inputType === 'guessAndAmount') {
      let amt = Number(amount);
      if (!Number.isFinite(amt) || amt < 0) amt = 0;
      amt = Math.min(Math.round(amt * 100) / 100, player.stack);
      let g = Math.round(Number(guess));
      if (!Number.isFinite(g)) g = gameDef.guessMin || 1;
      g = Math.max(gameDef.guessMin || 1, Math.min(gameDef.guessMax || 10, g));
      value = { guess: g, amount: amt };
    } else {
      value = 0;
    }
    room.bids[playerId] = value;
    if (!player.isBot) autoSubmitBots(room, gameDef, value);
    touch(room);
    if (allBidsIn(room)) resolveRound(room);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/addBot' && req.method === 'POST') {
    const { code, playerId } = await readBody(req);
    const room = rooms[(code || '').toUpperCase()];
    if (!room || room.state !== 'lobby' || room.hostId !== playerId) return sendJson(res, 200, { ok: false });
    const realCount = Object.values(room.players).filter((p) => !p.isBot).length;
    if (realCount !== 1) return sendJson(res, 200, { ok: false, error: 'Bots are only available when playing solo' });
    if (Object.keys(room.players).length >= room.maxPlayers) return sendJson(res, 200, { ok: false, error: 'Room is full' });
    const usedNames = new Set(Object.values(room.players).map((p) => p.name));
    let botName = null;
    for (let i = 0; i < 10; i++) {
      const candidate = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)];
      if (!usedNames.has(candidate)) { botName = candidate; break; }
    }
    const botId = crypto.randomUUID();
    if (!botName) botName = 'Bot ' + botId.slice(0, 4);
    room.players[botId] = { id: botId, name: botName, stack: STARTING_STACK, connected: true, lastSeen: Date.now(), isBot: true };
    ensureLineup(room);
    touch(room);
    return sendJson(res, 200, { ok: true, botId });
  }

  if (pathname === '/api/continue' && req.method === 'POST') {
    const { code, playerId } = await readBody(req);
    const room = rooms[(code || '').toUpperCase()];
    if (!room || room.hostId !== playerId || room.state !== 'reveal') return sendJson(res, 200, { ok: false });
    nextRoundOrFinish(room);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/playAgain' && req.method === 'POST') {
    const { code, playerId } = await readBody(req);
    const room = rooms[(code || '').toUpperCase()];
    if (!room || room.hostId !== playerId || room.state !== 'finished') return sendJson(res, 200, { ok: false });
    for (const p of Object.values(room.players)) p.stack = STARTING_STACK;
    room.round = 0;
    room.jackpot = 0;
    room.history = [];
    room.chat = [];
    room.gameSequence = [];
    room.lockedSlots = [];
    room.state = 'lobby';
    ensureLineup(room);
    touch(room);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/leave' && req.method === 'POST') {
    const { code, playerId } = await readBody(req);
    const room = rooms[(code || '').toUpperCase()];
    if (!room) return sendJson(res, 200, { ok: true });
    delete room.players[playerId];
    delete room.bids[playerId];
    const realRemaining = Object.values(room.players).filter((p) => !p.isBot);
    if (realRemaining.length === 0) {
      // No real players left -- solo practice bots (if any) have nobody to play with either.
      clearTimer(room);
      delete rooms[room.code];
      return sendJson(res, 200, { ok: true });
    }
    if (room.hostId === playerId) {
      room.hostId = realRemaining[0].id;
    }
    if (room.state === 'lobby') ensureLineup(room);
    if (room.state === 'bidding' && allBidsIn(room)) resolveRound(room);
    touch(room);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/kick' && req.method === 'POST') {
    const { code, playerId, targetId } = await readBody(req);
    const room = rooms[(code || '').toUpperCase()];
    if (!room || room.hostId !== playerId || room.state !== 'lobby') return sendJson(res, 200, { ok: false });
    if (!targetId || targetId === playerId || !room.players[targetId]) return sendJson(res, 200, { ok: false });
    delete room.players[targetId];
    ensureLineup(room);
    touch(room);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/chat' && req.method === 'POST') {
    const { code, playerId, message } = await readBody(req);
    const room = rooms[(code || '').toUpperCase()];
    if (!room) return sendJson(res, 200, { ok: false });
    const player = room.players[playerId];
    if (!player) return sendJson(res, 200, { ok: false });
    const clean = (message || '').toString().slice(0, 200).trim();
    if (!clean) return sendJson(res, 200, { ok: false });
    if (containsBannedWord(clean)) return sendJson(res, 200, { ok: false, error: 'Message not allowed' });
    room.chat.push({ name: player.name, text: clean, ts: Date.now() });
    if (room.chat.length > 100) room.chat.shift();
    touch(room);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname.startsWith('/api/')) {
    return sendJson(res, 404, { ok: false, error: 'Unknown endpoint' });
  }

  return serveStatic(req, res);
});

// Sweep for stale players occasionally so lobby "connected" status stays honest
setInterval(() => {
  const now = Date.now();
  for (const room of Object.values(rooms)) {
    let changed = false;
    for (const p of Object.values(room.players)) {
      if (p.isBot) continue; // bots have no heartbeat and are always considered connected
      const shouldBeConnected = now - p.lastSeen < 12000;
      if (p.connected !== shouldBeConnected) { p.connected = shouldBeConnected; changed = true; }
    }
    if (changed) {
      touch(room);
      if (room.state === 'bidding' && allBidsIn(room)) resolveRound(room);
    }
  }
}, 4000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Betting game server running on http://localhost:${PORT}`));
