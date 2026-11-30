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
  return {ctx, directory, socket, http, send, read: () => room.read(), get room() {return room;}, restore() {room = new AuctionRoomDO(ctx,env);} };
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


test('bot drip, bids and alarm retries leave D1 history and directory counts stable', async t => {
  t.mock.timers.enable({apis:['Date'], now:10000});
  const priv = await lobby(false);
  t.mock.timers.tick(10001);
  await priv.room.alarm();
  assert.equal(priv.read().players.some(p => p.isBot), false);

  const f = await lobby(true);
  await f.room.alarm();
  const rowsWritten = () => f.directory.prepare('SELECT total_changes() AS n').get().n;
  const baseline = rowsWritten();
  t.mock.timers.tick(10001);
  await f.room.alarm();
  assert.ok(f.read().players.some(p=>p.isBot));
  assert.equal(rowsWritten(),baseline);
  assert.equal(f.directory.prepare('SELECT is_public FROM auctions').get().is_public,1);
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
  assert.deepEqual(f.directory.prepare('SELECT user_id FROM teams ORDER BY user_id').all().map(r=>r.user_id),['guest','host']);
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
