import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTradeToTeams, computeStatsMultiplier, evaluateBotTradeOffer, formatPlayerStatSnippet, validateTradeOffer } from '../src/lib/tradeEngine.js';
import { localAuctionReducer } from '../src/lib/localAuctionEngine.js';
import { calculateCustomTeamState } from '../src/data/retentions.js';
import { TEAMS } from '../src/data/teams.js';

const mockTeams = () => [
  {
    userId: 'human_1',
    teamId: 'MI',
    budgetRemaining: 30.0,
    spent: 90.0,
    squad: [
      { id: 'p_ind_1', name: 'Indian Batter', role: 'Batsman', country: 'IND', bid: 12.0 },
      { id: 'p_os_1', name: 'Overseas Pacer', role: 'Bowler', country: 'AUS', bid: 14.0 },
    ],
  },
  {
    userId: 'bot_RCB',
    teamId: 'RCB',
    budgetRemaining: 25.0,
    spent: 95.0,
    squad: [
      { id: 'p_rcb_1', name: 'Star All-Rounder', role: 'All-Rounder', country: 'ENG', bid: 15.0, rating: 90 },
      { id: 'p_rcb_2', name: 'Domestic Spinner', role: 'Bowler', country: 'IND', bid: 4.0, rating: 78 },
    ],
  },
];

test('validateTradeOffer & applyTradeToTeams: All-Cash trade adjusts purses and squads cleanly', () => {
  const teams = mockTeams();
  const check = validateTradeOffer({
    fromTeam: teams[0],
    toTeam: teams[1],
    offerPlayerIds: [],
    requestPlayerIds: ['p_rcb_2'],
    squadLimit: 25,
    overseasLimit: 8,
  });
  assert.equal(check.valid, true);
  assert.equal(check.fromNetCost, 4.0);
  assert.equal(check.fromNewBudget, 26.0);
  assert.equal(check.toNewBudget, 29.0);

  const updated = applyTradeToTeams(teams, {
    fromTeamId: 'MI',
    toTeamId: 'RCB',
    offerPlayers: check.offerPlayers,
    requestPlayers: check.requestPlayers,
    fromNetCost: check.fromNetCost,
  });
  const mi = updated.find((t) => t.teamId === 'MI');
  const rcb = updated.find((t) => t.teamId === 'RCB');
  assert.equal(mi.budgetRemaining, 26.0);
  assert.equal(rcb.budgetRemaining, 29.0);
  assert.equal(mi.squad.length, 3);
  assert.equal(rcb.squad.length, 1);
  assert.equal(mi.squad.find((p) => p.id === 'p_rcb_2')?.isTraded, true);
});

test('validateTradeOffer & applyTradeToTeams: Player-for-Player swap adjusts purse by salary difference', () => {
  const teams = mockTeams();
  const check = validateTradeOffer({
    fromTeam: teams[0],
    toTeam: teams[1],
    offerPlayerIds: ['p_ind_1'],   // 12 Cr
    requestPlayerIds: ['p_rcb_1'], // 15 Cr -> MI pays +3 Cr
    squadLimit: 25,
    overseasLimit: 8,
  });
  assert.equal(check.valid, true);
  assert.equal(check.fromNetCost, 3.0);
  assert.equal(check.fromNewBudget, 27.0);
  assert.equal(check.toNewBudget, 28.0);
});

test('validateTradeOffer: rejects insufficient purse, squad limit, and overseas limit violations', () => {
  const teams = mockTeams();
  // Purse overflow
  teams[0].budgetRemaining = 2.0;
  const noPurse = validateTradeOffer({
    fromTeam: teams[0],
    toTeam: teams[1],
    offerPlayerIds: [],
    requestPlayerIds: ['p_rcb_2'], // 4 Cr > 2 Cr
    squadLimit: 25,
    overseasLimit: 8,
  });
  assert.equal(noPurse.valid, false);

  // Overseas overflow (max 1 OS)
  teams[0].budgetRemaining = 30.0;
  const osFail = validateTradeOffer({
    fromTeam: teams[0],
    toTeam: teams[1],
    offerPlayerIds: [],
    requestPlayerIds: ['p_rcb_1'], // MI already has 1 OS
    squadLimit: 25,
    overseasLimit: 1,
  });
  assert.equal(osFail.valid, false);

  // Squad limit overflow (max 2)
  const squadFail = validateTradeOffer({
    fromTeam: teams[0],
    toTeam: teams[1],
    offerPlayerIds: [],
    requestPlayerIds: ['p_rcb_2'],
    squadLimit: 2,
    overseasLimit: 8,
  });
  assert.equal(squadFail.valid, false);
});

test('evaluateBotTradeOffer: accepts fair swap and rejects lopsided star steal', () => {
  const teams = mockTeams();
  const fairSwap = evaluateBotTradeOffer({
    botTeam: teams[1],
    offerPlayers: [{ id: 'p_os_1', name: 'Overseas Pacer', role: 'Bowler', country: 'AUS', bid: 14.0, rating: 89 }],
    requestPlayers: [teams[1].squad[0]], // 15 Cr, rating 90
    squadLimit: 25,
    initialBudget: 120,
  });
  assert.equal(fairSwap.accepted, true);

  const lopsided = evaluateBotTradeOffer({
    botTeam: teams[1],
    offerPlayers: [{ id: 'p_low', name: 'Fringe Batter', role: 'Batsman', country: 'IND', bid: 0.5, rating: 68 }],
    requestPlayers: [teams[1].squad[0]], // 15 Cr, rating 90
    squadLimit: 25,
    initialBudget: 120,
  });
  assert.equal(lopsided.accepted, false);
});

test('localAuctionReducer: INIT_AUCTION preAuctionTeams & EXECUTE_TRADE update Solo squads and purses', () => {
  const preTeams = TEAMS.map((t) => {
    const st = calculateCustomTeamState(t.id);
    return {
      teamId: t.id,
      budgetRemaining: st.remainingPurse,
      spent: st.totalSpent,
      squad: st.retainedSquad,
    };
  });

  // Pre-seed a clean completed-style solo state and test EXECUTE_TRADE
  const state = localAuctionReducer(null, {
    type: 'INIT_AUCTION',
    roomId: 'SOLO-TRADE1',
    humanUser: { uid: 'human_1', displayName: 'Manager', team: 'MI' },
    auctionType: 'mini',
    preAuctionTeams: preTeams,
    seed: 123,
    now: 1000,
  });

  const csk = state.roomTeams.find((t) => t.teamId === 'CSK');
  const targetPlayer = csk.squad[csk.squad.length - 1];
  const miBefore = state.roomTeams.find((t) => t.teamId === 'MI');

  const afterTrade = localAuctionReducer(state, {
    type: 'EXECUTE_TRADE',
    fromTeamId: 'MI',
    toTeamId: 'CSK',
    offerPlayerIds: [],
    requestPlayerIds: [targetPlayer.id],
    skipBotCheck: true,
    now: 2000,
  });

  const miAfter = afterTrade.roomTeams.find((t) => t.teamId === 'MI');
  const cskAfter = afterTrade.roomTeams.find((t) => t.teamId === 'CSK');
  assert.equal(miAfter.squad.length, miBefore.squad.length + 1);
  assert.equal(cskAfter.squad.length, csk.squad.length - 1);
  assert.ok(miAfter.budgetRemaining < miBefore.budgetRemaining);
  assert.ok(afterTrade.messages.some((m) => m.text.includes('TRADE: MI')));
});

test('evaluateBotTradeOffer factors career player stats into valuation and GM feedback', () => {
  const starBatter = {
    id: 'p_stat_star',
    name: 'Elite Opener',
    role: 'Batsman',
    country: 'IND',
    bid: 10.0,
    rating: 81,
    stats: { matches: 160, runs: 4600, avg: 36.5, sr: 150.2 },
  };
  const weakBatter = {
    id: 'p_stat_weak',
    name: 'Fringe Opener',
    role: 'Batsman',
    country: 'IND',
    bid: 10.0,
    rating: 81,
    stats: { matches: 15, runs: 220, avg: 18.0, sr: 110.0 },
  };
  const botTeam = {
    userId: 'bot_CSK',
    teamId: 'CSK',
    budgetRemaining: 25.0,
    spent: 95.0,
    squad: [starBatter],
  };

  assert.ok(computeStatsMultiplier(starBatter) > computeStatsMultiplier(weakBatter));
  assert.equal(formatPlayerStatSnippet(starBatter), '4600R • 150.2 SR');

  // Same rating (81) and bid (10 Cr), but elite stats vs weak stats should be rejected
  const rejected = evaluateBotTradeOffer({
    botTeam,
    offerPlayers: [weakBatter],
    requestPlayers: [starBatter],
    squadLimit: 25,
    initialBudget: 120,
    randomFn: () => 0.5,
  });
  assert.equal(rejected.accepted, false);
  assert.ok(rejected.reason.includes('4600R'));
});

test('validateTradeOffer blocks trading a traded player back to their previous franchise', () => {
  const teams = mockTeams();
  const firstCheck = validateTradeOffer({
    fromTeam: teams[0], // MI
    toTeam: teams[1],   // RCB
    offerPlayerIds: ['p_ind_1'],
    requestPlayerIds: ['p_rcb_2'],
    squadLimit: 25,
    overseasLimit: 8,
  });
  assert.equal(firstCheck.valid, true);

  const afterFirst = applyTradeToTeams(teams, {
    fromTeamId: 'MI',
    toTeamId: 'RCB',
    offerPlayers: firstCheck.offerPlayers,
    requestPlayers: firstCheck.requestPlayers,
    fromNetCost: firstCheck.fromNetCost,
  });

  const miAfter = afterFirst.find((t) => t.teamId === 'MI');
  const rcbAfter = afterFirst.find((t) => t.teamId === 'RCB');

  // MI cannot send p_rcb_2 back to RCB, nor re-acquire p_ind_1 from RCB
  const sendBack = validateTradeOffer({
    fromTeam: miAfter,
    toTeam: rcbAfter,
    offerPlayerIds: ['p_rcb_2'],
    requestPlayerIds: ['p_rcb_1'],
    squadLimit: 25,
    overseasLimit: 8,
  });
  assert.equal(sendBack.valid, false);
  assert.ok(sendBack.error.includes('cannot trade the same player back'));

  const reacquire = validateTradeOffer({
    fromTeam: miAfter,
    toTeam: rcbAfter,
    offerPlayerIds: [],
    requestPlayerIds: ['p_ind_1'],
    squadLimit: 25,
    overseasLimit: 8,
  });
  assert.equal(reacquire.valid, false);
  assert.ok(reacquire.error.includes('cannot trade the same player back'));
});

test('evaluateBotTradeOffer allows occasional human-like blunders on close deals but never worst-player steals', () => {
  const teams = mockTeams();
  const slightUnderpay = { id: 'p_mid', name: 'Mid Batter', role: 'Batsman', country: 'IND', bid: 10.5, rating: 82 };
  const target = { ...teams[1].squad[0], bid: 15.0, rating: 90 }; // outgoing ~16.2, incoming ~12.8 (~0.79 ratio)

  const blunderAccept = evaluateBotTradeOffer({
    botTeam: { ...teams[1], squad: [target] },
    offerPlayers: [slightUnderpay],
    requestPlayers: [target],
    squadLimit: 25,
    initialBudget: 120,
    randomFn: () => 0.1,
  });
  assert.equal(blunderAccept.accepted, true);
  assert.equal(blunderAccept.blunder, true);

  const worstPlayer = { id: 'p_worst', name: 'Bench Player', role: 'Batsman', country: 'IND', bid: 0.5, rating: 65 };
  const neverAcceptWorst = evaluateBotTradeOffer({
    botTeam: { ...teams[1], squad: [target] },
    offerPlayers: [worstPlayer],
    requestPlayers: [target],
    squadLimit: 25,
    initialBudget: 120,
    randomFn: () => 0.01,
  });
  assert.equal(neverAcceptWorst.accepted, false);
});

