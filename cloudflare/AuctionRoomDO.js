import { teamHistoryStatements } from './teamHistory.js';
import { createRoom, presence, command, alarmRoom, nextDeadline, scheduleBot } from './room.js';

function changes(before, after, path, ops) {
  if (before === after) return;
  if (before && after && typeof before === 'object' && typeof after === 'object' &&
      Array.isArray(before) === Array.isArray(after)) {
    if (Array.isArray(after) && after.length < before.length) {
      ops.push([path, after]);
      return;
    }
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (!(key in after)) ops.push([[...path,key]]);
      else changes(before[key], after[key], [...path,key], ops);
    }
  } else ops.push([path, after]);
}
function directoryStatus(r) {
  return r.currentAuction.status === 'paused' ? 'paused' : r.status;
}
function hostOnline(r) { return !!r.players.find(p => p.id === r.hostId)?.isOnline; }

export class AuctionRoomDO {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  }
  read() {
    // A new instance reloads from SQLite after hibernation. Callers clone before editing.
    return this.cachedState ??= Object.fromEntries([...this.sql.exec('SELECT key,value FROM state')].map(row => [row.key, JSON.parse(row.value)]));
  }
  put(key, value) {
    this.cachedState = undefined;
    this.sql.exec('INSERT INTO state (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, JSON.stringify(value));
  }
  snapshot(ws, r) {
    const { dirty, cooldown, botAt, ...room } = r;
    ws.send(JSON.stringify({ type: 'ROOM_SNAPSHOT', room, serverNow: Date.now() }));
  }
  async schedule(r) {
    const now = Date.now();
    const at = Math.min(nextDeadline(r), r.dirty ? now + 100 : Infinity);
    const confirmed = this.confirmedAlarm?.at;
    // An earlier pending wake-up can flush the directory without delaying the next game event.
    if (confirmed > now && (confirmed === at || (r.dirty && confirmed < at))) return;
    this.confirmedAlarm = undefined;
    if (!Number.isFinite(at)) return this.ctx.storage.deleteAlarm();
    // A superseded or failed write must never confirm a newer schedule.
    const alarm = this.confirmedAlarm = {};
    await this.ctx.storage.setAlarm(at);
    alarm.at = at;
  }
  async save(before, r, type) {
    const ops = [];
    let message;
    const dirty = !before.id || ['PLAYER_UPDATED','PLAYER_REMOVED'].includes(type) ||
      before.hostId !== r.hostId || (r.status === 'waiting' && hostOnline(before) !== hostOnline(r)) || directoryStatus(before) !== directoryStatus(r);
    if (dirty) r.dirty = crypto.randomUUID();
    this.ctx.storage.transactionSync(() => {
      for (const key of Object.keys(r)) {
        const diff = [];
        if (key === 'messages' && before.messages) {
          if (before.messages.at(-1)?.id === r.messages.at(-1)?.id) continue;
          message = r.messages.at(-1);
          this.put(key, r[key]);
          continue;
        }
        changes(before[key], r[key], [key], diff);
        if (!diff.length) continue;
        this.put(key, r[key]);
        if (!['dirty','botAt','cooldown'].includes(key)) ops.push(...diff);
      }
    });
    this.cachedState = r;
    const scheduled = this.schedule(r);
    if (ops.length || message) {
      const data = JSON.stringify({ type: type || 'ROOM_UPDATE', ops, message });
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.send(data);
          if (r.bannedPlayers.includes(ws.deserializeAttachment()?.uid)) ws.close(4003, 'Kicked from room');
        } catch { /* An already closed peer is handled by webSocketClose. */ }
      }
    }
    await scheduled;
  }
  async fetch(request) {
    const id = new URL(request.url).pathname.split('/').pop();
    const uid = request.headers.get('X-Room-User');
    const a = request.method === 'POST' ? await request.json() : null;
    let before = this.read();
    try {
      if (!before.id && a?.type !== 'create') before = await this.restoreLegacy(id);
      if (a?.type === 'create') {
        if (before.id) return Response.json({ error: 'Room code is taken.', code: 'ROOM_CODE_TAKEN' }, { status: 409 });
        const r = createRoom(id, uid, a, Date.now());
        await this.save({ players: [], currentAuction: {} }, r, 'ROOM_CREATED');
        return Response.json({ server: r.server });
      }
      if (!a && (!before.id || before.bannedPlayers.includes(uid))) {
        const [client, ws] = Object.values(new globalThis.WebSocketPair());
        this.ctx.acceptWebSocket(ws);
        ws.close(before.id ? 4003 : 4004, before.id ? 'Kicked from room' : 'Room not found');
        return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'auction' } });
      }
      if (!before.id) return Response.json({ error: 'Room not found!' }, { status: 404 });
      if (before.bannedPlayers.includes(uid)) return Response.json({ error: 'You have been kicked from this room and cannot rejoin.' }, { status: 403 });
      if (a?.type === 'summary') {
        const { id, hostId, hostName, status, auctionType, squadLimit, overseasLimit, players, settings } = before;
        return Response.json({ auction: { id, hostId, hostName, status, auctionType, squadLimit, overseasLimit, players, settings }, teams: before.roomTeams });
      }
      const r = structuredClone(before);
      if (a) {
        const type = command(r, uid, a, Date.now());
        const presenceChange = a.type === 'join' && this.ctx.getWebSockets(uid).length && presence(r, uid, true, Date.now());
        if (a.type === 'join' && !type && !presenceChange) await this.schedule(before);
        else await this.save(before, r, type);
        return Response.json({ server: r.server });
      }
      const [client, ws] = Object.values(new globalThis.WebSocketPair());
      this.ctx.acceptWebSocket(ws, [uid]);
      ws.serializeAttachment({ uid });
      const type = presence(r, uid, true, Date.now());
      if (type) await this.save(before, r, type);
      this.snapshot(ws, this.read());
      return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'auction' } });
    } catch (e) {
      return Response.json({ error: e.message }, { status: 400 });
    }
  }
  async restoreLegacy(id) {
    const db = this.env.DB;
    const [parts, records] = await db.batch([
      db.prepare('SELECT data,total FROM legacy_room_parts WHERE id=? ORDER BY part').bind(id),
      db.prepare('SELECT created_at FROM auctions WHERE id=?').bind(id),
    ]);
    const current = this.read();
    if (current.id || !parts.results.length || parts.results.length !== parts.results[0].total) return current;
    const room = JSON.parse(parts.results.map(row => row.data).join(''));
    room.createdAt = records.results[0]?.created_at || Date.now();
    room.legacyImport = true;
    scheduleBot(room, Date.now());
    await this.save({players:[],currentAuction:{}}, room, 'ROOM_RESTORED');
    return this.read();
  }
  async webSocketMessage(ws, raw) {
    let requestId;
    try {
      if (typeof raw !== 'string' || raw.length > 12000) throw new Error('Invalid room message.');
      const a = JSON.parse(raw);
      requestId = a.requestId;
      const before = this.read();
      const uid = ws.deserializeAttachment().uid;
      if (before.bannedPlayers.includes(uid)) return ws.close(4003, 'Kicked from room');
      if (a.type === 'resync') return this.snapshot(ws, before);
      const r = structuredClone(before);
      const type = command(r, uid, a, Date.now());
      if (type) await this.save(before, r, type);
      ws.send(JSON.stringify({ type: 'ACK', requestId }));
    } catch (e) {
      ws.send(JSON.stringify({ type: 'ACK', requestId, error: e.message }));
    }
  }
  async webSocketClose(ws) {
    const uid = ws.deserializeAttachment()?.uid;
    try { ws.close(); } catch {}
    if (!uid || this.ctx.getWebSockets(uid).some(peer => peer !== ws && peer.readyState === 1)) return;
    const before = this.read();
    const r = structuredClone(before);
    const type = presence(r, uid, false, Date.now());
    if (type) await this.save(before, r, type);
  }
  webSocketError(ws) { return this.webSocketClose(ws); }
  async alarm() {
    this.confirmedAlarm = undefined;
    const before = this.read();
    if (!before.id) return;
    const r = structuredClone(before);
    const type = alarmRoom(r, Date.now());
    await this.save(before, r, type);
    if (r.dirty) {
      try { await this.mirror(r); }
      catch (error) {
        const latest = this.read();
        this.confirmedAlarm = undefined;
        await this.ctx.storage.setAlarm(Math.min(nextDeadline(latest), Date.now() + 5000));
        throw error;
      }
      const latest = this.read();
      if (latest.dirty === r.dirty) {
        if (latest.legacyImport) this.put('legacyImport', false);
        this.put('dirty', null);
        latest.dirty = null;
      }
      await this.schedule(latest);
    }
  }
  async mirror(r) {
    const db = this.env.DB;
    const status = directoryStatus(r);
    const terminal = ['completed','cancelled'].includes(status);
    const settings = r.status === 'completed' ? { ...r.settings, finalTeams: r.roomTeams } : r.settings;
    const stmts = [
      db.prepare(`INSERT OR IGNORE INTO platform_stats(id) VALUES ('global')`),
      db.prepare(`UPDATE platform_stats SET total_count=total_count+1,active_count=active_count+1
        WHERE id='global' AND NOT EXISTS (SELECT 1 FROM auctions WHERE id=?)`).bind(r.id),
      db.prepare(`INSERT OR IGNORE INTO auctions(id,auction_type,is_public,squad_limit,overseas_limit,created_at) VALUES(?,?,?,?,?,?)`)
        .bind(r.id,r.auctionType,+r.isPublic,r.squadLimit,r.overseasLimit,r.createdAt),
    ];
    if (terminal) stmts.push(db.prepare(`UPDATE platform_stats SET active_count=MAX(0,active_count-1)
      WHERE id='global' AND EXISTS(SELECT 1 FROM auctions WHERE id=? AND status NOT IN ('completed','cancelled'))`).bind(r.id));
    stmts.push(db.prepare(`UPDATE auctions SET (status,host_online,players,settings,banned_players) =
        (v.status,v.online,v.players,v.settings,v.banned)
      FROM (SELECT ? AS status, ? AS online, ? AS players, ? AS settings, ? AS banned) AS v
      WHERE id=? AND created_at=? AND (auctions.status,host_online,auctions.players,auctions.settings,banned_players)
        IS NOT (v.status,v.online,v.players,v.settings,v.banned)`)
      .bind(status,+hostOnline(r),JSON.stringify(terminal ? r.players : r.players.filter(p => !p.isBot)),JSON.stringify(settings),JSON.stringify(r.bannedPlayers),r.id,r.createdAt));
    if (r.status === 'completed') stmts.push(...teamHistoryStatements(db, r.roomTeams));
    if (r.legacyImport) stmts.push(db.prepare('DELETE FROM legacy_room_parts WHERE id=?').bind(r.id));
    await db.batch(stmts);
  }
}

