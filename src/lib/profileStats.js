import { ALL_PLAYERS } from './auctionRules.js';
import { computeSquadDepartmentBalance, computeTeamSpent, resolveSquadPlayer, toFiniteNumber } from './auctionDisplay.js';
import { listLocalSoloRooms } from './localAuctionEngine.js';

export const LEAGUE_TIERS = [
  { name: 'Rookie', short: 'Rookie', min: 0, max: 50, color: 'text-slate-300', badgeBg: 'bg-slate-500/15 border-slate-500/30 text-slate-200' },
  { name: 'Contender', short: 'Contender', min: 50, max: 150, color: 'text-sky-300', badgeBg: 'bg-sky-500/15 border-sky-500/30 text-sky-300' },
  { name: 'Tactician', short: 'Tactician', min: 150, max: 350, color: 'text-emerald-300', badgeBg: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300' },
  { name: 'Franchise Pro', short: 'Pro', min: 350, max: 700, color: 'text-purple-300', badgeBg: 'bg-purple-500/15 border-purple-500/30 text-purple-300' },
  { name: 'Hall of Fame', short: 'HOF', min: 700, max: null, color: 'text-amber-300', badgeBg: 'bg-amber-500/15 border-amber-500/40 text-amber-300' },
];

export function getLeagueTier(leaguePoints = 0) {
  const pts = Math.max(0, toFiniteNumber(leaguePoints, 0));
  const idx = [...LEAGUE_TIERS].reverse().findIndex((t) => pts >= t.min);
  const tierIdx = idx === -1 ? 0 : LEAGUE_TIERS.length - 1 - idx;
  const tier = LEAGUE_TIERS[tierIdx];
  const nextTier = LEAGUE_TIERS[tierIdx + 1] || null;
  if (tier.max === null) {
    return { ...tier, points: pts, nextTierName: null, nextTierPoints: null, progressPct: 100 };
  }
  const span = tier.max - tier.min;
  const progressPct = Math.min(100, Math.max(0, Math.round(((pts - tier.min) / span) * 100)));
  return { ...tier, points: pts, nextTierName: nextTier?.name || null, nextTierPoints: tier.max, progressPct };
}

export function getPointsForRank(rank) {
  if (rank === 1) return 25;
  if (rank === 2) return 18;
  if (rank === 3) return 15;
  if (rank === 4) return 12;
  return 5;
}

/**
 * Ranks all teams in a completed auction and returns the target team's finish.
 * Uses AI Scout scores when available, otherwise deterministic squad department balance.
 */
export function computeAuctionFinish(teams = [], targetTeamId, aiAnalysis = null) {
  if (!Array.isArray(teams) || teams.length === 0 || !targetTeamId) {
    return null;
  }

  const aiScoreMap = new Map();
  if (Array.isArray(aiAnalysis?.teams)) {
    for (const entry of aiAnalysis.teams) {
      if (entry?.teamId && typeof entry.score === 'number') {
        aiScoreMap.set(entry.teamId, entry.score);
      }
    }
  }
  const aiWinnerId = aiAnalysis?.winner?.teamId || null;

  const scored = teams.map((t) => {
    const teamId = t.teamId || t.team_id;
    const rawSquad = Array.isArray(t.squad) ? t.squad : [];
    const resolved = rawSquad.map((entry) => resolveSquadPlayer(entry, ALL_PLAYERS)).filter(Boolean);
    const deterministic = computeSquadDepartmentBalance(resolved).balancedRating;
    const aiScore = aiScoreMap.get(teamId);
    const rating = typeof aiScore === 'number' ? aiScore : deterministic;
    const isAiWinner = Boolean(aiWinnerId && teamId === aiWinnerId);
    return { teamId, rating, playerCount: resolved.length, isAiWinner };
  });

  scored.sort((a, b) => {
    if (a.isAiWinner !== b.isAiWinner) return a.isAiWinner ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return b.playerCount - a.playerCount;
  });

  const idx = scored.findIndex((s) => s.teamId === targetTeamId);
  if (idx === -1) return null;

  const rank = idx + 1;
  const rating = Number(scored[idx].rating.toFixed(1));
  return {
    rank,
    totalTeams: scored.length,
    is1st: rank === 1,
    isTop3: rank <= 3,
    isTop4: rank <= 4,
    rating,
    leaguePoints: getPointsForRank(rank),
  };
}

const normalizeLocalRooms = (userId, localRooms) =>
  (localRooms || [])
    .filter(({ state }) => {
      if (!state || !state.id) return false;
      if (!userId) return true;
      return (
        !state.hostId ||
        state.hostId === userId ||
        String(state.hostId).startsWith('guest_') ||
        (state.players || []).some((p) => p?.id === userId)
      );
    })
    .map(({ state, savedAt }) => {
      const teams = state.roomTeams || state.teams || [];
      const humanTeam =
        teams.find((t) => t.userId === state.hostId) ||
        teams.find((t) => !String(t.userId || '').startsWith('bot_')) ||
        teams[0];
      const totalBudget = toFiniteNumber(state.settings?.budget, 120);
      const squad = Array.isArray(humanTeam?.squad) ? humanTeam.squad : [];
      return {
        roomId: state.id,
        teamId: humanTeam?.teamId || '',
        teamName: humanTeam?.teamName || 'Manager',
        mode: state.auctionType || 'mega',
        status: state.status || 'active',
        spent: computeTeamSpent({
          budget: totalBudget,
          budgetRemaining: humanTeam?.budgetRemaining,
          spent: humanTeam?.spent,
        }),
        squad,
        finalTeams: teams,
        aiAnalysis: state.aiAnalysis || null,
        createdAt: savedAt || state.createdAt || Date.now(),
        isLocal: true,
      };
    });

/**
 * Aggregates career stats, Top 3 / Top 4 finishes, League Points, and mode breakdown
 * across local Solo saves and Cloud D1 history without any extra D1 writes.
 */
export function buildUserProfileStats(userId, remoteHistory = [], filter = 'all', localRooms = null) {
  const localSessions = normalizeLocalRooms(userId, localRooms ?? listLocalSoloRooms());
  const localIds = new Set(localSessions.map((s) => s.roomId));
  const merged = [
    ...localSessions,
    ...(remoteHistory || [])
      .filter((r) => r?.roomId && !localIds.has(r.roomId))
      .map((r) => ({ ...r, isLocal: r.server === 'local' || String(r.roomId).startsWith('SOLO-') })),
  ];

  const scoped = merged.filter((s) => {
    if (filter === 'solo') return s.isLocal;
    if (filter === 'cloud') return !s.isLocal;
    return true;
  });

  let completedCount = 0;
  let rankedCount = 0;
  let wins1st = 0;
  let top3Finishes = 0;
  let top4Finishes = 0;
  let leaguePoints = 0;
  let bestRating = 0;
  let ratingSum = 0;
  let totalPlayers = 0;
  let totalSpent = 0;
  const modeBreakdown = {};
  const recentFinishes = [];

  const sorted = [...scoped].sort((a, b) => toFiniteNumber(b.createdAt, 0) - toFiniteNumber(a.createdAt, 0));

  for (const s of sorted) {
    const modeKey = s.mode || 'mega';
    if (!modeBreakdown[modeKey]) {
      modeBreakdown[modeKey] = { mode: modeKey, played: 0, completed: 0, wins1st: 0, top3: 0, top4: 0 };
    }
    modeBreakdown[modeKey].played += 1;

    const squadArr = Array.isArray(s.squad) ? s.squad : [];
    totalPlayers += squadArr.length;
    totalSpent += toFiniteNumber(s.spent, 0);

    if (s.status === 'completed') {
      completedCount += 1;
      modeBreakdown[modeKey].completed += 1;

      const teamsForRank = Array.isArray(s.finalTeams) && s.finalTeams.length > 0
        ? s.finalTeams
        : [{ teamId: s.teamId, teamName: s.teamName, squad: squadArr }];
      const finish = computeAuctionFinish(teamsForRank, s.teamId, s.aiAnalysis);

      if (finish) {
        if (finish.totalTeams > 1) {
          rankedCount += 1;
          if (finish.is1st) {
            wins1st += 1;
            modeBreakdown[modeKey].wins1st += 1;
          }
          if (finish.isTop3) {
            top3Finishes += 1;
            modeBreakdown[modeKey].top3 += 1;
          }
          if (finish.isTop4) {
            top4Finishes += 1;
            modeBreakdown[modeKey].top4 += 1;
          }
          leaguePoints += finish.leaguePoints;
        }
        bestRating = Math.max(bestRating, finish.rating);
        ratingSum += finish.rating;

        recentFinishes.push({
          roomId: s.roomId,
          teamId: s.teamId,
          teamName: s.teamName,
          mode: modeKey,
          isLocal: s.isLocal,
          rank: finish.totalTeams > 1 ? finish.rank : null,
          totalTeams: finish.totalTeams,
          rating: finish.rating,
          leaguePoints: finish.totalTeams > 1 ? finish.leaguePoints : 0,
          spent: toFiniteNumber(s.spent, 0),
          squadCount: squadArr.length,
          createdAt: s.createdAt,
        });
      }
    }
  }

  const ratedCount = recentFinishes.length;
  const avgRating = ratedCount > 0 ? Number((ratingSum / ratedCount).toFixed(1)) : 0;
  const top4Rate = rankedCount > 0 ? Math.round((top4Finishes / rankedCount) * 100) : 0;

  return {
    auctionsPlayed: sorted.length,
    completedCount,
    rankedCount,
    wins1st,
    top3Finishes,
    top4Finishes,
    top4Rate,
    leaguePoints,
    tier: getLeagueTier(leaguePoints),
    bestRating,
    avgRating,
    totalPlayers,
    totalSpent: Number(totalSpent.toFixed(2)),
    modeBreakdown: Object.values(modeBreakdown),
    recentFinishes: recentFinishes.slice(0, 12),
  };
}
