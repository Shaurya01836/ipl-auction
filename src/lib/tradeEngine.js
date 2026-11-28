import { ALL_PLAYERS } from './auctionRules.js';
import { countOverseas, isOverseasPlayer, r2, r4, toFiniteNumber } from './auctionDisplay.js';
import { computeBotValuation } from './botEngine.js';
import { getTeamBotName } from '../data/teams.js';

const roundForMode = (val, auctionType) =>
  auctionType === 'hundred' ? r4(val) : r2(val);

/**
 * Computes a bounded valuation multiplier (0.88–1.35) from career T20/IPL stats.
 */
export function computeStatsMultiplier(player) {
  const s = player?.stats;
  if (!s || typeof s !== 'object') return 1.0;

  let bonus = 0;
  const matches = toFiniteNumber(s.matches, 0);
  const runs = toFiniteNumber(s.runs, 0);
  const avg = toFiniteNumber(s.avg, 0);
  const sr = toFiniteNumber(s.sr, 0);
  const wickets = toFiniteNumber(s.wickets, 0);
  const econ = toFiniteNumber(s.econ, 0);

  if (matches >= 100) bonus += 0.08;
  else if (matches >= 50) bonus += 0.04;

  if (runs >= 3500) bonus += 0.10;
  else if (runs >= 1500) bonus += 0.05;

  if (sr >= 145) bonus += 0.07;
  else if (sr >= 135) bonus += 0.03;
  else if (sr > 0 && sr < 115) bonus -= 0.04;

  if (runs >= 500 && avg >= 32) bonus += 0.05;

  if (wickets >= 100) bonus += 0.12;
  else if (wickets >= 40) bonus += 0.06;

  if (econ > 0 && econ <= 7.5) bonus += 0.08;
  else if (econ > 0 && econ <= 8.2) bonus += 0.04;
  else if (econ >= 9.5) bonus -= 0.05;

  return Math.max(0.88, Math.min(1.35, 1 + bonus));
}

export function formatPlayerStatSnippet(player) {
  const s = player?.stats;
  if (!s || typeof s !== 'object') return '';
  const runs = toFiniteNumber(s.runs, 0);
  const wickets = toFiniteNumber(s.wickets, 0);
  const sr = toFiniteNumber(s.sr, 0);
  const econ = toFiniteNumber(s.econ, 0);

  if (player?.role === 'All-Rounder' && runs > 0 && wickets > 0) {
    return `${runs}R, ${wickets}W`;
  }
  if (wickets > 0 && (player?.role === 'Bowler' || wickets >= 20)) {
    return econ > 0 ? `${wickets}W • ${econ.toFixed(2)} Econ` : `${wickets}W`;
  }
  if (runs > 0) {
    return sr > 0 ? `${runs}R • ${sr.toFixed(1)} SR` : `${runs}R`;
  }
  const matches = toFiniteNumber(s.matches, 0);
  return matches > 0 ? `${matches}M` : '';
}

const resolveSquadEntries = (squad = []) =>
  squad.map((entry) => {
    const id = typeof entry === 'string' ? entry : entry?.id;
    const base = ALL_PLAYERS.find((p) => p.id === id);
    const obj = typeof entry === 'object' && entry ? entry : {};
    return {
      ...(base || {}),
      ...obj,
      id,
      name: obj.name || base?.name || id,
      role: obj.role || base?.role || 'Batsman',
      country: obj.country || base?.country || 'IND',
      bid: toFiniteNumber(obj.bid ?? obj.price ?? base?.basePrice, 0),
    };
  });

/**
 * Validates an official IPL-style trade (All-Cash or Player-for-Player Swap)
 * against purse, squad capacity, and overseas limits for both teams.
 */
export function validateTradeOffer({
  fromTeam,
  toTeam,
  offerPlayerIds = [],
  requestPlayerIds = [],
  squadLimit = 25,
  overseasLimit = 8,
  auctionType = null,
}) {
  if (!fromTeam || !toTeam) return { valid: false, error: 'Select both franchises to trade.' };
  if (fromTeam.teamId === toTeam.teamId) {
    return { valid: false, error: 'Cannot trade with your own franchise.' };
  }

  const offerIds = [...new Set(offerPlayerIds.filter(Boolean))];
  const requestIds = [...new Set(requestPlayerIds.filter(Boolean))];
  if (offerIds.length === 0 && requestIds.length === 0) {
    return { valid: false, error: 'Select at least one player to trade.' };
  }
  if (requestIds.length === 0) {
    return { valid: false, error: 'Select at least one player to acquire.' };
  }

  const fromSquad = resolveSquadEntries(fromTeam.squad);
  const toSquad = resolveSquadEntries(toTeam.squad);

  const offerPlayers = offerIds.map((id) => fromSquad.find((p) => p.id === id)).filter(Boolean);
  const requestPlayers = requestIds.map((id) => toSquad.find((p) => p.id === id)).filter(Boolean);

  if (offerPlayers.length !== offerIds.length) {
    return { valid: false, error: 'One or more offered players are no longer in your squad.' };
  }
  if (requestPlayers.length !== requestIds.length) {
    return { valid: false, error: 'One or more requested players are no longer in the target squad.' };
  }

  const reacquired = requestPlayers.find((p) => p.isTraded && p.tradedFrom === fromTeam.teamId);
  if (reacquired) {
    return { valid: false, error: `${reacquired.name} was already traded from ${fromTeam.teamId} — cannot trade the same player back.` };
  }
  const returned = offerPlayers.find((p) => p.isTraded && p.tradedFrom === toTeam.teamId);
  if (returned) {
    return { valid: false, error: `${returned.name} was already traded from ${toTeam.teamId} — cannot trade the same player back.` };
  }

  const outgoingValue = roundForMode(
    offerPlayers.reduce((sum, p) => sum + toFiniteNumber(p.bid, 0), 0),
    auctionType,
  );
  const incomingValue = roundForMode(
    requestPlayers.reduce((sum, p) => sum + toFiniteNumber(p.bid, 0), 0),
    auctionType,
  );
  const fromNetCost = roundForMode(incomingValue - outgoingValue, auctionType);
  const toNetCost = roundForMode(-fromNetCost, auctionType);

  const fromBudget = toFiniteNumber(fromTeam.budgetRemaining, 0);
  const toBudget = toFiniteNumber(toTeam.budgetRemaining, 0);
  const fromNewBudget = roundForMode(fromBudget - fromNetCost, auctionType);
  const toNewBudget = roundForMode(toBudget - toNetCost, auctionType);

  if (fromNewBudget < 0) {
    return { valid: false, error: `Insufficient purse for ${fromTeam.teamId}.` };
  }
  if (toNewBudget < 0) {
    return { valid: false, error: `${toTeam.teamId} does not have enough purse to cover this trade.` };
  }

  const fromNewSquad = [
    ...fromSquad.filter((p) => !offerIds.includes(p.id)),
    ...requestPlayers,
  ];
  const toNewSquad = [
    ...toSquad.filter((p) => !requestIds.includes(p.id)),
    ...offerPlayers,
  ];

  if (fromNewSquad.length > squadLimit) {
    return { valid: false, error: `${fromTeam.teamId} would exceed the ${squadLimit}-player squad limit.` };
  }
  if (toNewSquad.length > squadLimit) {
    return { valid: false, error: `${toTeam.teamId} would exceed the ${squadLimit}-player squad limit.` };
  }

  const modeHint = auctionType === 'hundred' ? 'hundred' : null;
  const fromNewOs = countOverseas(fromNewSquad, ALL_PLAYERS, modeHint);
  const toNewOs = countOverseas(toNewSquad, ALL_PLAYERS, modeHint);

  if (fromNewOs > overseasLimit) {
    return { valid: false, error: `${fromTeam.teamId} would exceed the ${overseasLimit}-overseas limit.` };
  }
  if (toNewOs > overseasLimit) {
    return { valid: false, error: `${toTeam.teamId} would exceed the ${overseasLimit}-overseas limit.` };
  }

  return {
    valid: true,
    offerPlayers,
    requestPlayers,
    outgoingValue,
    incomingValue,
    fromNetCost,
    toNetCost,
    fromNewBudget,
    toNewBudget,
    fromNewSquadCount: fromNewSquad.length,
    toNewSquadCount: toNewSquad.length,
    fromNewOs,
    toNewOs,
  };
}

/**
 * Applies a validated trade immutably across a teams array.
 */
export function applyTradeToTeams(teams, {
  fromTeamId,
  toTeamId,
  offerPlayers,
  requestPlayers,
  fromNetCost,
  auctionType = null,
}) {
  const offerIds = new Set(offerPlayers.map((p) => p.id));
  const requestIds = new Set(requestPlayers.map((p) => p.id));

  return teams.map((t) => {
    if (t.teamId !== fromTeamId && t.teamId !== toTeamId) return t;

    const isFrom = t.teamId === fromTeamId;
    const removedIds = isFrom ? offerIds : requestIds;
    const addedRaw = isFrom ? requestPlayers : offerPlayers;
    const sourceTeamId = isFrom ? toTeamId : fromTeamId;
    const netCost = isFrom ? fromNetCost : -fromNetCost;

    const remainingSquad = (t.squad || []).filter((entry) => {
      const id = typeof entry === 'string' ? entry : entry?.id;
      return !removedIds.has(id);
    });
    const addedEntries = addedRaw.map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role,
      bid: p.bid,
      team: t.teamId,
      isTraded: true,
      tradedFrom: sourceTeamId,
    }));

    const newBudget = Math.max(0, roundForMode(toFiniteNumber(t.budgetRemaining, 0) - netCost, auctionType));
    const newSpent = Math.max(0, roundForMode(toFiniteNumber(t.spent, 0) + netCost, auctionType));

    return {
      ...t,
      squad: [...remainingSquad, ...addedEntries],
      budgetRemaining: newBudget,
      spent: newSpent,
    };
  });
}

/**
 * Evaluates whether an AI GM accepts a trade offer based on player valuations,
 * role deficits, franchise core protection, and purse relief, returning a
 * realistic, human-like GM response message.
 */
export function evaluateBotTradeOffer({
  botTeam,
  offerPlayers = [],
  requestPlayers = [],
  squadLimit = 25,
  initialBudget = 120,
  randomFn = Math.random,
}) {
  const gmName = botTeam?.botName || getTeamBotName(botTeam?.teamId) || `${botTeam?.teamId || 'AI'} GM`;
  if (!botTeam || requestPlayers.length === 0) {
    return { accepted: false, gmName, reason: `${gmName}: Pick at least one player from our squad so we can talk numbers.` };
  }

  const resolvedSquad = resolveSquadEntries(botTeam.squad);
  const roleCounts = resolvedSquad.reduce((acc, p) => {
    acc[p.role] = (acc[p.role] || 0) + 1;
    return acc;
  }, {});

  const deterministicRng = () => 0.55;
  const valueOf = (p) =>
    computeBotValuation({
      player: p,
      botTeam,
      squadLimit,
      budgetRemaining: toFiniteNumber(botTeam.budgetRemaining, initialBudget),
      initialBudget,
      randomFn: deterministicRng,
    });

  // Protect sole wicket-keeper unless another keeper is coming back
  const requestedKeepers = requestPlayers.filter((p) => p.role === 'Wicket-Keeper').length;
  const offeredKeepers = offerPlayers.filter((p) => p.role === 'Wicket-Keeper').length;
  const currentKeepers = roleCounts['Wicket-Keeper'] || 0;
  if (currentKeepers > 0 && currentKeepers - requestedKeepers + offeredKeepers <= 0) {
    const wkName = requestPlayers.find((p) => p.role === 'Wicket-Keeper')?.name || 'our keeper';
    return {
      accepted: false,
      gmName,
      reason: `${gmName} (${botTeam.teamId}): We'd love to deal, but ${wkName} is our only Wicket-Keeper — send a keeper back in the swap and we'll talk!`,
    };
  }

  const outgoingValue = requestPlayers.reduce((sum, p) => {
    const ratingScore = Math.max(0, (toFiniteNumber(p.rating, 75) - 60) * 0.6);
    const coreBonus = toFiniteNumber(p.rating, 75) >= 89 ? 1.08 : 1.0;
    const statsMult = computeStatsMultiplier(p);
    return sum + Math.max(toFiniteNumber(p.bid, 0), valueOf(p), ratingScore) * coreBonus * statsMult;
  }, 0);

  let neededRoleFound = null;
  const incomingValue = offerPlayers.reduce((sum, p) => {
    const ratingScore = Math.max(0, (toFiniteNumber(p.rating, 75) - 60) * 0.6);
    const coreBonus = toFiniteNumber(p.rating, 75) >= 89 ? 1.08 : 1.0;
    const statsMult = computeStatsMultiplier(p);
    const count = roleCounts[p.role] || 0;
    const fillsGap = (p.role === 'Wicket-Keeper' && count === 0) || (count <= 2 && resolvedSquad.length >= 6);
    if (fillsGap && !neededRoleFound) neededRoleFound = p.role;
    const needMult = fillsGap ? 1.15 : 1.0;
    return sum + Math.max(toFiniteNumber(p.bid, 0), valueOf(p), ratingScore) * coreBonus * statsMult * needMult;
  }, 0);

  const salaryRelief = requestPlayers.reduce((s, p) => s + toFiniteNumber(p.bid, 0), 0)
    - offerPlayers.reduce((s, p) => s + toFiniteNumber(p.bid, 0), 0);

  const botNeedsPurse = toFiniteNumber(botTeam.budgetRemaining, 0) < initialBudget * 0.22;
  const effectiveOffer = incomingValue + (salaryRelief > 0 ? salaryRelief * (botNeedsPurse ? 0.78 : 0.45) : 0);

  const targetPlayer = requestPlayers[0];
  const targetName = targetPlayer?.name || 'that player';
  const targetStats = formatPlayerStatSnippet(targetPlayer);
  const targetLabel = targetStats ? `${targetName} (${targetStats})` : targetName;
  const offeredName = offerPlayers[0]?.name || '';

  const roll = typeof randomFn === 'function' ? randomFn() : 0.5;
  const ratio = outgoingValue > 0 ? effectiveOffer / outgoingValue : 1;

  // Hard floor: never let an AI GM trade away a player for a terrible/worst-value return
  if (ratio < 0.74) {
    return {
      accepted: false,
      gmName,
      reason: `${gmName} (${botTeam.teamId}): Hard to do that one — ${targetLabel} carries too much impact for our XI compared to what's coming back.`,
    };
  }

  // Fair or favourable value: accept (with rare cold-feet hesitation only in the tight 0.88–0.92 band)
  if (ratio >= 0.92 || (ratio >= 0.88 && roll < 0.85)) {
    if (offerPlayers.length === 0) {
      return {
        accepted: true,
        gmName,
        reason: `${gmName} (${botTeam.teamId}): Deal done! Letting ${targetName} move frees up room in our purse for the rest of the squad.`,
      };
    }
    if (neededRoleFound) {
      return {
        accepted: true,
        gmName,
        reason: `${gmName} (${botTeam.teamId}): Shake on it! ${offeredName} fills our ${neededRoleFound} spot nicely — happy to send ${targetName} your way.`,
      };
    }
    return {
      accepted: true,
      gmName,
      reason: `${gmName} (${botTeam.teamId}): Fair swap for both camps! ${offeredName} for ${targetName} works well for our balance.`,
    };
  }

  // Human-like GM blunder / impulse gamble in the 0.74–0.88 zone (~25% chance)
  if (ratio >= 0.74 && roll < 0.25 && (offerPlayers.length > 0 || toFiniteNumber(targetPlayer?.rating, 75) < 85)) {
    return {
      accepted: true,
      gmName,
      blunder: true,
      reason: `${gmName} (${botTeam.teamId}): You drive a hard bargain — our analysts might question this, but we're backing ${offeredName || 'the purse flexibility'} and shaking hands on ${targetLabel}!`,
    };
  }

  if (offerPlayers.length === 0 && (toFiniteNumber(targetPlayer?.rating, 75) >= 85 || computeStatsMultiplier(targetPlayer) >= 1.20)) {
    return {
      accepted: false,
      gmName,
      reason: `${gmName} (${botTeam.teamId}): Appreciate the cash offer, but ${targetLabel} is a key starter for us — we'd need a proven player back in exchange.`,
    };
  }

  return {
    accepted: false,
    gmName,
    reason: `${gmName} (${botTeam.teamId}): Very close! We rate ${targetLabel} slightly higher right now — add one more squad piece or upgrade the swap and we're in.`,
  };
}
