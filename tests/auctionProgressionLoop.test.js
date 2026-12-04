import test from 'node:test';
import assert from 'node:assert/strict';
import { IPL_PLAYERS } from '../src/data/players.js';
import { HUNDRED_PLAYERS } from '../src/data/hundredPlayers.js';
import {
  generatePlayerOrder,
  getNextUnsoldPlayerIndex,
  getPlayerPoolForMode,
} from '../src/lib/auctionRules.js';
import { createRoom, command, alarmRoom, presence, nextDeadline } from '../cloudflare/room.js';
import { AuctionRoomDO } from '../cloudflare/AuctionRoomDO.js';

function createMockDO(initialState = null) {
  const table = new Map();
  if (initialState) {
    for (const [k, v] of Object.entries(initialState)) {
      table.set(k, JSON.stringify(v));
    }
  }
  const metrics = { sqlReads: 0, sqlWrites: 0, setAlarms: 0, deleteAlarms: 0, lastAlarmAt: null };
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
    acceptWebSocket() {},
    getWebSockets() { return []; },
  };
  const env = {
    DB: {
      prepare() { return { bind() { return {}; } }; },
      async batch(s) { return s.map(() => ({ success: true, results: [] })); },
    },
  };
  return { doInst: new AuctionRoomDO(ctx, env), metrics, table };
}

test('non-IPL pools and all mode playerOrders have unique numeric indices', () => {
  const hundredIds = HUNDRED_PLAYERS.map((p) => p.id);
  assert.equal(new Set(hundredIds).size, HUNDRED_PLAYERS.length, 'HUNDRED_PLAYERS must not contain duplicate IDs');

  for (const mode of ['mega', 'mini', 'sprint11', 'sprint5', 'hundred', 'legends']) {
    const order = generatePlayerOrder(mode);
    assert.ok(order.length > 0, `${mode} order should be non-empty`);
    assert.equal(new Set(order).size, order.length, `${mode} order must have unique numeric indices`);
  }
});

test('actual p_1201 collision (Set 2 Adam Zampa idx 462 & Set 5 Duan Jansen idx 14): both unsold completes without looping', () => {
  const pool = getPlayerPoolForMode('mega');
  assert.equal(pool[462].id, 'p_1201');
  assert.equal(pool[14].id, 'p_1201');
  assert.equal(pool[462].name, 'Adam Zampa');
  assert.equal(pool[14].name, 'Duan Jansen');

  // Actual Set 2 (idx 462) before Set 5 (idx 14) order
  const order = [0, 462, 1, 14, 2];
  let curPos = 0;
  let currentId = pool[order[0]].id;
  const visitedPos = [curPos];

  for (let step = 0; step < 10; step++) {
    const nextIdx = getNextUnsoldPlayerIndex(order, currentId, [], 'mega', curPos);
    if (nextIdx == null) break;
    curPos = order.indexOf(nextIdx, curPos + 1);
    currentId = pool[nextIdx].id;
    visitedPos.push(curPos);
  }
  assert.deepEqual(visitedPos, [0, 1, 2, 3, 4]);
});

test('actual p_1201 collision: sold at Set 2 (462) skips Set 5 (14) and never purchases p_1201 twice', () => {
  const pool = getPlayerPoolForMode('mega');
  const order = [0, 462, 1, 14, 2];
  const teams = [{ squad: [{ id: 'p_1201' }] }];

  const nextIdx = getNextUnsoldPlayerIndex(order, pool[1].id, teams, 'mega', 2);
  assert.equal(nextIdx, 2);
});

test('actual p_1201 collision: unsold at Set 2 (462), sold at Set 5 (14) completes cleanly', () => {
  const pool = getPlayerPoolForMode('mega');
  const order = [0, 462, 1, 14];
  const secondOcc = getNextUnsoldPlayerIndex(order, pool[1].id, [], 'mega', 2);
  assert.equal(secondOcc, 14);

  const afterSecond = getNextUnsoldPlayerIndex(order, 'p_1201', [{ squad: [{ id: 'p_1201' }] }], 'mega', 3);
  assert.equal(afterSecond, undefined);
});

test('legacy room recovery: real p_1201 room inside looping section (462 -> 14) recovers and completes', async () => {
  const pool = getPlayerPoolForMode('sprint11');
  const order = [0, 462, 1, 14, 2];
  const now = 1_796_370_000_000;
  const room = createRoom('LEG_P1201', 'host', { name: 'Host', team: 'CSK', auctionType: 'sprint11', isPublic: false }, now);
  presence(room, 'host', true, now + 1);
  room.status = 'active';
  room.playerOrder = order;
  room.currentIndex = 3; // currently at Set 5 Duan Jansen (idx 14, id 'p_1201') after Adam Zampa (idx 462, id 'p_1201') went unsold
  room.currentAuction = { playerId: 'p_1201', status: 'unsold', currentBid: 0, highBidderId: '', highBidderName: 'No Bids', timerEndsAt: now - 100 };

  const { doInst, metrics } = createMockDO({ ...room, dirty: null });
  metrics.lastAlarmAt = now;
  const origNow = Date.now;
  let simNow = now;
  Date.now = () => simNow;
  try {
    for (let i = 0; i < 20 && metrics.lastAlarmAt != null; i++) {
      simNow = Math.max(simNow + 1, metrics.lastAlarmAt);
      metrics.lastAlarmAt = null;
      await doInst.alarm();
    }
  } finally {
    Date.now = origNow;
  }
  const finalRoom = doInst.read();
  assert.equal(finalRoom.status, 'completed');
  assert.equal(finalRoom.currentIndex, 4);
  assert.equal(metrics.lastAlarmAt, null);
  assert.ok(metrics.deleteAlarms >= 1);
});

test('all modes, human-only & mixed human/bot, hibernation, host pause/resume, and bot exhaustion complete cleanly', async () => {
  const { getTeamsForMode } = await import('../src/data/teams.js');
  for (const mode of ['mega', 'mini', 'sprint11', 'sprint5', 'hundred', 'legends']) {
    const now = 1_796_370_000_000;
    const tIds = getTeamsForMode(mode).map((t) => t.id);
    const room = createRoom(`M_${mode}`, 'host', { name: 'Host', team: tIds[0], auctionType: mode, isPublic: false }, now);
    command(room, 'u2', { type: 'join', name: 'Human2', team: tIds[1] }, now + 1);
    command(room, 'host', { type: 'addBot', team: tIds[2] }, now + 2);
    room.playerOrder = room.playerOrder.slice(0, 6);
    presence(room, 'host', true, now + 5);
    command(room, 'host', { type: 'start' }, now + 10);

    const { doInst, metrics } = createMockDO({ ...room, dirty: null });
    const rPaused = structuredClone(doInst.read());
    const pausedType = presence(rPaused, 'host', false, now + 5000);
    assert.equal(pausedType, 'PRESENCE_UPDATE');
    await doInst.save(doInst.read(), rPaused, 'PRESENCE_UPDATE');
    assert.equal(doInst.read().currentAuction.status, 'paused');
    await doInst.alarm(); // flush dirty D1 mirror
    assert.equal(metrics.lastAlarmAt, null);

    doInst.cachedState = undefined; // hibernation
    const reloaded = doInst.read();
    assert.equal(reloaded.currentAuction.status, 'paused');

    const rResumed = structuredClone(reloaded);
    presence(rResumed, 'host', true, now + 10000);
    await doInst.save(reloaded, rResumed, 'PRESENCE_UPDATE');
    assert.equal(doInst.read().currentAuction.status, 'bidding');

    const origNow = Date.now;
    let simNow = now + 10000;
    Date.now = () => simNow;
    try {
      for (let i = 0; i < 200 && metrics.lastAlarmAt != null; i++) {
        simNow = Math.max(simNow + 1, metrics.lastAlarmAt);
        metrics.lastAlarmAt = null;
        if (i % 3 === 0) doInst.cachedState = undefined;
        await doInst.alarm();
      }
    } finally {
      Date.now = origNow;
    }
    assert.equal(doInst.read().status, 'completed', `${mode} should reach completed`);
    assert.equal(metrics.lastAlarmAt, null, `${mode} must not schedule alarms after completion`);
  }

  // Human-only room completes with all unsold
  const now = 1_796_370_000_000;
  const hRoom = createRoom('HUM01', 'host', { name: 'Host', team: 'CSK', auctionType: 'sprint5', isPublic: false }, now);
  command(hRoom, 'u2', { type: 'join', name: 'Human2', team: 'MI' }, now + 1);
  presence(hRoom, 'host', true, now + 2);
  hRoom.playerOrder = hRoom.playerOrder.slice(0, 4);
  command(hRoom, 'host', { type: 'start' }, now + 10);
  const origNow = Date.now;
  let simNow = now + 10;
  Date.now = () => simNow;
  try {
    for (let i = 0; i < 40 && hRoom.status === 'active'; i++) {
      simNow = nextDeadline(hRoom);
      alarmRoom(hRoom, simNow);
    }
  } finally {
    Date.now = origNow;
  }
  assert.equal(hRoom.status, 'completed');
  assert.equal(nextDeadline(hRoom), Infinity);
});
