import { SERVER_LOCAL, DEFAULT_AUCTION_SERVER, getServerFromSearch } from '../lib/auctionServers';
import { isLocalRoom, loadLocalSoloRoom } from '../lib/localAuctionEngine';

export default function useRoomServer(id) {
  const hint = getServerFromSearch(window.location.search);
  const local = isLocalRoom(id, hint, Boolean(loadLocalSoloRoom(id)));
  return { server: local ? SERVER_LOCAL : DEFAULT_AUCTION_SERVER, ready: Boolean(id), error: null };
}
