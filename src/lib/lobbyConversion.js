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
  const preAuctionTeams = currentAuction?.auctionType === 'mini'
    ? [...Object.values(currentAuction.vacantTeams || {}), ...(currentAuction.roomTeams || [])] : [];
  const localState = localAuctionReducer(null, {
    type: 'INIT_AUCTION',
    roomId: soloRoomId,
    humanUser: {
      uid: user.uid,
      displayName: currentUserPlayer?.name || user.displayName || 'Manager',
      team: currentUserPlayer?.team,
    },
    auctionType: currentAuction?.auctionType || 'mega',
    preAuctionTeams,
    settings: currentAuction?.settings || {},
  });

  // 2. Save local state
  saveLocalSoloRoom(localState);

  // 3. Read back and verify
  const verified = loadLocalSoloRoom(soloRoomId);
  if (!verified || verified.id !== soloRoomId || preAuctionTeams.some(team => {
    const saved = verified.roomTeams.find(t => t.teamId === team.teamId);
    return !saved || saved.budgetRemaining !== team.budgetRemaining || saved.spent !== team.spent ||
      JSON.stringify(saved.squad) !== JSON.stringify(team.squad);
  })) {
    throw new Error('Verification of local solo save failed');
  }

  await closeLobby();

  if (navigate) {
    navigate(withServerParam(`/auction/${soloRoomId}`, SERVER_LOCAL));
  }

  return { soloRoomId, localState };
}
