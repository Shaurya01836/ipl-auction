import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { convertLegacyRoom } from '../cloudflare/importLegacyRooms.mjs';
import { DatabaseSync } from 'node:sqlite';
import { AuctionRoomDO } from '../cloudflare/AuctionRoomDO.js';
import { getPlayerByOrderIndex } from '../src/lib/auctionRules.js';
import { isOverseasPlayer } from '../src/lib/auctionDisplay.js';

function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  const sockets = [];
  const ctx = {
    getWebSockets: uid => sockets.filter(s => !uid || s.uid === uid),
    storage: { sql: { exec: (sql,...args) => sqlite.prepare(sql).all(...args) },
      transactionSync(fn) { sqlite.exec('BEGIN'); try { fn(); sqlite.exec('COMMIT'); } catch (e) { sqlite.exec('ROLLBACK'); throw e; } },
      setAlarm(at) { ctx.deadline = at; }, deleteAlarm() { ctx.deadline = null; } },
  };
  const directory = new DatabaseSync(':memory:');
  directory.exec(readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8'));
  const env = { DB: {
    prepare(sql) {
      const stmt = directory.prepare(sql);
      return { all: () => stmt.all(), bind: (...args) => ({ all: () => stmt.all(...args) }) };
    },
    batch: async statements => statements.map(stmt => ({results:stmt.all()})),
  } };
  let room = new AuctionRoomDO(ctx, env);
  const stateWrites = () => sqlite.prepare('SELECT total_changes() AS n').get().n;
  function socket(uid) {
    const ws = { uid, readyState: 1, events: [], deserializeAttachment: () => ({uid}),
      send(s) { this.events.push(JSON.parse(s)); }, close(code) { this.readyState = 3; this.code = code; } };
    sockets.push(ws);
    return ws;
  }
  async function http(uid, action) {
    return room.fetch(new Request('https://room/api/room/ABC123', {method:'POST',headers:{'X-Room-User':uid},body:JSON.stringify(action)}));
  }
  async function send(ws, action) {
    const requestId = crypto.randomUUID();
    await room.webSocketMessage(ws, JSON.stringify({...action,requestId}));
    return ws.events.find(e => e.requestId === requestId)?.error;
  }
  return {ctx, directory, socket, http, send, stateWrites, read: () => room.read(), get room() {return room;}, restore() {room = new AuctionRoomDO(ctx,env);} };
}
async function lobby(isPublic = false) {
  const f = fixture();
  assert.equal((await f.http('host',{type:'create',name:'Host',team:'MI',auctionType:'mega',isPublic})).status,200);
  f.host = f.socket('host');
  await f.http('host',{type:'join'});
  f.guest = f.socket('guest');
  assert.equal((await f.http('guest',{type:'join',name:'Guest',team:'CSK'})).status,200);
  return f;
}
test('room serializes competing bids, rejects stale clicks, settles a purse and advances once across restart and alarm retry', async t => {
  t.mock.timers.enable({apis:['Date'],now:10000});
  const f = await lobby();
  assert.equal(await f.send(f.host,{type:'start'}),undefined);
  const id = f.read().currentAuction.playerId;
  const a = { type:'bid',expectedPlayerId:id,amount:10 };
  const results = await Promise.all([f.send(f.host,a),f.send(f.guest,a)]);
  assert.equal(results.filter(Boolean).length,1);
  assert.ok(await f.send(f.guest,{...a,amount:999}));
  assert.ok(await f.send(f.guest,{...a,amount:12,expectedPlayerId:'old'}));
  assert.equal(await f.send(f.guest,{...a,amount:12}),undefined);
  f.restore();
  assert.equal(f.read().currentAuction.currentBid,12);
  t.mock.timers.tick(10000);
  assert.ok(await f.send(f.host,{...a,amount:13}));
  await f.room.alarm();
  await f.room.alarm();
  const sold = f.read();
  assert.equal(sold.roomTeams.find(t => t.userId === 'guest').budgetRemaining,108);
  assert.equal(sold.messages.filter(m => m.type === 'sold_card').length,1);
  t.mock.timers.tick(5000);
  await f.room.alarm();
  await f.room.alarm();
  assert.equal(f.read().currentIndex,1);
  assert.notEqual(f.read().currentAuction.playerId,id);
});
test('warm bids and resyncs use the committed snapshot, then reload once after restart', async t => {
  const f = await lobby();
  await f.send(f.host, {type:'start'});
  const sql = t.mock.method(f.ctx.storage.sql, 'exec');
  const reads = () => sql.mock.calls.filter(call => call.arguments[0].startsWith('SELECT key,value FROM state')).length;
  const id = f.read().currentAuction.playerId;
  assert.equal(await f.send(f.host, {type:'bid', expectedPlayerId:id, amount:10}), undefined);
  await f.send(f.guest, {type:'resync'});
  assert.equal(f.guest.events.at(-1).room.currentAuction.currentBid, 10);
  assert.equal(reads(), 0);
  f.restore();
  await f.send(f.guest, {type:'resync'});
  assert.equal(f.guest.events.at(-1).room.currentAuction.currentBid, 10);
  assert.equal(reads(), 1);
});

test('active-room writes preserve chat, repeat joins, bid extensions and settlement', async t => {
  t.mock.timers.enable({apis:['Date'], now:10000});
  const f = await lobby();
  await f.send(f.host, {type:'start'});
  await f.room.alarm(); // Flush the directory so only the live lot needs an alarm.
  const alarm = t.mock.method(f.ctx.storage, 'setAlarm');
  let lastWrites = f.stateWrites();
  function checkWrites(state, sets) {
    assert.deepEqual([f.stateWrites() - lastWrites, alarm.mock.callCount()], [state, sets]);
    lastWrites = f.stateWrites();
    alarm.mock.resetCalls();
  }
  const originalDeadline = f.ctx.deadline;
  for (let i = 0; i < 10; i++) {
    assert.equal(await f.send(f.host, {type:'chat', kind:'text', text:'message ' + i}), undefined);
  }
  assert.equal(f.guest.events.at(-1).message.text, 'message 9');
  assert.equal(f.ctx.deadline, originalDeadline);
  checkWrites(10, 0);
  const events = f.guest.events.length;
  for (let i = 0; i < 3; i++) assert.equal((await f.http('guest', {type:'join', team:'CSK'})).status, 200);
  assert.equal(f.guest.events.length, events);
  checkWrites(0, 0);
  t.mock.timers.tick(8000);
  const id = f.read().currentAuction.playerId;
  assert.equal(await f.send(f.host, {type:'bid', expectedPlayerId:id, amount:10}), undefined);
  assert.ok(f.ctx.deadline > originalDeadline);
  assert.equal(f.ctx.deadline, f.read().currentAuction.timerEndsAt);
  checkWrites(1, 1);
  t.mock.timers.tick(f.ctx.deadline - Date.now());
  await f.room.alarm();
  assert.equal(f.read().currentAuction.status, 'sold');
  assert.equal(f.ctx.deadline, Date.now() + 5000);
  checkWrites(4, 1);
});

test('chat and a repeat join during directory sync preserve broadcasts and the bid deadline', async t => {
  t.mock.timers.enable({apis:['Date'], now:10000});
  const f = await lobby();
  await f.send(f.host, {type:'start'});
  const firstSync = f.ctx.deadline;
  const auctionDeadline = f.read().currentAuction.timerEndsAt;
  const alarm = t.mock.method(f.ctx.storage, 'setAlarm');
  const writes = f.stateWrites();
  for (let i = 0; i < 10; i++) {
    t.mock.timers.tick(5);
    assert.equal(await f.send(f.host, {type:'chat', kind:'text', text:'pending ' + i}), undefined);
    assert.equal(f.guest.events.at(-1).message.text, 'pending ' + i);
  }
  t.mock.timers.tick(5);
  assert.equal((await f.http('guest', {type:'join'})).status, 200);
  assert.deepEqual([f.stateWrites() - writes, alarm.mock.callCount()], [10, 0]);
  assert.equal(f.ctx.deadline, firstSync);
  t.mock.timers.tick(firstSync - Date.now());
  await f.room.alarm();
  assert.equal(f.read().dirty, null);
  assert.equal(f.ctx.deadline, auctionDeadline);
});

test('squad and overseas ceilings apply to authoritative stored teams',async () => {
  const f = await lobby();
  await f.send(f.host,{type:'start'});
  const r = f.read();
  const index = r.playerOrder.findIndex(n => isOverseasPlayer(getPlayerByOrderIndex(n,'mega')));
  const player = getPlayerByOrderIndex(r.playerOrder[index],'mega');
  f.room.put('currentIndex',index);
  f.room.put('currentAuction',{...r.currentAuction,playerId:player.id});
  const action = {type:'bid',expectedPlayerId:player.id};
  f.room.put('overseasLimit',0);
  assert.match(await f.send(f.guest,action),/overseas/i);
  f.room.put('squadLimit',0);
  assert.match(await f.send(f.guest,action),/squad/i);
});

test('new public lobbies keep seats open and reject manual bot additions', async t => {
  t.mock.timers.enable({apis:['Date'], now:10000});
  const f = await lobby(true);
  f.socket('third');
  await f.http('third', {type:'join', team:'RR'});
  assert.equal(f.read().botAt, null);
  f.restore();
  t.mock.timers.tick(60000);
  await f.room.alarm();
  assert.equal(f.ctx.deadline, null);
  assert.equal(f.read().players.filter(p => p.isBot).length, 0);
  assert.match(await f.send(f.host, {type:'addBot', team:'GT'}), /private rooms/);
  assert.match(await f.send(f.host, {type:'fill'}), /private rooms/);
  assert.equal(f.read().players.filter(p => p.isBot).length, 0);
  assert.equal(await f.send(f.host, {type:'start'}), undefined);
  assert.equal(f.read().botAt, null);
});

test('private cloud hosts can add one bot or fill all remaining seats', async () => {
  const f = await lobby(false);
  assert.equal(await f.send(f.host, {type:'addBot', team:'GT'}), undefined);
  assert.equal(await f.send(f.host, {type:'fill'}), undefined);
  assert.equal(f.read().players.filter(p => p.isBot).length, 8);
  assert.equal(await f.send(f.host, {type:'start'}), undefined);
  assert.ok(f.read().botAt > Date.now());
});

test('an existing lobby bot alarm survives chat and is rearmed on a cold join and early delivery', async t => {
  t.mock.timers.enable({apis:['Date'], now:10000});
  const f = await lobby(true);
  const settings = { ...f.read().settings };
  delete settings.autoFillBots;
  f.room.put('settings', settings);
  assert.equal(f.read().botAt, null);
  const third = f.socket('third');
  await f.http('third', {type:'join', team:'RR'});
  await f.room.alarm();
  const botAt = f.read().botAt;
  assert.ok(botAt >= Date.now() + 20000 && botAt <= Date.now() + 30000);
  const alarm = t.mock.method(f.ctx.storage, 'setAlarm');
  await f.send(f.host, {type:'chat', kind:'text', text:'hello'});
  assert.equal(alarm.mock.callCount(), 0);
  f.restore();
  await f.http('guest', {type:'join'});
  assert.deepEqual(alarm.mock.calls.map(call => call.arguments[0]), [botAt]);
  f.ctx.deadline = null;
  await f.room.alarm();
  assert.equal(f.ctx.deadline, botAt);
  t.mock.timers.tick(botAt - Date.now());
  await f.room.alarm();
  assert.equal(f.read().players.filter(p => p.isBot).length, 1);
  assert.ok(f.ctx.deadline > botAt);
  assert.equal(f.ctx.deadline, f.read().botAt);
  await f.room.webSocketClose(third);
  assert.equal(f.read().botAt, null);
  t.mock.timers.tick(30001);
  await f.room.alarm();
  assert.equal(f.read().players.filter(p => p.isBot).length, 1);
});

test('failed scheduling and a superseded write cannot suppress the next required alarm', async t => {
  t.mock.timers.enable({apis:['Date'], now:10000});
  const f = fixture();
  const state = deadline => ({status:'active', currentAuction:{status:'bidding', timerEndsAt:deadline}});
  let finishFirst;
  const set = t.mock.method(f.ctx.storage, 'setAlarm');
  set.mock.mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }));
  const first = f.room.schedule(state(20000));
  await f.room.schedule(state(30000));
  finishFirst();
  await first;
  await f.room.schedule(state(30000));
  set.mock.mockImplementationOnce(async () => { throw new Error('alarm storage failure'); });
  await assert.rejects(f.room.schedule(state(20000)), /storage failure/);
  await f.room.schedule(state(20000));
  assert.deepEqual(set.mock.calls.map(call => call.arguments[0]), [20000,30000,20000,20000]);
});

test('failed directory sync schedules recovery and a retried alarm restores the lot deadline', async t => {
  t.mock.timers.enable({apis:['Date'], now:10000});
  const f = await lobby();
  await f.send(f.host, {type:'start'});
  t.mock.method(f.room, 'mirror').mock.mockImplementationOnce(async () => { throw new Error('D1 unavailable'); });
  await assert.rejects(f.room.alarm(), /D1 unavailable/);
  assert.ok(f.read().dirty);
  assert.equal(f.ctx.deadline, Date.now() + 5000);
  t.mock.timers.tick(5000);
  f.restore();
  await f.room.alarm();
  assert.equal(f.read().dirty, null);
  assert.equal(f.ctx.deadline, f.read().currentAuction.timerEndsAt);
  assert.equal(f.directory.prepare('SELECT status FROM auctions').get().status, 'active');
});
test('human selection evicts bot atomically, host loss promotes an online human, kick survives restore',async () => {
  const f = await lobby();
  await f.send(f.host,{type:'addBot',team:'RCB'});
  assert.equal(await f.send(f.guest,{type:'team',team:'RCB'}),undefined);
  assert.ok(!f.read().roomTeams.some(t=>t.userId === 'bot_RCB'));
  f.room.put('players',f.read().players.map(p => ({...p,isOnline:true})));
  await f.room.webSocketClose(f.host);
  assert.equal(f.read().hostId,'guest');
  assert.match(await f.send(f.host,{type:'start'}),/host/);
  await f.send(f.guest,{type:'kick',target:'host'});
  assert.equal(f.host.code,4003);
  f.restore();
  assert.equal((await f.http('host',{type:'join'})).status,403);
});


test('manual bot additions, bids and alarm retries leave D1 history and directory counts stable', async t => {
  t.mock.timers.enable({apis:['Date'], now:10000});
  const priv = await lobby(false);
  t.mock.timers.tick(10001);
  await priv.room.alarm();
  assert.equal(priv.read().players.some(p => p.isBot), false);

  const f = await lobby(false);
  f.socket('third');
  await f.http('third', {type:'join', team:'RR'});
  await f.room.alarm();
  const rowsWritten = () => f.directory.prepare('SELECT total_changes() AS n').get().n;
  const baseline = rowsWritten();
  assert.equal(await f.send(f.host, {type:'addBot', team:'GT'}), undefined);
  t.mock.timers.tick(30001);
  await f.room.alarm();
  assert.ok(f.read().players.some(p=>p.isBot));
  assert.equal(rowsWritten(),baseline);
  assert.equal(f.directory.prepare('SELECT is_public FROM auctions').get().is_public,0);
  await f.send(f.host,{type:'start'});
  await f.room.alarm();
  const started = rowsWritten();
  await f.send(f.guest,{type:'bid',expectedPlayerId:f.read().currentAuction.playerId});
  await f.room.alarm();
  assert.equal(rowsWritten(),started);
  await f.send(f.host,{type:'end'});
  await f.room.alarm();
  const ended = rowsWritten();
  await f.room.alarm();
  assert.equal(rowsWritten(),ended);
  assert.deepEqual(f.directory.prepare('SELECT user_id FROM teams ORDER BY user_id').all().map(r=>r.user_id),['guest','host','third']);
});
test('staged legacy room retains its code, roster, purse and paused lot after restore', async () => {
  const f = await lobby();
  await f.send(f.host,{type:'start'});
  await f.send(f.host,{type:'pause'});
  const old = f.read();
  const staged = convertLegacyRoom(old.id,{room:old,live:old.currentAuction,teams:Object.fromEntries(old.roomTeams.map(t=>[t.id,t]))});
  const migrated = fixture();
  migrated.directory.prepare('INSERT INTO legacy_room_parts VALUES(?,0,1,?)').run(old.id,JSON.stringify(staged));
  const res = await migrated.http('guest',{type:'summary'});
  assert.equal(res.status,200);
  migrated.restore();
  assert.equal(migrated.read().currentAuction.playerId,old.currentAuction.playerId);
  assert.equal(migrated.read().currentAuction.remainingMs,old.currentAuction.remainingMs);
  assert.deepEqual(migrated.read().roomTeams,old.roomTeams);
  await migrated.room.alarm();
  assert.equal(migrated.directory.prepare('SELECT count(*) AS n FROM legacy_room_parts').get().n,0);
});

test('directory retry preserves counters and history and still repairs changed data', async () => {
  const f = await lobby();
  await f.send(f.host, {type:'start'});
  await f.send(f.host, {type:'end'});
  await f.room.alarm();
  const completed = f.read();
  const count = () => f.directory.prepare('SELECT total_changes() AS n').get().n;
  const before = count();
  await f.room.mirror(completed);
  assert.equal(count() - before, 0);
  f.directory.exec("UPDATE auctions SET settings=NULL; UPDATE teams SET team_name='stale' WHERE user_id='guest'");
  const changed = count();
  await f.room.mirror(completed);
  assert.equal(count() - changed, 2);
  assert.ok(f.directory.prepare('SELECT settings FROM auctions').get().settings);
  assert.notEqual(f.directory.prepare("SELECT team_name FROM teams WHERE user_id='guest'").get().team_name, 'stale');
});

test('pass votes reset on new bids and the current leader must consent', async () => {
  const f = await lobby();
  await f.send(f.host,{type:'start'});
  const playerId = f.read().currentAuction.playerId;
  const pass = {type:'pass',expectedPlayerId:playerId,expectedStatus:'bidding'};
  await f.send(f.guest,pass);
  await f.send(f.host,{type:'bid',expectedPlayerId:playerId});
  assert.equal(f.read().currentAuction.passes,null);
  await f.send(f.guest,pass);
  assert.equal(f.read().currentAuction.status,'bidding');
  await f.send(f.host,pass);
  assert.equal(f.read().currentAuction.status,'sold');
  assert.match(await f.send(f.host,pass),/changed/);
});
test('only the last host socket disconnect pauses a live lot and reconnect preserves remaining time',async t => {
  t.mock.timers.enable({apis:['Date'],now:30000});
  const f = await lobby();
  const second = f.socket('host');
  await f.send(f.host,{type:'start'});
  t.mock.timers.tick(2000);
  f.restore();
  await f.room.webSocketClose(f.host);
  assert.equal(f.read().currentAuction.status,'bidding');
  await f.room.webSocketClose(second);
  assert.equal(f.read().currentAuction.remainingMs,13000);
  t.mock.timers.tick(10000);
  f.socket('host');
  await f.http('host',{type:'join'});
  assert.equal(f.read().currentAuction.timerEndsAt,Date.now()+13000);
  assert.equal(f.read().players.find(p => p.id === 'host').isOnline, true);
  await f.room.alarm();
  assert.equal(f.ctx.deadline, Date.now()+13000);
  const deadline = f.ctx.deadline;
  await f.http('host',{type:'join'});
  assert.equal(f.ctx.deadline, deadline);
});
test('a Mini trade requires the receiving franchise to accept and is applied only once',async () => {
  const f = fixture();
  await f.http('host',{type:'create',team:'MI',auctionType:'mini'});
  await f.http('guest',{type:'join',team:'CSK'});
  const host = f.socket('host'), guest = f.socket('guest');
  const requested = f.read().roomTeams.find(t=>t.teamId==='CSK').squad.find(p=>p.bid<=1);
  assert.equal(await f.send(host,{type:'trade',toTeamId:'CSK',offerPlayerIds:[],requestPlayerIds:[requested.id]}),undefined);
  const accept = {type:'answerTrade',id:f.read().tradeOffers[0].id,accept:true};
  assert.ok(await f.send(host,accept));
  assert.equal(await f.send(guest,accept),undefined);
  assert.ok(await f.send(guest,accept));
  assert.ok(f.read().roomTeams.find(t=>t.teamId==='MI').squad.some(p=>p.id===requested.id));
});
