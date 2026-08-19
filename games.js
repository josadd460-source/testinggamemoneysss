// Each game: id, title, blurb, inputType ('number'|'choiceAndAmount'|'guessAndAmount')
// optional flags: minPlayers, evenPlayersOnly, finaleEligible
// buildRound(players) -> {public, secret}
// resolve(entries, players, secret, isFinal, jackpotBefore) -> { deltas: {id:delta}, jackpotDelta, extraText, entryMeta: {id:{label, role, roleLabel}} }

const money = (n) => Math.round(n * 100) / 100;
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

function fmtMoney(n) {
  return '$' + Math.round(n).toLocaleString();
}

function shuffleArr(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- 1. SECOND PLACE ----------
// Top bidder loses 25% of what 2nd place bet. 2nd place wins what they bet. Everyone else loses 10% of what 2nd place bet.
const secondPlace = {
  id: 'secondPlace',
  title: 'Second Place',
  blurb: "Bid part of your stack. The highest bidder loses 25% of what 2nd place bet. 2nd place wins what they bet. Everyone else loses 10% of what 2nd place bet.",
  inputType: 'number',
  numberLabel: 'Your secret bid',
  numberMin: 0,
  minPlayers: 4,
  buildRound(players) {
    return { public: { maxHint: 'up to your full stack' }, secret: {} };
  },
  resolve(entries, players, secret, isFinal, jackpotBefore) {
    const list = Object.entries(entries).map(([id, v]) => ({ id, bid: money(Math.max(0, v)) }));
    const topBid = Math.max(...list.map((e) => e.bid));
    const topEntries = list.filter((e) => e.bid === topBid);
    const topIds = new Set(topEntries.map((e) => e.id));
    const remaining = list.filter((e) => !topIds.has(e.id));
    const secondBid = remaining.length ? Math.max(...remaining.map((e) => e.bid)) : null;
    const secondEntries = secondBid !== null ? remaining.filter((e) => e.bid === secondBid) : [];
    const secondIds = new Set(secondEntries.map((e) => e.id));

    const deltas = {};
    const entryMeta = {};
    let jackpotDelta = 0;
    const jackpotBonus = isFinal ? jackpotBefore : 0;

    if (secondIds.size) {
      const topPenaltyTarget = money(secondBid * 0.25);
      for (const e of topEntries) {
        const stack = players[e.id] ? players[e.id].stack : 0;
        const actualPenalty = Math.min(topPenaltyTarget, Math.max(0, stack));
        deltas[e.id] = -actualPenalty;
        jackpotDelta += actualPenalty;
        entryMeta[e.id] = { label: `Bid ${fmtMoney(e.bid)}`, role: 'lose', roleLabel: "Highest bid — loses 25% of 2nd place's bet" };
      }
      const bonusShare = money(jackpotBonus / secondIds.size);
      for (const e of secondEntries) {
        deltas[e.id] = money(e.bid + bonusShare);
        entryMeta[e.id] = { label: `Bid ${fmtMoney(e.bid)}`, role: 'win', roleLabel: 'Second-highest — wins their bet' };
      }
      if (jackpotBonus) jackpotDelta -= jackpotBonus;
      const othersPenaltyTarget = money(secondBid * 0.10);
      for (const e of remaining) {
        if (secondIds.has(e.id)) continue;
        const stack = players[e.id] ? players[e.id].stack : 0;
        const actualPenalty = Math.min(othersPenaltyTarget, Math.max(0, stack));
        deltas[e.id] = -actualPenalty;
        jackpotDelta += actualPenalty;
        entryMeta[e.id] = { label: `Bid ${fmtMoney(e.bid)}`, role: 'neutral', roleLabel: "Loses 10% of 2nd place's bet" };
      }
    } else {
      // Everyone tied at the top -- no valid 2nd place reference, so all forfeit their own full bid.
      for (const e of topEntries) {
        deltas[e.id] = -e.bid;
        jackpotDelta += e.bid;
        entryMeta[e.id] = { label: `Bid ${fmtMoney(e.bid)}`, role: 'lose', roleLabel: 'Tied at the top — forfeits bid' };
      }
    }

    return {
      deltas, jackpotDelta: money(jackpotDelta), entryMeta,
      extraText: secondIds.size
        ? `Top bid was ${fmtMoney(topBid)}. Second-highest was ${fmtMoney(secondBid)}.`
        : `Everyone tied at the top (${fmtMoney(topBid)}) — no second place this round, it all rolls into the jackpot.`,
    };
  },
};

// ---------- 2. MYSTERY ITEM ----------
const mysteryItem = {
  id: 'mysteryItem',
  title: 'Mystery Item',
  blurb: "Guess the price of a mystery item (worth $50-$150). Closest guess (or exact) wins what they bet.",
  inputType: 'number',
  numberLabel: 'Your price guess',
  numberMin: 0,
  buildRound(players) {
    const trueValue = rand(50, 150);
    return { public: { hintMin: 50, hintMax: 150 }, secret: { trueValue } };
  },
  resolve(entries, players, secret, isFinal, jackpotBefore) {
    const trueValue = secret.trueValue;
    const list = Object.entries(entries).map(([id, v]) => ({ id, bid: money(Math.max(0, v)) }));
    const minDiff = Math.min(...list.map((e) => Math.abs(e.bid - trueValue)));
    const winners = list.filter((e) => Math.abs(e.bid - trueValue) === minDiff);
    const jackpotBonus = isFinal ? jackpotBefore : 0;
    const bonusShare = winners.length ? money(jackpotBonus / winners.length) : 0;

    const deltas = {};
    const entryMeta = {};
    let jackpotDelta = 0;
    for (const e of list) {
      const isWinner = winners.some((w) => w.id === e.id);
      if (isWinner) {
        deltas[e.id] = money(e.bid + bonusShare);
        entryMeta[e.id] = { label: `Guessed ${fmtMoney(e.bid)}`, role: 'win', roleLabel: `Closest! Item was worth ${fmtMoney(trueValue)}` };
      } else {
        deltas[e.id] = -e.bid;
        jackpotDelta += e.bid;
        entryMeta[e.id] = { label: `Guessed ${fmtMoney(e.bid)}`, role: 'lose', roleLabel: 'Not closest — forfeits bid' };
      }
    }
    if (jackpotBonus && winners.length) jackpotDelta -= jackpotBonus;
    return {
      deltas, jackpotDelta: money(jackpotDelta), entryMeta,
      extraText: `The item was truly worth ${fmtMoney(trueValue)}.`,
    };
  },
};

// ---------- 3. CROWD CALL ----------
const CROWD_OPTIONS = ['🔴 Red', '🔵 Blue', '🟢 Green', '🟡 Yellow'];
const crowdCall = {
  id: 'crowdCall',
  title: 'Crowd Call',
  blurb: 'Pick one of four colors and a bet amount. Whoever picks the LEAST popular color wins what they bet.',
  inputType: 'choiceAndAmount',
  amountLabel: 'Amount to bet',
  finaleEligible: true,
  buildRound(players) {
    return { public: { choices: CROWD_OPTIONS }, secret: {} };
  },
  resolve(entries, players, secret, isFinal, jackpotBefore) {
    const list = Object.entries(entries).map(([id, v]) => ({
      id, choice: Math.max(0, Math.min(3, (v && v.choice) || 0)), amount: money(Math.max(0, (v && v.amount) || 0)),
    }));
    const counts = [0, 0, 0, 0];
    for (const e of list) if (e.amount > 0) counts[e.choice] = (counts[e.choice] || 0) + 1;
    const positiveCounts = counts.filter((c) => c > 0);
    const jackpotBonus = isFinal ? jackpotBefore : 0;
    const deltas = {};
    const entryMeta = {};
    let jackpotDelta = 0;

    if (!positiveCounts.length) {
      for (const e of list) {
        deltas[e.id] = 0;
        entryMeta[e.id] = { label: `Picked ${CROWD_OPTIONS[e.choice]}, sat out`, role: 'neutral', roleLabel: 'No bet placed' };
      }
      return { deltas, jackpotDelta: 0, entryMeta, extraText: 'Nobody placed a bet this round.' };
    }

    const minCount = Math.min(...positiveCounts);
    const winners = list.filter((e) => e.amount > 0 && counts[e.choice] === minCount);
    const bonusShare = winners.length ? money(jackpotBonus / winners.length) : 0;

    for (const e of list) {
      const isWinner = winners.some((w) => w.id === e.id);
      if (e.amount === 0) {
        deltas[e.id] = 0;
        entryMeta[e.id] = { label: `Picked ${CROWD_OPTIONS[e.choice]}, sat out`, role: 'neutral', roleLabel: 'No bet placed' };
      } else if (isWinner) {
        deltas[e.id] = money(e.amount + bonusShare);
        entryMeta[e.id] = { label: `Picked ${CROWD_OPTIONS[e.choice]}, bet ${fmtMoney(e.amount)}`, role: 'win', roleLabel: `Least popular (${counts[e.choice]} picked it)!` };
      } else {
        deltas[e.id] = -e.amount;
        jackpotDelta += e.amount;
        entryMeta[e.id] = { label: `Picked ${CROWD_OPTIONS[e.choice]}, bet ${fmtMoney(e.amount)}`, role: 'lose', roleLabel: `${counts[e.choice]} people picked this` };
      }
    }
    if (jackpotBonus) jackpotDelta -= jackpotBonus;
    return {
      deltas, jackpotDelta: money(jackpotDelta), entryMeta,
      extraText: `Tally — ${CROWD_OPTIONS.map((c, i) => `${c}: ${counts[i] || 0}`).join(' · ')}`,
    };
  },
};

// ---------- 4. LADDER BREAK ----------
const ladderBreak = {
  id: 'ladderBreak',
  title: 'Ladder Break',
  blurb: 'Guess the level (1-10) where the ladder will break, and choose how much to bet. Get it exactly right, or be the closest, and you win the amount you bet.',
  inputType: 'guessAndAmount',
  guessLabel: 'Guess the break point',
  guessMin: 1,
  guessMax: 10,
  amountLabel: 'Amount to bet',
  buildRound(players) {
    return { public: { guessRange: '1 - 10' }, secret: { bustLevel: rand(1, 10) } };
  },
  resolve(entries, players, secret, isFinal, jackpotBefore) {
    const bustLevel = secret.bustLevel;
    const list = Object.entries(entries).map(([id, v]) => {
      const guess = Math.max(1, Math.min(10, Math.round((v && v.guess) || 1)));
      const amount = money(Math.max(0, (v && v.amount) || 0));
      return { id, guess, amount };
    });
    const minDiff = Math.min(...list.map((e) => Math.abs(e.guess - bustLevel)));
    const winners = list.filter((e) => Math.abs(e.guess - bustLevel) === minDiff && e.amount > 0);
    const jackpotBonus = isFinal ? jackpotBefore : 0;
    const bonusShare = winners.length ? money(jackpotBonus / winners.length) : 0;

    const deltas = {};
    const entryMeta = {};
    let jackpotDelta = 0;
    for (const e of list) {
      const isWinner = winners.some((w) => w.id === e.id);
      if (e.amount === 0) {
        deltas[e.id] = 0;
        entryMeta[e.id] = { label: `Guessed level ${e.guess}, sat out`, role: 'neutral', roleLabel: 'No bet placed' };
      } else if (isWinner) {
        deltas[e.id] = money(e.amount + bonusShare);
        entryMeta[e.id] = { label: `Guessed level ${e.guess}, bet ${fmtMoney(e.amount)}`, role: 'win', roleLabel: minDiff === 0 ? 'Exact!' : 'Closest guess!' };
      } else {
        deltas[e.id] = -e.amount;
        jackpotDelta += e.amount;
        entryMeta[e.id] = { label: `Guessed level ${e.guess}, bet ${fmtMoney(e.amount)}`, role: 'lose', roleLabel: 'Wrong guess' };
      }
    }
    if (jackpotBonus && winners.length) jackpotDelta -= jackpotBonus;
    return {
      deltas, jackpotDelta: money(jackpotDelta), entryMeta,
      extraText: `The ladder broke at level ${bustLevel}.`,
    };
  },
};

// ---------- 5. HORSE BETTING ----------
const HORSES = ['🐎 Thunder', '🐎 Storm', '🐎 Blaze', '🐎 Shadow'];
const horseBetting = {
  id: 'horseBetting',
  title: 'Horse Betting',
  blurb: 'Pick one of 4 horses and choose how much to bet. Only a 1-in-4 shot, so a win pays 3x your bet.',
  inputType: 'choiceAndAmount',
  amountLabel: 'Amount to bet',
  finaleEligible: true,
  buildRound(players) {
    return { public: { choices: HORSES }, secret: { winner: rand(0, 3) } };
  },
  resolve(entries, players, secret, isFinal, jackpotBefore) {
    const winnerIdx = secret.winner;
    const list = Object.entries(entries).map(([id, v]) => ({
      id, choice: Math.max(0, Math.min(3, (v && v.choice) || 0)), amount: money(Math.max(0, (v && v.amount) || 0)),
    }));
    const jackpotBonus = isFinal ? jackpotBefore : 0;
    const winners = list.filter((e) => e.choice === winnerIdx && e.amount > 0);
    const bonusShare = winners.length ? money(jackpotBonus / winners.length) : 0;

    const deltas = {};
    const entryMeta = {};
    let jackpotDelta = 0;
    for (const e of list) {
      if (e.amount === 0) {
        deltas[e.id] = 0;
        entryMeta[e.id] = { label: `Picked ${HORSES[e.choice]}, sat out`, role: 'neutral', roleLabel: 'No bet placed' };
      } else if (e.choice === winnerIdx) {
        const profit = money(e.amount * 3);
        deltas[e.id] = money(profit + bonusShare);
        entryMeta[e.id] = { label: `Picked ${HORSES[e.choice]}, bet ${fmtMoney(e.amount)}`, role: 'win', roleLabel: 'Winning horse! 3x payout!' };
      } else {
        deltas[e.id] = -e.amount;
        jackpotDelta += e.amount;
        entryMeta[e.id] = { label: `Picked ${HORSES[e.choice]}, bet ${fmtMoney(e.amount)}`, role: 'lose', roleLabel: 'Wrong horse' };
      }
    }
    if (jackpotBonus && winners.length) jackpotDelta -= jackpotBonus;
    return {
      deltas, jackpotDelta: money(jackpotDelta), entryMeta,
      extraText: `${HORSES[winnerIdx]} won the race!`,
    };
  },
};

// ---------- 6. WEATHER WATCH ----------
// Each outcome pays its own multiplier scaled to how rare it is (Clear ~1-in-2, Rain ~1-in-4,
// Snow 1-in-5, Tornado ~1-in-15). Never the final round game.
const WEATHER_OPTIONS = ['☀️ Clear', '🌧️ Rain', '❄️ Snow', '🌪️ Tornado'];
const WEATHER_WEIGHTS = [7 / 15, 4 / 15, 3 / 15, 1 / 15];
const WEATHER_MULTIPLIERS = [1, 1.5, 2.5, 5];
const WEATHER_ROLE_LABELS = [
  'Correct forecast!',
  'Correct forecast! 1.5x payout!',
  'Correct forecast! 2.5x payout!',
  'Tornado! 5x payout!',
];
function weightedPick(weights) {
  const r = Math.random();
  let cum = 0;
  for (let i = 0; i < weights.length; i++) {
    cum += weights[i];
    if (r < cum) return i;
  }
  return weights.length - 1;
}
const weatherBetting = {
  id: 'weatherBetting',
  title: 'Weather Watch',
  blurb: "Bet on today's weather: Clear, Rain, Snow, or Tornado. Payouts scale with rarity — Clear pays even money, Rain 1.5x, Snow 2.5x, and Tornado (about 1-in-15) pays 5x.",
  inputType: 'choiceAndAmount',
  amountLabel: 'Amount to bet',
  buildRound(players) {
    return { public: { choices: WEATHER_OPTIONS }, secret: { outcome: weightedPick(WEATHER_WEIGHTS) } };
  },
  resolve(entries, players, secret, isFinal, jackpotBefore) {
    const outcomeIdx = secret.outcome;
    const multiplier = WEATHER_MULTIPLIERS[outcomeIdx];
    const list = Object.entries(entries).map(([id, v]) => ({
      id, choice: Math.max(0, Math.min(3, (v && v.choice) || 0)), amount: money(Math.max(0, (v && v.amount) || 0)),
    }));
    const jackpotBonus = isFinal ? jackpotBefore : 0;
    const winners = list.filter((e) => e.choice === outcomeIdx && e.amount > 0);
    const bonusShare = winners.length ? money(jackpotBonus / winners.length) : 0;

    const deltas = {};
    const entryMeta = {};
    let jackpotDelta = 0;
    for (const e of list) {
      if (e.amount === 0) {
        deltas[e.id] = 0;
        entryMeta[e.id] = { label: `Picked ${WEATHER_OPTIONS[e.choice]}, sat out`, role: 'neutral', roleLabel: 'No bet placed' };
      } else if (e.choice === outcomeIdx) {
        const profit = money(e.amount * multiplier);
        deltas[e.id] = money(profit + bonusShare);
        entryMeta[e.id] = { label: `Picked ${WEATHER_OPTIONS[e.choice]}, bet ${fmtMoney(e.amount)}`, role: 'win', roleLabel: WEATHER_ROLE_LABELS[outcomeIdx] };
      } else {
        deltas[e.id] = -e.amount;
        jackpotDelta += e.amount;
        entryMeta[e.id] = { label: `Picked ${WEATHER_OPTIONS[e.choice]}, bet ${fmtMoney(e.amount)}`, role: 'lose', roleLabel: 'Wrong forecast' };
      }
    }
    if (jackpotBonus && winners.length) jackpotDelta -= jackpotBonus;
    return {
      deltas, jackpotDelta: money(jackpotDelta), entryMeta,
      extraText: `Today's weather turned out to be: ${WEATHER_OPTIONS[outcomeIdx]}`,
    };
  },
};

// ---------- 7. DICE DUEL ----------
const DICE_OPTIONS = ['📉 Low (2-6)', '🎯 Exactly Seven', '📈 High (8-12)'];
const diceDuel = {
  id: 'diceDuel',
  title: 'Dice Duel',
  blurb: 'Two dice are about to be rolled. Bet on whether the total will be Low, exactly Seven, or High. Low and High pay even money; Seven is a much rarer roll (about 1-in-6) and pays 3x.',
  inputType: 'choiceAndAmount',
  amountLabel: 'Amount to bet',
  finaleEligible: true,
  buildRound(players) {
    return { public: { choices: DICE_OPTIONS }, secret: {} };
  },
  resolve(entries, players, secret, isFinal, jackpotBefore) {
    const d1 = rand(1, 6);
    const d2 = rand(1, 6);
    const total = d1 + d2;
    const outcomeIdx = total === 7 ? 1 : (total < 7 ? 0 : 2);
    const multiplier = outcomeIdx === 1 ? 3 : 1;
    const list = Object.entries(entries).map(([id, v]) => ({
      id, choice: Math.max(0, Math.min(2, (v && v.choice) || 0)), amount: money(Math.max(0, (v && v.amount) || 0)),
    }));
    const jackpotBonus = isFinal ? jackpotBefore : 0;
    const winners = list.filter((e) => e.choice === outcomeIdx && e.amount > 0);
    const bonusShare = winners.length ? money(jackpotBonus / winners.length) : 0;

    const deltas = {};
    const entryMeta = {};
    let jackpotDelta = 0;
    for (const e of list) {
      if (e.amount === 0) {
        deltas[e.id] = 0;
        entryMeta[e.id] = { label: `Picked ${DICE_OPTIONS[e.choice]}, sat out`, role: 'neutral', roleLabel: 'No bet placed' };
      } else if (e.choice === outcomeIdx) {
        const profit = money(e.amount * multiplier);
        deltas[e.id] = money(profit + bonusShare);
        entryMeta[e.id] = { label: `Picked ${DICE_OPTIONS[e.choice]}, bet ${fmtMoney(e.amount)}`, role: 'win', roleLabel: outcomeIdx === 1 ? 'Seven! 3x payout!' : 'Correct call!' };
      } else {
        deltas[e.id] = -e.amount;
        jackpotDelta += e.amount;
        entryMeta[e.id] = { label: `Picked ${DICE_OPTIONS[e.choice]}, bet ${fmtMoney(e.amount)}`, role: 'lose', roleLabel: 'Wrong call' };
      }
    }
    if (jackpotBonus && winners.length) jackpotDelta -= jackpotBonus;
    return {
      deltas, jackpotDelta: money(jackpotDelta), entryMeta,
      extraText: `The dice rolled ${d1} + ${d2} = ${total}.`,
    };
  },
};

// ---------- 8. LUCKY WHEEL ----------
// The wheel always lands on a segment somebody actually bet on (unless nobody bets at all).
const WHEEL_OPTIONS = ['🟥 Ruby', '🟧 Amber', '🟨 Gold', '🟩 Emerald', '🟦 Sapphire', '🟪 Amethyst'];
const luckyWheel = {
  id: 'luckyWheel',
  title: 'Lucky Wheel',
  blurb: 'A 6-segment wheel is about to spin. Pick a segment and a bet amount — land on your pick and you win what you bet. The wheel always lands on something somebody picked.',
  inputType: 'choiceAndAmount',
  amountLabel: 'Amount to bet',
  finaleEligible: true,
  buildRound(players) {
    return { public: { choices: WHEEL_OPTIONS }, secret: {} };
  },
  resolve(entries, players, secret, isFinal, jackpotBefore) {
    const list = Object.entries(entries).map(([id, v]) => ({
      id, choice: Math.max(0, Math.min(5, (v && v.choice) || 0)), amount: money(Math.max(0, (v && v.amount) || 0)),
    }));
    const chosenIndices = [...new Set(list.filter((e) => e.amount > 0).map((e) => e.choice))];
    const landedIdx = chosenIndices.length ? chosenIndices[rand(0, chosenIndices.length - 1)] : rand(0, 5);

    const jackpotBonus = isFinal ? jackpotBefore : 0;
    const winners = list.filter((e) => e.choice === landedIdx && e.amount > 0);
    const bonusShare = winners.length ? money(jackpotBonus / winners.length) : 0;

    const deltas = {};
    const entryMeta = {};
    let jackpotDelta = 0;
    for (const e of list) {
      if (e.amount === 0) {
        deltas[e.id] = 0;
        entryMeta[e.id] = { label: `Picked ${WHEEL_OPTIONS[e.choice]}, sat out`, role: 'neutral', roleLabel: 'No bet placed' };
      } else if (e.choice === landedIdx) {
        deltas[e.id] = money(e.amount + bonusShare);
        entryMeta[e.id] = { label: `Picked ${WHEEL_OPTIONS[e.choice]}, bet ${fmtMoney(e.amount)}`, role: 'win', roleLabel: 'The wheel landed here!' };
      } else {
        deltas[e.id] = -e.amount;
        jackpotDelta += e.amount;
        entryMeta[e.id] = { label: `Picked ${WHEEL_OPTIONS[e.choice]}, bet ${fmtMoney(e.amount)}`, role: 'lose', roleLabel: 'Wrong segment' };
      }
    }
    if (jackpotBonus && winners.length) jackpotDelta -= jackpotBonus;
    return {
      deltas, jackpotDelta: money(jackpotDelta), entryMeta,
      extraText: `The wheel landed on ${WHEEL_OPTIONS[landedIdx]}!`,
    };
  },
};

// ---------- 9. ODD OR EVEN ----------
const ODD_EVEN_OPTIONS = ['Odd', 'Even'];
const oddOrEven = {
  id: 'oddOrEven',
  title: 'Odd or Even',
  blurb: 'A hidden number is about to be picked (1-100). Bet on whether it will be Odd or Even.',
  inputType: 'choiceAndAmount',
  amountLabel: 'Amount to bet',
  finaleEligible: true,
  buildRound(players) {
    return { public: { choices: ODD_EVEN_OPTIONS }, secret: { num: rand(1, 100) } };
  },
  resolve(entries, players, secret, isFinal, jackpotBefore) {
    const num = secret.num;
    const outcomeIdx = num % 2 === 0 ? 1 : 0; // 0 = Odd, 1 = Even
    const list = Object.entries(entries).map(([id, v]) => ({
      id, choice: Math.max(0, Math.min(1, (v && v.choice) || 0)), amount: money(Math.max(0, (v && v.amount) || 0)),
    }));
    const jackpotBonus = isFinal ? jackpotBefore : 0;
    const winners = list.filter((e) => e.choice === outcomeIdx && e.amount > 0);
    const bonusShare = winners.length ? money(jackpotBonus / winners.length) : 0;

    const deltas = {};
    const entryMeta = {};
    let jackpotDelta = 0;
    for (const e of list) {
      if (e.amount === 0) {
        deltas[e.id] = 0;
        entryMeta[e.id] = { label: `Picked ${ODD_EVEN_OPTIONS[e.choice]}, sat out`, role: 'neutral', roleLabel: 'No bet placed' };
      } else if (e.choice === outcomeIdx) {
        deltas[e.id] = money(e.amount + bonusShare);
        entryMeta[e.id] = { label: `Picked ${ODD_EVEN_OPTIONS[e.choice]}, bet ${fmtMoney(e.amount)}`, role: 'win', roleLabel: 'Correct!' };
      } else {
        deltas[e.id] = -e.amount;
        jackpotDelta += e.amount;
        entryMeta[e.id] = { label: `Picked ${ODD_EVEN_OPTIONS[e.choice]}, bet ${fmtMoney(e.amount)}`, role: 'lose', roleLabel: 'Wrong guess' };
      }
    }
    if (jackpotBonus && winners.length) jackpotDelta -= jackpotBonus;
    return {
      deltas, jackpotDelta: money(jackpotDelta), entryMeta,
      extraText: `The number was ${num} (${ODD_EVEN_OPTIONS[outcomeIdx]}).`,
    };
  },
};

// ---------- 10. TRUST OR BETRAY ----------
// Random pairs. Both split -> both win their bet. Both steal -> both lose their bet.
// One steals, one splits -> the stealer takes the splitter's bet, the splitter loses everything.
// Only offered when the room has an even number of players.
const TRUST_OPTIONS = ['🤝 Split', '🔪 Steal'];
const trustOrBetray = {
  id: 'trustOrBetray',
  title: 'Trust or Betray',
  blurb: "You're secretly paired with another random player. Both Split and you each win what you bet. Both Steal and you each lose what you bet. One steals while the other splits — the stealer takes the splitter's bet, the splitter loses everything.",
  inputType: 'choiceAndAmount',
  amountLabel: 'Amount to bet',
  evenPlayersOnly: true,
  buildRound(players) {
    const ids = shuffleArr(Object.keys(players));
    const pairs = [];
    for (let i = 0; i < ids.length; i += 2) pairs.push([ids[i], ids[i + 1]]);
    const pairNames = pairs.map(([a, b]) => [players[a] ? players[a].name : '?', players[b] ? players[b].name : '?']);
    return { public: { choices: TRUST_OPTIONS, pairNames }, secret: { pairs } };
  },
  resolve(entries, players, secret, isFinal, jackpotBefore) {
    const pairs = secret.pairs;
    const list = {};
    for (const [id, v] of Object.entries(entries)) {
      list[id] = { choice: Math.max(0, Math.min(1, (v && v.choice) || 0)), amount: money(Math.max(0, (v && v.amount) || 0)) };
    }
    const jackpotBonus = isFinal ? jackpotBefore : 0;
    const deltas = {};
    const entryMeta = {};
    let jackpotDelta = 0;
    const winnersForBonus = [];

    for (const [idA, idB] of pairs) {
      const a = list[idA] || { choice: 0, amount: 0 };
      const b = list[idB] || { choice: 0, amount: 0 };
      const aSteals = a.choice === 1;
      const bSteals = b.choice === 1;
      const aName = (players[idA] || {}).name || '?';
      const bName = (players[idB] || {}).name || '?';

      if (a.amount === 0 && b.amount === 0) {
        deltas[idA] = 0; deltas[idB] = 0;
        entryMeta[idA] = { label: 'Sat out', role: 'neutral', roleLabel: `Paired with ${bName}` };
        entryMeta[idB] = { label: 'Sat out', role: 'neutral', roleLabel: `Paired with ${aName}` };
      } else if (!aSteals && !bSteals) {
        deltas[idA] = a.amount; deltas[idB] = b.amount;
        if (a.amount > 0) winnersForBonus.push(idA);
        if (b.amount > 0) winnersForBonus.push(idB);
        entryMeta[idA] = { label: `Split, bet ${fmtMoney(a.amount)}`, role: 'win', roleLabel: `${bName} split too — mutual trust!` };
        entryMeta[idB] = { label: `Split, bet ${fmtMoney(b.amount)}`, role: 'win', roleLabel: `${aName} split too — mutual trust!` };
      } else if (aSteals && bSteals) {
        deltas[idA] = -a.amount; deltas[idB] = -b.amount;
        jackpotDelta += a.amount + b.amount;
        entryMeta[idA] = { label: `Stole, bet ${fmtMoney(a.amount)}`, role: 'lose', roleLabel: `${bName} stole too — mutual betrayal` };
        entryMeta[idB] = { label: `Stole, bet ${fmtMoney(b.amount)}`, role: 'lose', roleLabel: `${aName} stole too — mutual betrayal` };
      } else if (aSteals && !bSteals) {
        deltas[idA] = b.amount; deltas[idB] = -b.amount;
        if (b.amount > 0) winnersForBonus.push(idA);
        entryMeta[idA] = { label: `Stole, bet ${fmtMoney(a.amount)}`, role: 'win', roleLabel: `Betrayed ${bName} — took their bet!` };
        entryMeta[idB] = { label: `Split, bet ${fmtMoney(b.amount)}`, role: 'lose', roleLabel: `Betrayed by ${aName}` };
      } else {
        deltas[idB] = a.amount; deltas[idA] = -a.amount;
        if (a.amount > 0) winnersForBonus.push(idB);
        entryMeta[idB] = { label: `Stole, bet ${fmtMoney(b.amount)}`, role: 'win', roleLabel: `Betrayed ${aName} — took their bet!` };
        entryMeta[idA] = { label: `Split, bet ${fmtMoney(a.amount)}`, role: 'lose', roleLabel: `Betrayed by ${bName}` };
      }
    }

    if (jackpotBonus && winnersForBonus.length) {
      const bonusShare = money(jackpotBonus / winnersForBonus.length);
      for (const id of winnersForBonus) deltas[id] = money((deltas[id] || 0) + bonusShare);
      jackpotDelta -= jackpotBonus;
    }

    return {
      deltas, jackpotDelta: money(jackpotDelta), entryMeta,
      extraText: 'Every pair revealed their choice.',
    };
  },
};

const GAMES = [secondPlace, mysteryItem, crowdCall, ladderBreak, horseBetting, weatherBetting, diceDuel, luckyWheel, oddOrEven, trustOrBetray];
const GAMES_BY_ID = Object.fromEntries(GAMES.map((g) => [g.id, g]));

module.exports = { GAMES, GAMES_BY_ID, fmtMoney };
