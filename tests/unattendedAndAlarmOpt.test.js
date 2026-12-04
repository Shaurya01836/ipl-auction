import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoom, command, presence, nextDeadline } from '../cloudflare/room.js';
import { AuctionRoomDO } from '../cloudflare/AuctionRoomDO.js';
import { getTeamsForMode } from '../src/data/teams.js';
import { getPlayerPoolForMode } from '../src/lib/auctionRules.js';

function createMockDO(initialState = null) {
  const table = new Map();
  if (initialState) {
    for (const [k, v] of Object.entries(initialState)) table.set(k, JSON.stringify(v));
  }
  const metrics = { sqlReads: 0, sqlWrites: 0, setAlarms: 0, deleteAlarms: 0, lastAlarmAt: null };
  const sockets = [];
  const ctx = {
    storage: {
      sql: {
        exec(sql, ...params) {
          if (sql.startsWith('CREATE TABLE')) return [];
          if (sql.startsWith('SELECT key,value FROM state')) {
            const rows = [...table.entries()].map(([key, value]) => ({ key, value }));
            metrics.sqlReads += rows.length;
            return rows;
          }
          if (sql.startsWith('INSERT INTO state')) {
            table.set(params[0], params[1]);
            metrics.sqlWrites += 1;
            return [];
          }
          throw new Error('Unexpected SQL: ' + sql);
        },
      },
      transactionSync(fn) { return fn(); },
      async setAlarm(at) { metrics.setAlarms += 1; metrics.lastAlarmAt = at; },
      async deleteAlarm() { metrics.deleteAlarms += 1; metrics.lastAlarmAt = null; },
    },
    acceptWebSocket(ws, tags = []) { sockets.push({ ws, tags }); },
    getWebSockets(tag) {
      return sockets.filter((s) => !tag || s.tags.includes(tag)).map((s) => s.ws);
    },
  };
  const env = {
    DB: {
      prepare() { return { bind() { return {}; } }; },
      async batch(s) { return s.map(() => ({ success: true, results: [] })); },
    },
  };
  return { doInst: new AuctionRoomDO(ctx, env), metrics, sockets };
}

test('Priority 1: all humans disconnect during bidding, sold, and unsold across all modes without double-selling', async () => {
  for (const mode of ['mega', 'mini', 'sprint11', 'sprint5', 'hundred', 'legends']) {
    const now = 1_796_370_000_000;
    const tIds = getTeamsForMode(mode).map((t) => t.id);
    const room = createRoom(`P1_${mode}`, 'host', { name: 'Host', team: tIds[0], auctionType: mode, isPublic: false }, now);
    command(room, 'host', { type: 'addBot', team: tIds[1] }, now + 1);
    room.playerOrder = room.playerOrder.slice(0, 5);
    presence(room, 'host', true, now + 2);
    command(room, 'host', { type: 'start' }, now + 10);

    // 1. Disconnect during bidding -> immediate pause
    const { doInst, metrics } = createMockDO({ ...room, dirty: null });
    const rBidding = structuredClone(doInst.read());
    presence(rBidding, 'host', false, now + 2000);
    await doInst.save(doInst.read(), rBidding, 'PRESENCE_UPDATE');
    assert.equal(doInst.read().currentAuction.status, 'paused');
    await doInst.alarm(); // flush D1 dirty
    assert.equal(metrics.lastAlarmAt, null);

    // Reconnect host -> resumes bidding
    const rResume = structuredClone(doInst.read());
    presence(rResume, 'host', true, now + 5000);
    await doInst.save(doInst.read(), rResume, 'PRESENCE_UPDATE');
    assert.equal(doInst.read().currentAuction.status, 'bidding');

    // 2. Host places winning bid, lot settles as 'sold', host disconnects during 'sold' phase
    const rBid = structuredClone(doInst.read());
    const settledPlayerId = rBid.currentAuction.playerId;
    command(rBid, 'host', { type: 'bid', expectedPlayerId: settledPlayerId }, now + 6000);
    await doInst.save(doInst.read(), rBid, 'BID_PLACED');
    const origNow = Date.now;
    let simNow = doInst.read().currentAuction.timerEndsAt;
    Date.now = () => simNow;
    try {
      await doInst.alarm(); // finalize -> sold
      assert.equal(doInst.read().currentAuction.status, 'sold');
      const spentAfterSale = doInst.read().roomTeams.find((t) => t.userId === 'host').spent;

      // Host disconnects during 'sold'
      const rSoldDisc = structuredClone(doInst.read());
      presence(rSoldDisc, 'host', false, simNow + 500);
      await doInst.save(doInst.read(), rSoldDisc, 'PRESENCE_UPDATE');
      assert.equal(doInst.read().currentAuction.status, 'sold');

      // Advance alarm fires 5s later -> pauses on NEXT lot (never reopens settledPlayerId or double-deducts!)
      simNow = metrics.lastAlarmAt;
      metrics.lastAlarmAt = null;
      await doInst.alarm();
      const pausedNext = doInst.read();
      assert.equal(pausedNext.currentAuction.status, 'paused');
      assert.notEqual(pausedNext.currentAuction.playerId, settledPlayerId);
      assert.equal(pausedNext.currentIndex, 1);
      assert.equal(pausedNext.roomTeams.find((t) => t.userId === 'host').spent, spentAfterSale);
      await doInst.alarm(); // flush dirty D1 mirror
      assert.equal(metrics.lastAlarmAt, null, 'must stop scheduling alarms when unattended paused');
    } finally {
      Date.now = origNow;
    }
  }
});

test('Priority 1: temporary disconnect during sold/unsold reconnects cleanly without pausing, and host-only resume', async () => {
  const now = 1_796_370_000_000;
  const room = createRoom('GRACE1', 'host', { name: 'Host', team: 'CSK', auctionType: 'mega', isPublic: true }, now);
  command(room, 'u2', { type: 'join', name: 'Guest', team: 'MI' }, now + 1);
  presence(room, 'host', true, now + 2);
  presence(room, 'u2', true, now + 3);
  room.playerOrder = room.playerOrder.slice(0, 4);
  command(room, 'host', { type: 'start' }, now + 10);

  // Put into unsold phase
  room.currentAuction.status = 'unsold';
  room.currentAuction.timerEndsAt = now + 2000;
  const { doInst, metrics } = createMockDO({ ...room, dirty: null });
  metrics.lastAlarmAt = now + 2000;

  // Non-host disconnects while host online -> no pause
  const r1 = structuredClone(doInst.read());
  presence(r1, 'u2', false, now + 200);
  await doInst.save(doInst.read(), r1, 'PRESENCE_UPDATE');
  assert.equal(doInst.read().currentAuction.status, 'unsold');

  // Host disconnects during unsold, then reconnects 1s later before 2s unsold alarm fires -> continues smoothly!
  const r2 = structuredClone(doInst.read());
  presence(r2, 'host', false, now + 500);
  await doInst.save(doInst.read(), r2, 'PRESENCE_UPDATE');
  const r3 = structuredClone(doInst.read());
  presence(r3, 'host', true, now + 1500);
  await doInst.save(doInst.read(), r3, 'PRESENCE_UPDATE');

  const origNow = Date.now;
  Date.now = () => now + 2000;
  try {
    await doInst.alarm();
  } finally {
    Date.now = origNow;
  }
  assert.equal(doInst.read().currentAuction.status, 'bidding');
  assert.equal(doInst.read().currentIndex, 1);

  // Now all disconnect during bidding -> paused; non-host reconnects -> MUST stay paused until host reconnects!
  const r4 = structuredClone(doInst.read());
  presence(r4, 'host', false, now + 3000);
  await doInst.save(doInst.read(), r4, 'PRESENCE_UPDATE');
  assert.equal(doInst.read().currentAuction.status, 'paused');

  const r5 = structuredClone(doInst.read());
  presence(r5, 'u2', true, now + 4000);
  await doInst.save(doInst.read(), r5, 'PRESENCE_UPDATE');
  assert.equal(doInst.read().currentAuction.status, 'paused', 'non-host reconnect must not resume');

  // DO eviction/hibernation + host reconnect -> resumes
  doInst.cachedState = undefined;
  const r6 = structuredClone(doInst.read());
  presence(r6, 'host', true, now + 5000);
  await doInst.save(doInst.read(), r6, 'PRESENCE_UPDATE');
  assert.equal(doInst.read().currentAuction.status, 'bidding');
});

test('Priority 1: multiple tabs per user and rollback compatibility with old 36f6f74c resume logic', async () => {
  const now = 1_796_370_000_000;
  const room = createRoom('TABS1', 'host', { name: 'Host', team: 'CSK', auctionType: 'sprint5', isPublic: false }, now);
  command(room, 'host', { type: 'addBot', team: 'MI' }, now + 1);
  presence(room, 'host', true, now + 2);
  room.playerOrder = room.playerOrder.slice(0, 4);
  command(room, 'host', { type: 'start' }, now + 10);

  // Simulate two open WebSocket tabs for 'host'
  const { doInst, sockets } = createMockDO({ ...room, dirty: null });
  const ws1 = { readyState: 1, send() {}, close() {}, deserializeAttachment: () => ({ uid: 'host' }) };
  const ws2 = { readyState: 1, send() {}, close() {}, deserializeAttachment: () => ({ uid: 'host' }) };
  sockets.push({ ws: ws1, tags: ['host'] }, { ws: ws2, tags: ['host'] });

  // Closing tab 1 keeps host online (ws2 still readyState === 1)
  ws1.readyState = 3;
  await doInst.webSocketClose(ws1);
  assert.equal(doInst.read().players.find((p) => p.id === 'host').isOnline, true);
  assert.equal(doInst.read().currentAuction.status, 'bidding');

  // Simulate paused state created by new advance() when all humans offline during unsold
  const rPaused = structuredClone(doInst.read());
  rPaused.players.find((p) => p.id === 'host').isOnline = false;
  rPaused.currentIndex = 1;
  rPaused.currentAuction = {
    playerId: getPlayerPoolForMode('sprint5')[rPaused.playerOrder[1]].id,
    status: 'paused',
    currentBid: 0,
    highBidderId: '',
    highBidderName: 'No Bids',
    remainingMs: 5000,
    pausedAt: now + 2000,
  };

  // Explicit rollback simulation: old 36f6f74c presence() reconnect logic on new paused state
  const oldWorkerResume = (r, uid, online, tNow) => {
    const p = r.players.find((x) => x.id === uid);
    p.isOnline = online;
    const live = r.currentAuction;
    if (r.status === 'active' && uid === r.hostId && online && live.status === 'paused' && live.pausedAt) {
      Object.assign(live, { status: 'bidding', timerEndsAt: tNow + Math.max(2000, live.remainingMs), remainingMs: null, pausedAt: null });
    }
  };
  oldWorkerResume(rPaused, 'host', true, now + 9000);
  assert.equal(rPaused.currentAuction.status, 'bidding');
  assert.equal(rPaused.currentIndex, 1);
  assert.equal(rPaused.currentAuction.currentBid, 0);
});

test('Priority 1: last player in auction completes normally even if all humans disconnected during sold/unsold', async () => {
  const now = 1_796_370_000_000;
  const room = createRoom('LAST1', 'host', { name: 'Host', team: 'CSK', auctionType: 'sprint5', isPublic: false }, now);
  command(room, 'host', { type: 'addBot', team: 'MI' }, now + 1);
  presence(room, 'host', true, now + 2);
  room.playerOrder = room.playerOrder.slice(0, 1); // single lot
  command(room, 'host', { type: 'start' }, now + 10);
  room.currentAuction = { playerId: getPlayerPoolForMode('sprint5')[room.playerOrder[0]].id, status: 'unsold', currentBid: 0, highBidderId: '', highBidderName: 'No Bids', timerEndsAt: now + 2000 };

  const { doInst, metrics } = createMockDO({ ...room, dirty: null });
  metrics.lastAlarmAt = now + 2000;
  const rDisc = structuredClone(doInst.read());
  presence(rDisc, 'host', false, now + 500);
  await doInst.save(doInst.read(), rDisc, 'PRESENCE_UPDATE');

  const origNow = Date.now;
  Date.now = () => now + 2000;
  try {
    await doInst.alarm();
  } finally {
    Date.now = origNow;
  }
  assert.equal(doInst.read().status, 'completed');
  assert.equal(doInst.read().currentAuction.status, 'completed');
});

