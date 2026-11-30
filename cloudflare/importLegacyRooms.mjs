import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { getPlayerByOrderIndex, normalizeSquad } from '../src/lib/auctionRules.js';
import { pausedRemainingMs } from '../src/lib/auctionDisplay.js';

export function convertLegacyRoom(id, node) {
  const room = node.room;
  if (!room || ['completed','cancelled'].includes(room.status)) return null;
  if (!/^[A-Z0-9]{1,12}$/.test(id) || !room.hostId || !['waiting','active'].includes(room.status)) throw new Error('Invalid room ' + id);
  const entries = obj => Object.entries(obj || {});
  const playerOrder = Object.values(node.playerOrder || room.playerOrder || {});
  if (!playerOrder.length) throw new Error('Missing player order in ' + id);
  const live = { ...(node.live || {status:'waiting'}) };
  const mode = room.auctionType || 'mega';
  const currentIndex = room.status === 'active' ? playerOrder.findIndex(i => getPlayerByOrderIndex(i, mode)?.id === live.playerId) : 0;
  if (currentIndex < 0) throw new Error('Unknown active lot in ' + id);
  if (live.status === 'paused') live.remainingMs = pausedRemainingMs(live);
  if (['sold','unsold'].includes(live.status) && !Number.isFinite(live.timerEndsAt)) live.timerEndsAt = 1;
  const roomTeams = entries(node.teams).map(([key,t]) => ({ ...t, id:key, squad:normalizeSquad(t.squad) }));
  if (room.status === 'active' && (!['bidding','paused','sold','unsold'].includes(live.status) ||
      (live.status === 'bidding' && !Number.isFinite(live.timerEndsAt)))) throw new Error('Incomplete live lot in ' + id);
  if (live.status === 'sold' && !roomTeams.some(t => t.userId === live.highBidderId && t.squad.some(p => (p?.id || p) === live.playerId))) {
    throw new Error('Unsettled sale in ' + id + '. Finish settlement before export.');
  }
  const players = Object.values(room.players || {}).map(p => ({ ...p, isBot: !!p.isBot || p.id.startsWith('bot_'), isOnline: false }));
  return { ...room, id, server:'server-1', auctionType:mode, players, roomTeams, playerOrder, currentIndex, currentAuction:live,
    messages:entries(node.messages).map(([key,m]) => ({ ...m, id:key })).sort((a,b)=>a.timestamp-b.timestamp).slice(-50),
    bannedPlayers:Object.values(room.bannedPlayers || node.banned_players || {}), tradeOffers:Object.values(node.tradeOffers || {}),
    cooldown:{}, botAt:null };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [output, ...files] = process.argv.slice(2);
  if (!output || !files.length) throw new Error('Usage: node cloudflare/importLegacyRooms.mjs new-file.sql server-export.json [...]');
  const rows = new Map();
  for (const file of files) {
    const root = JSON.parse(await readFile(file,'utf8'));
    for (const [id,node] of Object.entries(root.auctions || root)) {
      const room = convertLegacyRoom(id,node);
      if (!room) continue;
      if (rows.has(id)) throw new Error('Conflicting room codes across exports: ' + id);
      rows.set(id,room);
    }
  }
  const sql = [];
  for (const [id,room] of rows) {
    // D1 limits SQL statement size. Stage bounded pieces, publishing only once every piece exists.
    const chunks = JSON.stringify(room).match(/[\s\S]{1,8000}/gu) || [];

    chunks.forEach((part,i) => sql.push("INSERT INTO legacy_room_parts VALUES('" + id + "'," + i + "," + chunks.length + ",'" + part.replaceAll("'","''") + "');"));
  }
  await writeFile(output,sql.join('\n'),{flag:'wx'});
  console.log('Prepared ' + rows.size + ' waiting/active rooms.');
}

