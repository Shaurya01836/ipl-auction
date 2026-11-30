import {
  fetchAuctionRecord as fetchFromDirectory,
  insertAuctionRecord,
  upsertAuctionRecord,
} from './directoryApi';
import {
  normalizeServer,
} from './auctionServers';

/** Read one auction directory row. Returns null when directory is unavailable. */
export async function fetchAuctionRecord(roomId) {
  return fetchFromDirectory(roomId);
}

/** Update (or create) an existing directory row. Used for room-state flushes. */
export async function upsertAuctionWithServer(payload, server) {
  const resolvedServer = normalizeServer(server);
  return upsertAuctionRecord(payload, resolvedServer);
}

/**
 * Insert a brand-new directory row. The primary key on `auctions.id` makes this
 * the cross-server uniqueness guard for room codes: a collision returns
 * ROOM_CODE_TAKEN instead of silently overwriting the other room.
 */
export async function insertAuctionWithServer(payload, server) {
  const resolvedServer = normalizeServer(server);
  return insertAuctionRecord(payload, resolvedServer);
}
