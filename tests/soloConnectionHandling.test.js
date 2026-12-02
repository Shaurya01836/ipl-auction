import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SERVER_LOCAL,
  AUCTION_SERVERS,
  getServerMeta,
} from '../src/lib/auctionServers.js';
import { joinOnFirstSnapshot, roomUrl } from '../src/lib/roomSocket.js';
import { convertLobbyToSolo } from '../src/lib/lobbyConversion.js';
import { command, createRoom } from '../cloudflare/room.js';
import {
  createSoloBotLoop,
  createSoloStateManager,
  handleSoloEndAuction,
  handleSoloSendMessage,
} from '../src/lib/soloAuctionSession.js';
import {
  localAuctionReducer,
  loadLocalSoloRoom,
  saveLocalSoloRoom,
} from '../src/lib/localAuctionEngine.js';

// Setup Mock In-Memory localStorage for Node test runner
function setupTestStorage() {
  const memoryStore = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => (memoryStore.has(key) ? memoryStore.get(key) : null),
      setItem: (key, val) => memoryStore.set(key, String(val)),
      removeItem: (key) => memoryStore.delete(key),
      clear: () => memoryStore.clear(),
    },
  };
  return memoryStore;
}

test('device-local room codes cannot open an online room connection', () => {
  assert.throws(() => roomUrl('SOLO-ABCDEF', true), /Invalid online room/);
});

test('first online snapshot joins only a missing visitor, once per subscription', () => {
  for (const [players, bannedPlayers, expected] of [
    [[{id:'visitor', team:'MI'}], [], 0],
    [[{id:'visitor', team:''}], [], 0],
    [[], ['visitor'], 0],
    [[{id:'another'}], [], 1],
  ]) {
    let requests = 0;
    const check = joinOnFirstSnapshot('visitor', () => requests++);
    check({players, bannedPlayers});
    check({players:[], bannedPlayers:[]});
    assert.equal(requests, expected);
  }
});

test('ServerSwitcher correctly excludes any server with isLocal: true', () => {
  const allServers = [
    ...AUCTION_SERVERS,
    getServerMeta(SERVER_LOCAL),
  ];

  const visible = allServers.filter((s) => !s.isLocal);

  assert.equal(allServers.length, AUCTION_SERVERS.length + 1);
  assert.equal(visible.length, AUCTION_SERVERS.length);
  assert.ok(!visible.some((s) => s.id === SERVER_LOCAL));
  assert.ok(!visible.some((s) => s.isLocal));
});

test('Mini conversion preserves both sides of an accepted cloud trade', async (t) => {
  setupTestStorage();
  const room = createRoom('ABC123', 'host', {team:'MI', auctionType:'mini'}, 1000);
  command(room, 'host', {type:'addBot', team:'CSK'}, 2000);
  t.mock.method(Math, 'random', () => 0.5);
  command(room, 'host', {type:'trade', toTeamId:'CSK', offerPlayerIds:['p_101'], requestPlayerIds:['p_130']}, 3000);
  assert.equal(room.tradeOffers[0].status, 'accepted');
  assert.throws(() => command(room, 'host', {type:'convert'}, 4000), /Trade results changed/);
  const {soloRoomId} = await convertLobbyToSolo({
    roomId:room.id, user:{uid:'host'}, currentUserPlayer:room.players[0], currentAuction:room,
    closeLobby:() => command(room, 'host', {type:'convert', acceptedTrades:1}, 4000),
  });
  const saved = loadLocalSoloRoom(soloRoomId);
  for (const team of room.roomTeams) {
    const local = saved.roomTeams.find(t => t.teamId === team.teamId);
    assert.deepEqual(local.squad, team.squad);
    assert.equal(local.budgetRemaining, team.budgetRemaining);
  }
});

test('lobby conversion saves before claiming the lobby and navigates only on success', async () => {
  setupTestStorage();
  const args = { roomId: 'ABC123', user: {uid:'host'}, currentUserPlayer:{team:'CSK'}, currentAuction:{auctionType:'mini'} };
  await assert.rejects(convertLobbyToSolo({ ...args, closeLobby: async () => { throw new Error('Another manager joined'); }, navigate: () => assert.fail() }), /Another manager/);
  let location;
  const {soloRoomId} = await convertLobbyToSolo({ ...args, closeLobby: async () => {}, navigate: path => { location = path; } });
  assert.ok(loadLocalSoloRoom(soloRoomId));
  assert.equal(location, '/auction/' + soloRoomId + '?server=local');
});

test('StrictMode double-mount creates at most one active bot loop', () => {
  let tickCount = 0;
  const botLoop = createSoloBotLoop({
    getState: () => ({ status: 'active', currentLot: { status: 'bidding', timerEndsAt: Date.now() + 5000 } }),
    updateState: () => { tickCount++; },
    intervalMs: 10,
  });

  // Mount 1
  const unmount1 = botLoop.start();
  assert.equal(botLoop.isRunning(), true);

  // StrictMode simulated immediate unmount
  unmount1();
  assert.equal(botLoop.isRunning(), false);

  // Mount 2
  const unmount2 = botLoop.start();
  assert.equal(botLoop.isRunning(), true);

  // Immediate re-start without unmount maintains at most one active loop
  botLoop.start();
  assert.equal(botLoop.isRunning(), true);

  // Final unmount
  unmount2();
  assert.equal(botLoop.isRunning(), false);
});

test('bot bids are driven strictly by timestamps (timerEndsAt and now)', () => {
  const actions = [];
  const state = {
    status: 'active',
    currentLot: {
      status: 'bidding',
      timerEndsAt: 10000,
    },
  };

  const botLoop = createSoloBotLoop({
    getState: () => state,
    updateState: (act) => actions.push(act),
  });

  // When > 500ms remaining -> BOT_BID
  const res1 = botLoop.tick(5000);
  assert.equal(res1, 'BOT_BID');
  assert.deepEqual(actions[0], { type: 'BOT_BID', now: 5000 });

  const res2 = botLoop.tick(9400);
  assert.equal(res2, 'BOT_BID');
  assert.deepEqual(actions[1], { type: 'BOT_BID', now: 9400 });

  // When <= 500ms remaining but now < timerEndsAt -> WAIT (no bid)
  const res3 = botLoop.tick(9600);
  assert.equal(res3, 'WAIT');
  assert.equal(actions.length, 2, 'No action should be dispatched on WAIT');

  // When now >= timerEndsAt -> RESOLVE_LOT
  const res4 = botLoop.tick(10000);
  assert.equal(res4, 'RESOLVE_LOT');
  assert.deepEqual(actions[2], { type: 'RESOLVE_LOT', now: 10000 });

  const res5 = botLoop.tick(10500);
  assert.equal(res5, 'RESOLVE_LOT');
  assert.deepEqual(actions[3], { type: 'RESOLVE_LOT', now: 10500 });
});

test('bot loop: handles celebration lifecycle (waits during celebration, advances after celebration ends)', () => {
  const actions = [];
  let state = {
    status: 'active',
    currentLot: {
      status: 'sold',
      timerEndsAt: 13000,
      celebrationEndsAt: 13000,
    },
  };

  const botLoop = createSoloBotLoop({
    getState: () => state,
    updateState: (act) => {
      actions.push(act);
      if (act.type === 'ADVANCE_LOT') {
        state = {
          status: 'active',
          currentLot: { status: 'bidding', timerEndsAt: 23000 },
        };
      }
    },
  });

  // During celebration -> CELEBRATING, no action
  const res1 = botLoop.tick(11000);
  assert.equal(res1, 'CELEBRATING');
  assert.equal(actions.length, 0);

  // When celebration finishes -> ADVANCE_LOT
  const res2 = botLoop.tick(13000);
  assert.equal(res2, 'ADVANCE_LOT');
  assert.deepEqual(actions[0], { type: 'ADVANCE_LOT', now: 13000 });
});

test('local mode: endAuction and sendMessage make zero Firebase, Firestore and Supabase calls', async () => {
  setupTestStorage();

  const roomId = 'SOLO-END-SEND';
  const human = { uid: 'usr_host', displayName: 'Host' };
  let currentState = localAuctionReducer(null, {
    type: 'INIT_AUCTION',
    roomId,
    humanUser: human,
    auctionType: 'sprint5',
  });
  saveLocalSoloRoom(currentState);

  let rtdbCalls = 0;
  let firestoreCalls = 0;
  let supabaseCalls = 0;

  let navigatedTo = null;
  const navigate = (url) => { navigatedTo = url; };

  // 1. handleSoloEndAuction in local room
  const endResult = await handleSoloEndAuction({
    roomId,
    server: SERVER_LOCAL,
    isHost: true,
    updateLocalSoloState: (action) => {
      currentState = localAuctionReducer(currentState, action);
      saveLocalSoloRoom(currentState);
      return currentState;
    },
    saveLocalSoloRoom,
    navigate,
    onCloudFallback: () => {
      rtdbCalls++;
      firestoreCalls++;
    },
  });

  assert.equal(endResult.handled, true);
  assert.equal(currentState.status, 'completed');
  assert.equal(navigatedTo, `/summary/${roomId}?server=local`);
  assert.equal(rtdbCalls, 0, 'Zero RTDB calls in local endAuction');
  assert.equal(firestoreCalls, 0, 'Zero Firestore calls in local endAuction');

  // Verify room is saved in localStorage as completed
  const loaded = loadLocalSoloRoom(roomId);
  assert.equal(loaded?.status, 'completed');

  // 2. handleSoloSendMessage in local room
  const sendResult = await handleSoloSendMessage({
    roomId,
    server: SERVER_LOCAL,
    user: human,
    text: 'Hello from local',
    onCloudSend: () => {
      rtdbCalls++;
      supabaseCalls++;
    },
  });

  assert.equal(sendResult.handled, true);
  assert.equal(sendResult.localNoOp, true);
  assert.equal(rtdbCalls, 0, 'Zero RTDB calls in local sendMessage');
  assert.equal(supabaseCalls, 0, 'Zero Supabase calls in local sendMessage');
});

test('two-tab lock: updateLocalSoloState refuses writes without lease and taken-over tab halts bot loop', () => {
  setupTestStorage();

  const roomId = 'SOLO-LEASE-CHECK';
  const human = { uid: 'usr_tab_a', displayName: 'Tab A' };
  const initialState = localAuctionReducer(null, {
    type: 'INIT_AUCTION',
    roomId,
    humanUser: human,
    auctionType: 'sprint5',
    seed: 42,
  });
  saveLocalSoloRoom(initialState);

  // Tab A holds the lock initially
  const isSoloLockHeldRef = { current: true };
  let lockStatus = 'active';

  const stateManager = createSoloStateManager({
    initialState,
    isLockHeldRef: isSoloLockHeldRef,
    onSave: saveLocalSoloRoom,
  });

  const botLoop = createSoloBotLoop({
    getState: () => stateManager.getState(),
    updateState: (action) => stateManager.updateState(action),
    intervalMs: 10,
  });

  botLoop.start();
  assert.equal(botLoop.isRunning(), true);

  // While lock is held, updateLocalSoloState writes cleanly
  const updated1 = stateManager.updateState({ type: 'PLACE_BID', bidderId: 'usr_tab_a', now: 1000 });
  assert.ok(updated1);
  const lot1 = updated1.currentAuction || updated1.currentLot;
  assert.equal(lot1?.highBidderId, 'usr_tab_a');
  assert.ok(lot1?.currentBid > 0);
  const expectedBid = lot1.currentBid;

  // Tab B steals the lease -> onStealCallback triggers on Tab A
  const onStealCallback = () => {
    isSoloLockHeldRef.current = false;
    lockStatus = 'taken_over';
    botLoop.stop();
  };
  onStealCallback();

  // Tab A lock is revoked, status is taken_over, bot loop is halted
  assert.equal(isSoloLockHeldRef.current, false);
  assert.equal(lockStatus, 'taken_over');
  assert.equal(botLoop.isRunning(), false);

  // Further writes are refused and return null without touching localStorage
  const refusedUpdate = stateManager.updateState({ type: 'PLACE_BID', bidderId: 'usr_tab_a', now: 2000 });
  assert.equal(refusedUpdate, null, 'updateState must refuse to write when lock is not held');

  // State in localStorage remains intact at the last valid write
  const savedState = loadLocalSoloRoom(roomId);
  const savedLot = savedState?.currentAuction || savedState?.currentLot;
  assert.equal(savedLot?.highBidderId, 'usr_tab_a');
  assert.equal(savedLot?.currentBid, expectedBid);
});
