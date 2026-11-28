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
} = {}) {
  const cap = maxTeams || getMaxTeamsForMode(mode);
  const preferredUpper = preferredTeam ? String(preferredTeam).trim().toUpperCase() : null;

  let fallback = null;
  for (const room of candidateRooms) {
    if (!room || !room.id) continue;
    if (room.auction_type && room.auction_type !== mode) continue;

    const players = Array.isArray(room.players) ? room.players : [];
    const humans = players.filter((p) => p && !String(p.id || p.userId || '').startsWith('bot_'));
    if (humans.length >= cap) continue;

    const taken = preferredUpper && players.some(
      (p) =>
        p?.team &&
        !p.isBot &&
        !String(p.id || p.userId || '').startsWith('bot_') &&
        String(p.team).trim().toUpperCase() === preferredUpper,
    );
    if (!taken) {
      return {
        id: room.id,
        server: room.server || 'server-1',
        humanCount: humans.length,
        teamAvailable: true,
      };
    }
    if (!fallback) {
      fallback = {
        id: room.id,
        server: room.server || 'server-1',
        humanCount: humans.length,
        teamAvailable: false,
      };
    }
  }

  return fallback;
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

