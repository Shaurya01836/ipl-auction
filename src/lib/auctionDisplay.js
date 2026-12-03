export function getActivityResultPlayer(message, players) {
  if (['sold_card', 'sold', 'unsold'].includes(message.type) && message.metadata?.playerId) {
    return players.find(player => player.id === message.metadata.playerId);
  }
  // Solo and multiplayer rooms both store unsold results as plain log text.
  if ((message.type === 'log' || message.type === 'unsold') && message.text?.endsWith(' UNSOLD')) {
    const name = message.text.slice(0, -' UNSOLD'.length);
    return players.find(player => player.name === name);
  }
}

/**
 * Small, dependency-free helpers shared by auction screens.
 *
 * These functions deliberately distinguish "missing" from a real numeric zero.
 * Financial values are never coerced to a default when the value is genuinely 0.
 */

/**
 * Convert a value to a finite number, or return `fallback` when it is missing
 * or invalid. A genuine numeric 0 (or "0") is preserved.
 */
export const toFiniteNumber = (value, fallback = 0) => {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string' && value.trim() === '') return fallback;

  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  // Normalise -0 so callers and tests can rely on a single zero value.
  return numeric === 0 ? 0 : numeric;
};

/**
 * Round a numeric value to two decimal places (e.g. for purse and bid calculations).
 */
export const r2 = (value) => {
  const num = toFiniteNumber(value, 0);
  return Math.round((num + Number.EPSILON) * 100) / 100;
};

/**
 * Round a numeric value to four decimal places (e.g. £0.0325M = £32.5k in The Hundred).
 */
export const r4 = (value) => {
  const num = toFiniteNumber(value, 0);
  return Math.round((num + Number.EPSILON) * 10000) / 10000;
};

/**
 * Canonical overseas rule for Crick Auction:
 * - For The Hundred (`hundred` mode / `set === 'Hundred'`), only "ENG" is domestic.
 * - For all IPL modes, only "IND" is domestic.
 * Missing, empty, or any other country value is overseas.
 */
export const isOverseasPlayer = (player, auctionType = null) => {
  const domesticCountry =
    auctionType === 'hundred' || player?.set === 'Hundred' ? 'ENG' : 'IND';
  return player?.country !== domesticCountry;
};

const lookupPlayer = (id, playerIndex) => {
  if (!playerIndex) return null;
  if (typeof playerIndex.get === 'function') return playerIndex.get(id) ?? null;
  if (Array.isArray(playerIndex)) {
    return playerIndex.find((player) => player?.id === id) ?? null;
  }
  return playerIndex[id] ?? null;
};

/**
 * Resolve a saved squad entry (string id or { id, bid }) against the canonical
 * player list. If the canonical record cannot be found, the entry itself is
 * returned so its own country (if any) can be used.
 */
export const resolveSquadPlayer = (entry, playerIndex) => {
  if (entry === null || entry === undefined) return null;
  if (typeof entry === 'string') return lookupPlayer(entry, playerIndex);
  if (typeof entry !== 'object') return null;

  if (entry.id) {
    return lookupPlayer(entry.id, playerIndex) ?? entry;
  }

  return entry;
};

/**
 * Count overseas players in a saved squad. Unresolvable entries have no
 * country, so the canonical rule counts them as overseas.
 */
export const countOverseas = (squad, playerIndex, auctionType = null) => {
  if (!Array.isArray(squad)) return 0;

  return squad.reduce((count, entry) => {
    if (entry === null || entry === undefined) return count;
    return count + (isOverseasPlayer(resolveSquadPlayer(entry, playerIndex), auctionType) ? 1 : 0);
  }, 0);
};

/**
 * Format a crore value for display. Returns an em dash for missing or invalid
 * values; a genuine zero is shown as 0.00 (or 0.0 with digits = 1).
 */
export const formatCrores = (value, digits = 2) => {
  const numeric = toFiniteNumber(value, null);
  return numeric === null ? '—' : numeric.toFixed(digits);
};

/**
 * Format a purse/bid value with the appropriate currency unit for the mode
 * (£M for The Hundred, ₹ Cr for IPL modes).
 */
export const formatPurse = (value, auctionType = null, digits = 2) => {
  const numeric = toFiniteNumber(value, null);
  if (numeric === null) return '—';
  if (auctionType === 'hundred') {
    if (numeric === 0 || Math.abs(numeric) >= 1) {
      return `£${numeric.toFixed(digits)}M`;
    }
    const k = r4(numeric * 1000);
    const kText = Math.abs(k - Math.round(k)) < 0.01 ? String(Math.round(k)) : String(Number(k.toFixed(1)));
    return `£${kText}k`;
  }
  return `₹${numeric.toFixed(digits)} Cr`;
};

/**
 * Compute how much a team has spent. Prefer an explicitly stored `spent` value
 * (including 0), otherwise derive it from budget minus remaining budget.
 * Returns null when there is not enough information.
 */
export const computeTeamSpent = ({ budget, budgetRemaining, spent } = {}) => {
  const storedSpent = toFiniteNumber(spent, null);
  if (storedSpent !== null) return Math.max(0, storedSpent);

  const remaining = toFiniteNumber(budgetRemaining, null);
  if (remaining === null) return null;

  const totalBudget = toFiniteNumber(budget, 120);
  return Math.max(0, totalBudget - remaining);
};

/**
 * Frozen remaining time for a paused lot. A server-side host-disconnect pause
 * stores pausedAt instead of remainingMs, so derive it from timerEndsAt.
 */
export const pausedRemainingMs = (live) => {
  if (!live) return 0;
  if (live.remainingMs != null) return Math.max(0, toFiniteNumber(live.remainingMs, 0));
  if (live.pausedAt != null) {
    return Math.max(0, toFiniteNumber(live.timerEndsAt, 0) - toFiniteNumber(live.pausedAt, 0));
  }
  return 0;
};

/**
 * Clamp a countdown to the configured timer range.
 */
export const clampTimer = (secondsLeft, totalSeconds) => {
  const total = toFiniteNumber(totalSeconds, 0);
  if (total <= 0) return 0;

  const seconds = toFiniteNumber(secondsLeft, 0);
  return Math.min(total, Math.max(0, seconds));
};

/**
 * Convert a countdown into a 0-100 progress percentage.
 */
export const timerProgress = (secondsLeft, totalSeconds) => {
  const total = toFiniteNumber(totalSeconds, 0);
  if (total <= 0) return 0;

  return (clampTimer(secondsLeft, total) / total) * 100;
};

/**
 * Decide whether a scroll container should follow new content. Used by chat so
 * a user reading older messages is not pulled back to the bottom.
 */
export const shouldStickToBottom = (
  scrollHeight,
  scrollTop,
  clientHeight,
  threshold = 48,
) => {
  const height = toFiniteNumber(scrollHeight, 0);
  const top = toFiniteNumber(scrollTop, 0);
  const viewport = toFiniteNumber(clientHeight, 0);

  return height - top - viewport <= threshold;
};

const NATIONALITY_JERSEY_COLORS = {
  IND: { primary: '#1d5fd6', shade: '#1648ad', accent: '#fbaf5d', text: '#fde4b4' },
  AUS: { primary: '#eab308', shade: '#ca8a04', accent: '#15803d', text: '#052e16' },
  ENG: { primary: '#b91c1c', shade: '#991b1b', accent: '#1e3a8a', text: '#ffffff' },
  SA: { primary: '#15803d', shade: '#166534', accent: '#facc15', text: '#fef08a' },
  RSA: { primary: '#15803d', shade: '#166534', accent: '#facc15', text: '#fef08a' },
  NZ: { primary: '#3f3f46', shade: '#27272a', accent: '#cbd5e1', text: '#f8fafc' },
  WI: { primary: '#7f1d1d', shade: '#631717', accent: '#fbbf24', text: '#fef3c7' },
  SL: { primary: '#1e3a8a', shade: '#172554', accent: '#facc15', text: '#fde047' },
  AFG: { primary: '#1d4ed8', shade: '#1e40af', accent: '#dc2626', text: '#ffffff' },
  BAN: { primary: '#166534', shade: '#14532d', accent: '#dc2626', text: '#ffffff' },
  PAK: { primary: '#15803d', shade: '#14532d', accent: '#bef264', text: '#ffffff' },
  IRE: { primary: '#059669', shade: '#047857', accent: '#1e293b', text: '#ffffff' },
  ZIM: { primary: '#dc2626', shade: '#b91c1c', accent: '#facc15', text: '#ffffff' },
  NED: { primary: '#ea580c', shade: '#c2410c', accent: '#1e3a8a', text: '#ffffff' },
  SCO: { primary: '#312e81', shade: '#1e1b4b', accent: '#e2e8f0', text: '#ffffff' },
  DEFAULT: { primary: '#2563eb', shade: '#1d4ed8', accent: '#94a3b8', text: '#f8fafc' },
};

const SHORT_JERSEY_NAMES = {
  'bhuvneshwar kumar': 'BHUVI',
  'ravichandran ashwin': 'ASHWIN',
  'rahmanullah gurbaz': 'GURBAZ',
  'naveen-ul-haq': 'NAVEEN',
  'lakshmipathy balaji': 'BALAJI',
  'tillakaratne dilshan': 'DILSHAN',
  'subramaniam badrinath': 'BADRI',
  'prabhsimran singh': 'PRABH',
  'ramakrishna ghosh': 'GHOSH',
  'yashvardhan dalal': 'DALAL',
  'r.s.ambrish': 'AMBRISH',
  'gurkeerat singh mann': 'MANN',
};

/**
 * Generate a client-side SVG cricket jersey avatar using nationality colors and player first/short name.
 * Zero external network calls (eliminates external dicebear dependencies).
 */
export const getPlayerAvatar = (name = 'Player', country = '') => {
  const cleanName = typeof name === 'string' && name.trim() ? name.trim() : 'Player';
  const parts = cleanName.split(/\s+/).filter(Boolean);
  const first = parts[0] || 'Player';
  const last = parts[parts.length - 1] || first;
  const shortMapped = SHORT_JERSEY_NAMES[cleanName.toLowerCase()];
  const rawLabel = shortMapped || (first.length > 9 && last.length <= 9 ? last : first);
  const label = rawLabel.slice(0, 9).toUpperCase();
  const fontSize = label.length <= 3 ? 11 : label.length <= 5 ? 8.5 : label.length <= 7 ? 6.8 : 5.5;

  const code = typeof country === 'string' ? country.trim().toUpperCase() : '';
  const kit = NATIONALITY_JERSEY_COLORS[code] || NATIONALITY_JERSEY_COLORS.DEFAULT;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><clipPath id="j"><path d="M33 16 L43 16 L44 20 L56 20 L57 16 L67 16 L90 33 L80 50 L73 44 L73 86 L27 86 L27 44 L20 50 L10 33 Z"/></clipPath><pattern id="m" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M0 6 L6 0 M-1 1 L1 -1 M5 7 L7 5" stroke="#ffffff" stroke-width="0.7" opacity="0.1"/></pattern></defs><g clip-path="url(#j)"><rect width="100" height="100" fill="${kit.primary}"/><rect x="50" y="0" width="50" height="100" fill="${kit.shade}" opacity="0.45"/><polygon points="27,86 73,26 73,42 38,86" fill="#ffffff" opacity="0.08"/><rect width="100" height="100" fill="url(#m)"/><path d="M33 16 L43 16 L43 21 L17 42 L10 33 Z" fill="${kit.accent}"/><path d="M41 16 L44 21 L56 21 L59 16" fill="none" stroke="${kit.accent}" stroke-width="2.2" stroke-linejoin="round"/><line x1="12" y1="36" x2="21" y2="49" stroke="${kit.accent}" stroke-width="2.5"/><line x1="88" y1="36" x2="79" y2="49" stroke="${kit.accent}" stroke-width="2.5"/></g><text x="50" y="59" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif" font-weight="900" font-size="${fontSize}" letter-spacing="0.2" fill="${kit.text}" text-anchor="middle" dominant-baseline="middle">${label}</text></svg>`;

  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

/**
 * Compute team balance adjusted rating (0-99) for a squad based on player data.
 * Penalizes one-dimensional / batting-heavy squads lacking bowling options or keepers,
 * rewarding balanced, well-rounded sides so a balanced team wins.
 */
export const computeSquadDepartmentBalance = (playersWithInfo = [], isDisqualified = false, auctionType = 'mega') => {
  if (isDisqualified || playersWithInfo.length === 0) {
    return {
      rawAvgRating: 0,
      balancedRating: 0,
      balanceScore: 0,
      balanceAdjustment: 0,
      balanceVerdict: isDisqualified ? 'Disqualified' : 'Empty',
    };
  }

  const isSprint5 = auctionType === 'sprint5';
  const coreSize = isSprint5 ? 5 : 11;
  const maxOsInXI = isSprint5 ? 2 : 4;
  const modeHint = auctionType === 'hundred' ? 'hundred' : null;
  const ratedPlayers = playersWithInfo
    .filter((p) => typeof p.rating === 'number' && p.rating > 0)
    .sort((a, b) => b.rating - a.rating);

  // Respect Playing XI overseas cap (max 4 overseas in XI, 2 in 5-Player Sprint)
  const corePlayers = [];
  const deferredOs = [];
  let coreOsCount = 0;
  for (const p of ratedPlayers) {
    if (corePlayers.length >= coreSize) break;
    if (isOverseasPlayer(p, modeHint)) {
      if (coreOsCount < maxOsInXI) {
        corePlayers.push(p);
        coreOsCount++;
      } else {
        deferredOs.push(p);
      }
    } else {
      corePlayers.push(p);
    }
  }
  while (corePlayers.length < coreSize && deferredOs.length > 0) {
    corePlayers.push(deferredOs.shift());
  }

  const rawAvgRating = corePlayers.length > 0
    ? Number((corePlayers.reduce((sum, p) => sum + p.rating, 0) / corePlayers.length).toFixed(1))
    : 70;
  const benchCount = Math.max(0, ratedPlayers.length - coreSize);
  const benchBonus = Number(Math.min(1.2, benchCount * 0.12).toFixed(2));

  const bats = playersWithInfo.filter((p) => p.role === 'Batsman');
  const bowls = playersWithInfo.filter((p) => p.role === 'Bowler');
  const ars = playersWithInfo.filter((p) => p.role === 'All-Rounder');
  const wks = playersWithInfo.filter((p) => p.role === 'Wicket-Keeper');

  const calcAvg = (list) => {
    const rated = list.filter((p) => typeof p.rating === 'number' && p.rating > 0);
    return rated.length > 0
      ? Number((rated.reduce((sum, p) => sum + p.rating, 0) / rated.length).toFixed(1))
      : null;
  };

  const batAvg = calcAvg(bats);
  const bowlAvg = calcAvg(bowls);
  const arAvg = calcAvg(ars);
  const wkAvg = calcAvg(wks);

  const bowlingOptions = bowls.length + ars.length;
  const battingOptions = bats.length + wks.length + ars.length;
  const keeperCount = wks.length;

  let balanceAdjustment = benchBonus;

  // 1. Wicketkeeper requirement (a viable cricket XI must have a keeper)
  if (keeperCount === 0) {
    balanceAdjustment -= 4.0;
  } else {
    balanceAdjustment += 0.5;
  }

  // 2. Bowling attack depth (scaled for 5-Player Sprint vs full XI formats)
  if (isSprint5) {
    if (bowlingOptions === 0) balanceAdjustment -= 10.0;
    else if (bowlingOptions === 1) balanceAdjustment -= 3.5;
    else if (bowlingOptions === 2) balanceAdjustment += 1.0;
    else balanceAdjustment += 2.0;
  } else {
    if (bowlingOptions === 0) {
      balanceAdjustment -= 12.0;
    } else if (bowlingOptions === 1) {
      balanceAdjustment -= 8.0;
    } else if (bowlingOptions === 2) {
      balanceAdjustment -= 5.0;
    } else if (bowlingOptions === 3) {
      balanceAdjustment -= 2.0;
    } else if (bowlingOptions >= 5) {
      balanceAdjustment += 2.0;
    } else if (bowlingOptions >= 4) {
      balanceAdjustment += 1.0;
    }
  }

  // 3. Batting depth
  if (isSprint5) {
    if (battingOptions < 3) balanceAdjustment -= 5.0;
    else if (battingOptions >= 4) balanceAdjustment += 1.0;
  } else {
    if (battingOptions < 4) {
      balanceAdjustment -= 6.0;
    } else if (battingOptions >= 6) {
      balanceAdjustment += 1.0;
    }
  }

  // 4. All-Rounder flexibility
  if (isSprint5) {
    if (ars.length >= 1) balanceAdjustment += 1.5;
  } else if (ars.length >= 2) {
    balanceAdjustment += 1.5;
  } else if (ars.length === 1) {
    balanceAdjustment += 0.5;
  }

  // 5. Batting vs Bowling department parity
  const batUnitAvg = calcAvg([...bats, ...wks]) ?? rawAvgRating;
  const bowlUnitAvg = bowlAvg ?? (arAvg ? arAvg * 0.9 : 60);
  const parityGap = Math.abs(batUnitAvg - bowlUnitAvg);
  if (parityGap > 8) {
    balanceAdjustment -= Number(((parityGap - 8) * 0.35).toFixed(1));
  }

  // 6. Tactical phase coverage (Powerplay, Middle-Overs Spin, Death Bowling, Finishing)
  const allTraits = new Set();
  for (const p of playersWithInfo) {
    if (Array.isArray(p?.traits)) {
      for (const tr of p.traits) allTraits.add(tr);
    }
  }
  const tacticalCoverage = {
    hasDeathBowler: allTraits.has('Death Specialist'),
    hasPowerplayBowler: allTraits.has('Powerplay Bowler'),
    hasSpinner: allTraits.has('Wrist Spinner') || allTraits.has('Finger Spinner') || allTraits.has('Spin All-Rounder'),
    hasFinisher: allTraits.has('Finisher'),
    hasOpener: allTraits.has('Powerplay Opener'),
    hasMiddleAccelerator: allTraits.has('Middle-Overs Accelerator') || allTraits.has('Spin Basher'),
  };
  if (allTraits.size > 0) {
    if (tacticalCoverage.hasDeathBowler) balanceAdjustment += 0.5;
    if (tacticalCoverage.hasPowerplayBowler) balanceAdjustment += 0.5;
    if (tacticalCoverage.hasSpinner) balanceAdjustment += 0.5;
    if (tacticalCoverage.hasFinisher) balanceAdjustment += 0.5;
    if (tacticalCoverage.hasMiddleAccelerator) balanceAdjustment += 0.5;
    if (playersWithInfo.length >= 8) {
      if (!tacticalCoverage.hasDeathBowler) balanceAdjustment -= 1.0;
      if (!tacticalCoverage.hasFinisher) balanceAdjustment -= 0.5;
    }
  }

  const calculatedScore = Number((rawAvgRating + balanceAdjustment).toFixed(1));
  const balancedRating = Math.min(99, Math.max(45, calculatedScore));

  return {
    rawAvgRating,
    balancedRating,
    balanceScore: balancedRating,
    balanceAdjustment: Number(balanceAdjustment.toFixed(1)),
    balanceVerdict: balanceAdjustment >= 0 ? 'Well-Balanced' : 'Imbalanced',
    batAvg,
    bowlAvg,
    arAvg,
    wkAvg,
    batCount: bats.length,
    bowlCount: bowls.length,
    arCount: ars.length,
    wkCount: wks.length,
    tacticalCoverage,
  };
};

export const computeBalancedSquadRating = computeSquadDepartmentBalance;

