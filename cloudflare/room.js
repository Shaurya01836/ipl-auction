import { generatePlayerOrder, getPlayerByOrderIndex, getNextUnsoldPlayerIndex, getSquadConstraintError } from '../src/lib/auctionRules.js';
import { transactBid, transactTeamSale } from '../src/lib/auctionTransactions.js';
import { calculateBotDelay } from '../src/lib/soloAuctionSession.js';
import { evaluateBotBid } from '../src/lib/botEngine.js';
import { simulateBotLot } from '../src/lib/botSimulation.js';
import { calculateCustomTeamState } from '../src/data/retentions.js';
import { getTeamsForMode, pickRandomBotName } from '../src/data/teams.js';
import { MATCHMAKING_COUNTDOWN_MS, getNextMatchmakingHost } from '../src/lib/matchmaking.js';
import { validateTradeOffer, applyTradeToTeams, evaluateBotTradeOffer } from '../src/lib/tradeEngine.js';
import { formatPurse } from '../src/lib/auctionDisplay.js';

const modes = new Map(Object.entries({
  mega: [120, 25, 8], mini: [130, 25, 8], hundred: [2.05, 16, 4],
  sprint5: [60, 5, 2], sprint11: [90, 11, 4], legends: [100, 11, 4],
}));
function requireRule(ok, message) {
  if (!ok) throw new Error(message);
}
const humans = r => r.players.filter(p => !p.isBot);
// Existing lobbies keep the bot policy they started with.
const canAutoFill = r => r.settings.autoFillBots !== false && r.isPublic && humans(r).filter(p => p.isOnline).length >= 3;
const teams = r => getTeamsForMode(r.auctionType);
const free = r => teams(r).filter(t => !r.players.some(p => p.team === t.id));
const lotPlayer = r => getPlayerByOrderIndex(r.playerOrder[r.currentIndex], r.auctionType);

function log(r, now, text, extra = {}) {
  r.messages.push({ id: crypto.randomUUID(), timestamp: now, userId: 'system', userName: 'System', type: 'log', text, ...extra });
  r.messages = r.messages.slice(-50);
}
function removePlayer(r, id) {
  r.players = r.players.filter(p => p.id !== id);
  r.roomTeams = r.roomTeams.filter(t => t.userId !== id);
}
function seat(r, id, name, team, isBot = false, retained) {
  let player = r.players.find(p => p.id === id);
  const franchise = teams(r).find(t => t.id === team);
  requireRule(!team || franchise, 'Unknown franchise.');
  const occupant = team && r.players.find(p => p.team === team && p.id !== id);
  if (occupant) {
    requireRule(!isBot && occupant.isBot, 'This team is already taken.');
    removePlayer(r, occupant.id);
  }
  if (!player) {
    player = { id, name: String(name || 'Manager').slice(0, 100), isHost: id === r.hostId, isBot, isOnline: isBot };
    r.players.push(player);
  }
  if (player.team === team) return;
  Object.assign(player, { team, teamName: franchise?.name || 'Unknown' });
  r.roomTeams = r.roomTeams.filter(t => t.userId !== id);
  if (team) {
    const mini = r.auctionType === 'mini' && calculateCustomTeamState(team, retained);
    r.roomTeams.push({ id: r.id + '_' + id, auctionId: r.id, userId: id, teamId: team, teamName: franchise.name,
      budgetRemaining: mini ? mini.remainingPurse : r.settings.budget, spent: mini ? mini.totalSpent : 0, squad: mini ? mini.retainedSquad : [] });
  }
}
export function createRoom(id, uid, a, now) {
  requireRule(modes.has(a.auctionType), 'Unknown auction mode.');
  const [budget, squadLimit, overseasLimit] = modes.get(a.auctionType);
  const r = { id, hostId: uid, hostName: String(a.name || 'Manager').slice(0,100), server: 'server-1', status: 'waiting',
    isPublic: a.isPublic === true, isMatchmaking: a.isMatchmaking === true, auctionType: a.auctionType,
    squadLimit, overseasLimit, settings: { budget, bidTimer: 10, autoFillBots: false,
      ...(a.auctionType === 'mini' && { miniRoster: '2027-12-03' }) }, createdAt: now,
    playerOrder: generatePlayerOrder(a.auctionType), currentIndex: 0, currentAuction: { status: 'waiting' },
    players: [], bannedPlayers: [], roomTeams: [], messages: [], tradeOffers: [], cooldown: {}, botAt: null };
  if (r.isMatchmaking) r.matchmakingEndsAt = now + MATCHMAKING_COUNTDOWN_MS;
  seat(r, uid, a.name, a.team || '', false, a.customRetainedIds);
  return r;
}
export function scheduleBot(r, now) {
  const live = r.currentAuction;
  r.botAt = null;
  if (r.status === 'waiting' && canAutoFill(r) && free(r).length) {
    r.botAt = now + 20000 + Math.floor(Math.random() * 10001);
  } else if (r.status === 'active' && live.status === 'bidding' && r.players.some(p => p.isBot)) {
    r.botAt = now + Math.floor(calculateBotDelay({ currentBid: live.currentBid, timerMs: r.settings.bidTimer * 1000, remainingMs: live.timerEndsAt - now }));
  }
}
function openLot(r, now, delay) {
  r.currentAuction = { playerId: lotPlayer(r).id, status: 'bidding', currentBid: 0, highBidderId: '', highBidderName: 'No Bids', timerEndsAt: now + delay };
  scheduleBot(r, now);
}
function bid(r, uid, a, now) {
  const team = r.roomTeams.find(t => t.userId === uid);
  requireRule(r.status === 'active' && r.currentAuction.status === 'bidding', 'Bidding is closed.');
  const player = lotPlayer(r);
  const error = getSquadConstraintError({ team, player, ...r });
  requireRule(!error, error);
  requireRule(a.expectedPlayerId === r.currentAuction.playerId && (a.amount == null || Number.isFinite(a.amount)), 'Bid is no longer valid.');
  const live = transactBid(r.currentAuction, { userId: uid, userName: r.players.find(p => p.id === uid).name,
    teamId: team.teamId, playerId: a.expectedPlayerId, now, timerMs: r.settings.bidTimer * 1000,
    budget: team.budgetRemaining, basePrice: player.basePrice, playerSet: player.set, auctionType: r.auctionType, targetBid: a.amount });
  requireRule(live, 'Bid is no longer valid.');
  r.currentAuction = live;
  scheduleBot(r, now);
  return 'BID_PLACED';
}
function finalize(r, now) {
  const live = r.currentAuction;
  const player = lotPlayer(r);
  const sold = !!live.highBidderId;
  live.status = sold ? 'sold' : 'unsold';
  live.timerEndsAt = now + (sold ? 5000 : 2000);
  r.botAt = null;
  if (sold) {
    const index = r.roomTeams.findIndex(t => t.userId === live.highBidderId);
    const team = transactTeamSale(r.roomTeams[index], { roomId: r.id, playerId: player.id, bid: live.currentBid,
      winnerId: live.highBidderId, winnerTeamId: live.highBidderTeamId, initialBudget: r.settings.budget });
    r.roomTeams[index] = team;
    Object.assign(r.players.find(p => p.id === live.highBidderId), { spent: team.spent, squadCount: team.squad.length });
    log(r, now, player.name + ' SOLD to ' + live.highBidderName + ' for ' + formatPurse(live.currentBid, r.auctionType),
      { type: 'sold_card', metadata: { playerId: player.id, teamId: team.teamId, bid: live.currentBid, buyerId: live.highBidderId, buyerName: live.highBidderName } });
  } else log(r, now, player.name + ' UNSOLD');
  return sold ? 'LOT_SOLD' : 'LOT_UNSOLD';
}
function advance(r, now) {
  const curPos = Number.isInteger(r.currentIndex) ? r.currentIndex : -1;
  const index = getNextUnsoldPlayerIndex(r.playerOrder, r.currentAuction.playerId, r.roomTeams, r.auctionType, curPos);
  if (index == null) return finish(r);
  const nextPos = r.playerOrder.indexOf(index, Math.max(0, curPos + 1));
  r.currentIndex = nextPos !== -1 ? nextPos : r.playerOrder.indexOf(index);
  if (humans(r).every(p => !p.isOnline)) {
    r.currentAuction = { playerId: lotPlayer(r).id, status: 'paused', currentBid: 0, highBidderId: '', highBidderName: 'No Bids', remainingMs: r.settings.bidTimer * 1000, pausedAt: now };
    r.botAt = null;
    return 'AUCTION_STATUS';
  }
  openLot(r, now, r.settings.bidTimer * 1000);
  return 'NEXT_LOT';
}
function finish(r) {
  r.status = 'completed';
  r.currentAuction.status = 'completed';
  r.botAt = null;
  return 'AUCTION_STATUS';
}
function addBot(r, team) {
  seat(r, 'bot_' + team, pickRandomBotName(r.players.map(p => p.name), Math.random, r.auctionType), team, true);
}
export function alarmRoom(r, now) {
  const live = r.currentAuction;
  if (r.status === 'active' && live.status !== 'paused' && now >= live.timerEndsAt) {
    return live.status === 'bidding' ? finalize(r, now) : advance(r, now);
  }
  if (!r.botAt || now < r.botAt) return;
  r.botAt = null;
  if (r.status === 'waiting') {
    if (!canAutoFill(r)) return;
    const choices = free(r).filter(t => !(r.cooldown[t.id] > now));
    if (choices.length) addBot(r, choices[Math.floor(Math.random() * choices.length)].id);
    scheduleBot(r, now);
    return 'BOT_ADDED';
  }
  for (const t of r.roomTeams.filter(t => t.userId.startsWith('bot_')).sort(() => Math.random() - 0.5)) {
    const proposal = evaluateBotBid({ ...r, ...live, initialBudget: r.settings.budget, player: lotPlayer(r), botTeam: t });
    if (proposal) return bid(r, t.userId, { amount: proposal.nextBid, expectedPlayerId: live.playerId }, now);
  }
}
export function nextDeadline(r) {
  return Math.min(r.botAt || Infinity, r.status === 'active' && r.currentAuction.status !== 'paused' ? r.currentAuction.timerEndsAt : Infinity);
}
export function presence(r, uid, online, now) {
  const p = r.players.find(p => p.id === uid);
  if (!p || p.isOnline === online) return;
  p.isOnline = online;
  p.lastSeen = now;
  if (r.status === 'waiting' && !r.players.find(p => p.id === r.hostId)?.isOnline) {
    const next = getNextMatchmakingHost(r.players, r.hostId);
    if (next) {
      r.hostId = next.id;
      r.hostName = next.name;
      for (const member of r.players) member.isHost = member.id === next.id;
    }
  }
  const live = r.currentAuction;
  if (r.status === 'active' && (uid === r.hostId || humans(r).every(m => !m.isOnline))) {
    if (!online && live.status === 'bidding' && live.timerEndsAt > now) {
      Object.assign(live, { status: 'paused', remainingMs: live.timerEndsAt - now, pausedAt: now });
      r.botAt = null;
    } else if (online && uid === r.hostId && live.status === 'paused' && live.pausedAt) {
      Object.assign(live, { status: 'bidding', timerEndsAt: now + Math.max(2000, live.remainingMs), remainingMs: null, pausedAt: null });
      scheduleBot(r, now);
    }
  }
  if (r.status === 'waiting') scheduleBot(r, now);
  return 'PRESENCE_UPDATE';
}
export function command(r, uid, a, now) {
  requireRule(!r.bannedPlayers.includes(uid), 'You have been kicked from this room and cannot rejoin.');
  const member = r.players.find(p => p.id === uid);
  const live = r.currentAuction;
  if (a.type === 'join' || a.type === 'team') {
    requireRule(!['completed','cancelled'].includes(r.status), 'This auction has already ended.');
    if (member && a.type === 'join' && (!a.team || member.team === a.team)) return;
    const watchingActiveRoom = r.status === 'active' && a.type === 'join' && !a.team;
    requireRule((r.status === 'waiting' || watchingActiveRoom) && (a.type === 'join' || member), 'This lobby is closed.');
    requireRule(member || humans(r).length < teams(r).length, 'This lobby is full.');
    seat(r, uid, a.name, a.team || '');
    return 'PLAYER_UPDATED';
  }
  requireRule(member, 'Join the room first.');
  if (a.type === 'leave') {
    requireRule(r.status === 'waiting' && r.hostId !== uid, 'Host must cancel the room.');
    removePlayer(r, uid);
    scheduleBot(r, now);
    return 'PLAYER_REMOVED';
  }
  if (a.type === 'chat') {
    requireRule(typeof a.text === 'string' && a.text.trim() && a.text.length <= 4096 && ['text','gif'].includes(a.kind), 'Invalid message.');
    log(r, now, a.text, { userId: uid, userName: member.name, type: a.kind });
    return 'CHAT_MESSAGE';
  }
  if (a.type === 'trade' || a.type === 'answerTrade') return trade(r, uid, a, now);
  if (a.type === 'bid') return bid(r, uid, a, now);
  if (a.type === 'pass') {
    requireRule(r.status === 'active' && member.team && live.playerId === a.expectedPlayerId && live.status === a.expectedStatus, 'Lot has changed.');
    if (['sold','unsold'].includes(live.status)) return advance(r, now);
    requireRule(live.status === 'bidding' && live.timerEndsAt > now, 'Bidding is closed.');
    live.passes ||= {};
    if (live.passes[uid]) delete live.passes[uid];
    else live.passes[uid] = true;
    if (humans(r).filter(p => p.team).every(p => live.passes[p.id])) {
      const bots = r.roomTeams.filter(t => t.userId.startsWith('bot_'));
      const result = simulateBotLot({ ...r, ...live, botTeams: bots, player: lotPlayer(r), initialBudget: r.settings.budget });
      if (result.isSold) Object.assign(live, { currentBid: result.finalBid, highBidderId: result.winnerId, highBidderName: result.winnerName, highBidderTeamId: result.winnerTeamId });
      return finalize(r, now);
    }
    return 'PASS_UPDATE';
  }
  requireRule(uid === r.hostId, 'Only the host can do that.');
  if ((a.type === 'start' && r.status === 'active') || (a.type === 'end' && r.status === 'completed')) return;
  if (a.type === 'kick' && r.status === 'active') {
    const target = r.players.find(p => p.id === a.target);
    requireRule(target && target.id !== uid, 'Invalid manager.');
    r.bannedPlayers.push(target.id);
    removePlayer(r, target.id);
    if (['bidding','paused'].includes(live.status) && live.highBidderId === target.id) Object.assign(live, { currentBid: 0, highBidderId: '', highBidderName: 'No Bids', highBidderTeamId:'', passes:null });
    log(r, now, target.name + ' has been removed from the session.');
    return 'PLAYER_REMOVED';
  }
  if (['start','kick','addBot','removeBot','fill','reset','cancel','convert'].includes(a.type)) {
    requireRule(r.status === 'waiting', 'This lobby is closed.');
    if (a.type === 'start') {
      requireRule(r.players.filter(p => p.team).length >= 2, 'Add at least 2 teams to start the auction.');
      r.status = 'active';
      openLot(r, now, 15000);
      log(r, now, 'Auction started!');
    } else if (a.type === 'cancel' || a.type === 'convert') {
      requireRule(a.type !== 'convert' || humans(r).length === 1, 'Another manager joined the lobby.');
      r.status = 'cancelled';
      r.botAt = null;
    } else if (a.type === 'reset') r.matchmakingEndsAt = now + MATCHMAKING_COUNTDOWN_MS;
    else if (a.type === 'kick' || a.type === 'removeBot') {
      const target = r.players.find(p => p.id === a.target);
      requireRule(target && target.id !== uid && (a.type === 'kick' || target.isBot), 'Invalid manager.');
      if (target.isBot) r.cooldown[target.team] = now + 30000;
      else r.bannedPlayers.push(target.id);
      removePlayer(r, target.id);
      scheduleBot(r, now);
      return target.isBot ? 'BOT_REMOVED' : 'PLAYER_REMOVED';
    } else {
      requireRule(!r.isPublic && !r.isMatchmaking, 'Bots can only be added in private rooms.');
      const slots = free(r).filter(t => a.type === 'fill' || t.id === a.team);
      for (const t of slots) addBot(r, t.id);
      scheduleBot(r, now);
      return 'BOT_ADDED';
    }
    return 'AUCTION_STATUS';
  }
  requireRule(r.status === 'active', 'Auction is not active.');
  if (a.type === 'end') return finish(r);
  if (a.type === 'settings') {
    requireRule([5,10,15,20].includes(a.bidTimer), 'Invalid timer.');
    r.settings.bidTimer = a.bidTimer;
  } else if (a.type === 'pause') {
    if (live.status !== 'bidding' || live.timerEndsAt - now < 2000) return;
    Object.assign(live, { status: 'paused', remainingMs: live.timerEndsAt - now });
    r.botAt = null;
    log(r, now, 'Auction PAUSED by Admin');
  } else if (a.type === 'resume') {
    if (live.status !== 'paused') return;
    Object.assign(live, { status: 'bidding', timerEndsAt: now + Math.max(2000, live.remainingMs), remainingMs: null, pausedAt: null });
    scheduleBot(r, now);
    log(r, now, 'Auction RESUMED by Admin');
  } else throw new Error('Unknown room command.');
  return 'AUCTION_STATUS';
}


function trade(r, uid, a, now) {
  requireRule(r.status === 'waiting' && r.auctionType === 'mini', 'The trade window is closed.');
  let offer;
  if (a.type === 'trade') {
    const to = r.roomTeams.find(t => t.teamId === a.toTeamId);
    requireRule(to && Array.isArray(a.offerPlayerIds) && Array.isArray(a.requestPlayerIds), 'Invalid trade.');
    requireRule(!r.tradeOffers.some(o => o.from === uid && o.to === to.userId && o.status === 'pending'), 'A trade is already pending.');
    offer = { id: crypto.randomUUID(), from: uid, to: to.userId, offerPlayerIds: a.offerPlayerIds, requestPlayerIds: a.requestPlayerIds, status: 'pending', timestamp: now };
  } else {
    offer = r.tradeOffers.find(o => o.id === a.id && o.status === 'pending');
    requireRule(offer && offer.to === uid, 'This trade is no longer available.');
    if (a.accept !== true) {
      offer.status = 'declined';
      return 'TRADE_UPDATE';
    }
  }
  const fromTeam = r.roomTeams.find(t => t.userId === offer.from);
  const toTeam = r.roomTeams.find(t => t.userId === offer.to);
  const terms = validateTradeOffer({ ...r, ...offer, fromTeam, toTeam });
  requireRule(terms.valid, terms.error);
  if (a.type === 'trade') {
    r.tradeOffers.push(offer);
    if (!toTeam.userId.startsWith('bot_')) return 'TRADE_UPDATE';
    if (!evaluateBotTradeOffer({ ...terms, botTeam: toTeam, squadLimit: r.squadLimit, initialBudget: r.settings.budget }).accepted) {
      offer.status = 'declined';
      return 'TRADE_UPDATE';
    }
  }
  r.roomTeams = applyTradeToTeams(r.roomTeams, { ...terms, fromTeamId: fromTeam.teamId, toTeamId: toTeam.teamId, auctionType: r.auctionType });
  offer.status = 'accepted';
  return 'TRADE_UPDATE';
}
