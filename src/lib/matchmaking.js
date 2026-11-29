/**
 * Pure helpers for BGMI-style franchise-aware matchmaking and lobby host failover.
 */

export const MATCHMAKING_COUNTDOWN_MS = 60 * 1000;

export function getMaxTeamsForMode(mode) {
  return mode === 'hundred' ? 8 : 10;
}

/**
 * Selects the oldest open waiting room for the requested mode where
 * humanCount < maxTeams and preferredTeam is not already claimed.
 */
export function selectMatchmakingRoom(candidateRooms = [], {
  mode = 'mega',
  preferredTeam = null,
  maxTeams = null,
  preferredServer = null,
  excludeServers = [],
} = {}) {
  const cap = maxTeams || getMaxTeamsForMode(mode);
  const preferredUpper = preferredTeam ? String(preferredTeam).trim().toUpperCase() : null;
  const excluded = new Set(Array.isArray(excludeServers) ? excludeServers : []);

  let best = null;
  for (const room of candidateRooms) {
    if (!room || !room.id) continue;
    if (room.auction_type && room.auction_type !== mode) continue;

    const server = room.server || 'server-1';
    if (excluded.has(server)) continue;

    const players = Array.isArray(room.players) ? room.players : [];
    const humans = players.filter(
      (p) => p && !p.isBot && !String(p.id || p.userId || '').startsWith('bot_'),
    );
    if (humans.length >= cap) continue;

    const taken = Boolean(preferredUpper && players.some(
      (p) =>
        p?.team &&
        !p.isBot &&
        !String(p.id || p.userId || '').startsWith('bot_') &&
        String(p.team).trim().toUpperCase() === preferredUpper,
    ));

    const candidate = {
      id: room.id,
      server,
      humanCount: humans.length,
      teamAvailable: !taken,
      switchedServer: Boolean(preferredServer && server !== preferredServer),
      _isPreferred: !preferredServer || server === preferredServer,
    };

    if (!best) {
      best = candidate;
      continue;
    }
    if (candidate.teamAvailable !== best.teamAvailable) {
      if (candidate.teamAvailable) best = candidate;
      continue;
    }
    if (candidate.humanCount !== best.humanCount) {
      if (candidate.humanCount > best.humanCount) best = candidate;
      continue;
    }
    if (candidate._isPreferred !== best._isPreferred && candidate._isPreferred) {
      best = candidate;
    }
  }

  if (!best) return null;
  const { _isPreferred, ...result } = best;
  return result;
}

/**
 * Picks the next online human player to become host when the current host leaves.
 */
export function getNextMatchmakingHost(players = [], leavingUserId = null) {
  if (!Array.isArray(players)) return null;
  return (
    players.find((p) => {
      const pid = p?.id || p?.userId;
      if (!pid || pid === leavingUserId) return false;
      if (String(pid).startsWith('bot_')) return false;
      return p.isOnline !== false;
    }) || null
  );
}

