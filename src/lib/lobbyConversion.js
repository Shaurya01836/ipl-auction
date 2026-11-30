import { generateSoloRoomCode } from './roomCodes.js';
import { localAuctionReducer, saveLocalSoloRoom, loadLocalSoloRoom } from './localAuctionEngine.js';
import { SERVER_LOCAL, withServerParam } from './auctionServers.js';
export async function convertLobbyToSolo({
  roomId,
  user,
  currentUserPlayer,
  currentAuction,
  closeLobby,
  navigate,
}) {
  if (!roomId || !user?.uid) {
    throw new Error('Invalid conversion parameters: roomId and user are required.');
  }

  // 1. Build local solo state with fresh SOLO-<hex> room ID
  const soloRoomId = generateSoloRoomCode();
  const localState = localAuctionReducer(null, {
    type: 'INIT_AUCTION',
    roomId: soloRoomId,
    humanUser: {
      uid: user.uid,
      displayName: currentUserPlayer?.name || user.displayName || 'Manager',
      team: currentUserPlayer?.team,
    },
    auctionType: currentAuction?.auctionType || 'mega',
    settings: currentAuction?.settings || {},
  });

  // 2. Save local state
  saveLocalSoloRoom(localState);

  // 3. Read back and verify
  const verified = loadLocalSoloRoom(soloRoomId);
  if (!verified || verified.id !== soloRoomId) {
    throw new Error('Verification of local solo save failed');
  }

  await closeLobby();

  if (navigate) {
    navigate(withServerParam(`/auction/${soloRoomId}`, SERVER_LOCAL));
  }

  return { soloRoomId, localState };
}
