export const DEFAULT_AUCTION_SERVER = 'server-1';
export const SERVER_LOCAL = 'local';
export const AUCTION_SERVERS = [{ id: DEFAULT_AUCTION_SERVER, label: 'Server 1', shortLabel: 'S1' }];
export const LOCAL_SERVER_META = Object.freeze({
  id: SERVER_LOCAL,
  label: 'Local (Solo)',
  shortLabel: 'Solo',
  description: 'Device Local (Zero Connections)',
  isLocal: true,
});

export function normalizeServer(value, fallback = DEFAULT_AUCTION_SERVER) {
  const id = value?.id || value;
  if (id === SERVER_LOCAL) return SERVER_LOCAL;
  return /^(server-[1-7]|primary|secondary)$/.test(id) ? DEFAULT_AUCTION_SERVER : fallback;
}
export const isValidServer = value => normalizeServer(value, null) !== null;
export const getServerMeta = value => normalizeServer(value) === SERVER_LOCAL ? LOCAL_SERVER_META : AUCTION_SERVERS[0];
export const getAuctionServer = row => normalizeServer(row?.settings?.server || row?.server);

/** Read the server hint from a query string. Invalid/missing hints return null. */
export function getServerFromSearch(search = '') {
  try {
    const value = new URLSearchParams(search).get('server');
    return isValidServer(value) ? normalizeServer(value) : null;
  } catch {
    return null;
  }
}

/**
 * Append `?server=` to a room path without destroying an existing query string
 * or hash. Used for invite links, lobby cards, and in-app navigation.
 */
export function withServerParam(path, server) {
  const value = normalizeServer(server);
  if (value !== SERVER_LOCAL && AUCTION_SERVERS.length <= 1) {
    return path;
  }
  const hashIndex = path.indexOf('#');
  const hash = hashIndex >= 0 ? path.slice(hashIndex) : '';
  const base = hashIndex >= 0 ? path.slice(0, hashIndex) : path;
  const separator = base.includes('?') ? '&' : '?';
  return `${base}${separator}server=${encodeURIComponent(value)}${hash}`;
}
