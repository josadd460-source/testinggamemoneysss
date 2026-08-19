# Money Games

A 6-round online betting party game for streamers, friends, or randoms. Each match
deals 6 rounds from a pool of 10 money games (no repeats in a match). Whoever has the
most money after all 6 rounds wins.

Zero external dependencies — pure Node.js. No `npm install` step required.

## How a match works

- Everyone starts with **$1,000**.
- Each round: a **30-second (host can pick 60s) talk phase** where players can chat,
  bluff, and negotiate before betting opens, followed by a 30-second bidding window,
  then an animated **reveal** showing what everyone bet, what they won or lost, and why.
- **Round 6 is always the finale**: every win that round pays out at **4x**. The finale
  game is always chosen from games where multiple players can win at once (so, for
  example, Weather Watch's own 5x Tornado payout can never stack with the finale
  multiplier — it's excluded from ever being round 6).
- After 6 rounds, final stacks are ranked and revealed suspense-style from last place
  up to first, ending in a **podium finale** (gold/silver/bronze) with confetti for the
  match winner.
- The room **doesn't disappear** when the match ends — the host can hit **Play Again**
  to start a new match with the same room code and same players, no rejoining needed.

## The 10 games (6 are randomly picked each match)

- **Second Place** — Secretly bid part of your stack (4+ players). The highest bidder
  loses 25% of what 2nd place bet. Second place wins what they bet. Everyone else
  loses 10% of what 2nd place bet.
- **Mystery Item** — Guess the price of a mystery item worth $50-$150. Closest guess
  (or exact) wins what they bet.
- **Crowd Call** — Pick one of 4 colors and a bet amount. Whoever picks the *least*
  popular color wins what they bet.
- **Ladder Break** — Guess the level (1-10) where a ladder will break, plus a bet
  amount. Exact or closest guess wins what you bet.
- **Horse Betting** — Pick one of 4 horses and a bet amount. Only a 1-in-4 shot, so a
  win pays **3x your bet**.
- **Weather Watch** — Bet on Clear, Rain, Snow, or Tornado. Payouts scale with rarity:
  Clear pays even money, Rain 1.5x, Snow 2.5x, and Tornado (about 1-in-15) pays 5x.
  Never appears as the round-6 finale.
- **Dice Duel** — Bet on whether two dice will roll Low, exactly Seven, or High. Low
  and High pay even money; Seven is a much rarer roll (real odds, about 1-in-6) and
  pays **3x**.
- **Lucky Wheel** — A colored, 6-segment wheel-of-fortune spins and always lands on a
  segment somebody actually bet on. Land on your pick and win what you bet.
- **Odd or Even** — A hidden number (1-100) is picked. Bet on whether it'll be odd or
  even.
- **Trust or Betray** — Only offered with an even number of players. You're secretly
  paired with a random opponent. Both Split and you each win what you bet. Both Steal
  and you each lose what you bet. One steals while the other splits — the stealer
  takes the splitter's bet, the splitter loses everything.

In every game, win and you get back what you bet (plus any multiplier); lose and you
forfeit it. Losses generally roll into a shared jackpot; in the finale round, that
jackpot pays out as a bonus on top of the 4x multiplier. The lower-odds picks (Horse
Betting's winning horse, Dice Duel's Seven, Weather Watch's Rain/Snow/Tornado) pay more
than flat even-money games, so playing it safe every round isn't automatically the best
strategy — taking the occasional real risk is rewarded to match its real odds.

A full **How to Play** guide (with plain-language rules for every game) is available
any time during a match, not just the lobby — click the **❓ How to Play** button in
the top-right corner. It highlights which 6 games are in your current match's lineup,
and marks the finale.

## Reveal animations, Kahoot-style leaderboard, and the podium finale

- Every round's reveal plays a short, purely decorative animation matched to that
  round's game before showing results — dice tumbling to their real roll, a close
  four-horse race that stays tight until the final stretch, a colored wheel-of-fortune
  spinning to a stop on the real segment, a ladder climbing and breaking at the real
  level, a number counter flickering to the real hidden number or price, Crowd Call's
  bars filling to the real tally, Trust or Betray's cards flipping to reveal
  Split/Steal, and Second Place's bids sliding into sorted order. The real outcome is
  always locked in server-side first — the animation is just for suspense.
- Weather Watch gets its own longer reveal: a realistic day-cycle animation that ticks
  through all 24 hours (with a shifting sky-color background and a live clock), always
  starting Clear and switching once — at a random point between noon and 5pm — to the
  real forecast for the round, then holding there through the rest of the day.
- After every round, standings animate Kahoot-style: bars sized to each player's
  stack slide into their new rank positions.
- If your own bet came out ahead that round, you get a small confetti burst on the
  reveal screen — a bigger, more dramatic one if it happens on the round-6 finale.
- At match end, final standings are revealed in suspense order from last place up to
  first, with the top 3 landing on a podium (gold/tallest for 1st, silver/bronze for
  2nd and 3rd) and a confetti burst for the match winner.

## Lobby: game lineup preview, swapping, and solo practice bots

- As soon as a room is created, its 6-game lineup for that match is chosen and shown
  in the lobby (round 1 through the round-6 finale), so everyone can see what's coming
  before the match starts.
- The lineup automatically re-rolls only the slots that stop being playable as players
  join or leave (e.g. Second Place needs 4+ players, Trust or Betray needs an even
  number) — everything else stays put instead of reshuffling.
- The **host** can manually swap any round 1-5 game for another eligible one right from
  the lobby. The round-6 finale is never swappable — it always stays a random pick from
  the finale-eligible games.
- When a room has exactly **one real player**, the host can add free practice bots to
  fill the table (no API keys, no external service). A bot's bet amount jitters within
  $50 of the human's bet that round, but its choice or guess is always fully random —
  it never mimics the human's pick. The moment a second real player joins, all practice
  bots are automatically removed.

## Room win-streak tracker

- The lobby shows each real player's track record **in that room**: total match wins
  and their longest-ever winning streak (most consecutive matches won back-to-back),
  right next to their name. It only appears once a player has at least one win or a
  streak of 2+, and it's hidden for practice bots.
- This is tracked per-room, in memory, and survives **Play Again** — it keeps counting
  across every rematch in the same room. It resets if the room empties out (last real
  player leaves) or the server restarts, since there's no database behind it.

## Controller support (Xbox / gamepads)

- The game is playable on Xbox and other consoles with a browser, using the built-in
  system cursor navigation — no code changes needed for that to work.
- On top of that, the game detects a real connected gamepad (via the browser's Gamepad
  API) and switches on precise D-pad/stick focus navigation: move between buttons and
  inputs with the D-pad or left stick, press **A** to select, and **B** to back out of
  a modal like How to Play. A small "Controller connected" badge confirms it's active.
  This is entirely additive — if no gamepad is detected, nothing changes for mouse,
  touch, or keyboard players.

## Rooms

- **Public or private.** Public rooms show up in a browsable list so randoms can find
  and join a game; private rooms need the 4-letter code.
- **Host-configurable player cap**, 2-8 players.
- **Host-configurable talk phase length**, 30 or 60 seconds.
- **Persistent in-game chat**, available in every phase of the match (not just during
  the talk window), filtered against slurs and offensive language — the same filter
  also applies to player names.
- **Leave anytime.** Any player can leave the room whenever they want. If the host
  leaves, host powers pass to another player in the room.
- **Kick (lobby only).** The host can remove a player before the match starts. Once a
  match is underway, kicking is disabled — players can only leave on their own.

## Running it locally

Requires Node.js 18 or newer (nothing else — no install step).

```bash
node server.js
```

Then open `http://localhost:3000` in a browser. To test with multiple "players" on
one machine, just open the same URL in a few browser tabs or on other devices on the
same WiFi network (using your computer's local IP instead of `localhost`).

## Running the test suite

```bash
node test.js
```

This runs unit tests on every game's money math (thousands of randomized rounds,
checking nobody can be charged more than they have, win/lose payouts are exactly
right, and the Horse Betting / Dice Duel Seven 3x payouts and Weather Watch's
per-outcome 1x/1.5x/2.5x/5x payouts are exact), sanity-checks the round-6 game
selection rules, then spins up a real server and drives a full 6-round match
end-to-end over HTTP — covering room creation, the lobby lineup preview, host-only
game swapping, solo practice bots (adding, and auto-clearing once a second real
player joins), the public room list, joining, chat and its profanity filter, lobby
kicks, leaving, host handoff, and Play Again. It takes a few minutes to run since it
waits out the real talk-phase timers.

## Publishing it as a real website (free)

Because this app has zero dependencies, deployment is about as simple as it gets —
there's nothing to build or install on the host's end.

### Option A: Render.com (recommended)

1. Go to [render.com](https://render.com) and sign up for a free account.
2. Put this project on GitHub (create a new repo, upload these files as actual
   extracted files — not a zip — with `index.html` inside a `public/` folder).
3. In Render, click **New +** → **Web Service**, connect the repo.
4. Set:
   - **Runtime / Language**: Node (make sure Render didn't auto-detect something
     else, like Go — check this explicitly)
   - **Build Command**: `npm install` (harmless no-op, there's nothing to install)
   - **Start Command**: `node server.js`
   - **Instance Type**: Free
5. Click **Create Web Service**. In a minute or two you'll get a live URL like
   `https://money-games.onrender.com`.
6. Share that link. Anyone who opens it can create or join a room.

Note: Render's free tier spins the server down after periods of no traffic and takes
~30-60 seconds to wake back up on the next visit. Fine for a casual party game; just
give it a moment to load if it's been idle.

### Option B: Railway.app

Same idea — sign up, "New Project" → "Deploy from GitHub repo" (or their CLI), start
command `node server.js`. Railway's free tier has monthly usage credits rather than a
sleep/wake cycle.

### Option C: Glitch.com

Glitch lets you import a GitHub repo or upload a `.zip` directly in the browser — no
separate GitHub step required. It automatically detects `server.js` and runs it.

## Notes / known limitations (it's a prototype)

- Player identity is stored in the browser (not a real login) — refreshing the page
  keeps you in your game, but switching browsers/devices mid-game starts a new
  player.
- Sync is done via polling (~900ms) rather than WebSockets, so there's a small delay
  before you see other players' actions — fine for a casual party game, not built for
  hundreds of concurrent rooms or split-second timing.
- The profanity filter is a basic substring blocklist, not a maintained moderation
  service — it'll catch the obvious stuff but isn't exhaustive.
- No persistent storage — if the server restarts (e.g. a free-tier redeploy), all
  rooms and match state are lost.
