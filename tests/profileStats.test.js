import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUserProfileStats, computeAuctionFinish, getLeagueTier } from '../src/lib/profileStats.js';

test('getLeagueTier returns expected tier and progress', () => {
  assert.equal(getLeagueTier(0).name, 'Rookie');
  assert.equal(getLeagueTier(50).name, 'Contender');
  assert.equal(getLeagueTier(200).name, 'Tactician');
  assert.equal(getLeagueTier(400).name, 'Franchise Pro');
  const hof = getLeagueTier(750);
  assert.equal(hof.name, 'Hall of Fame');
  assert.equal(hof.progressPct, 100);
});

test('computeAuctionFinish ranks teams by AI score or deterministic balance', () => {
  const teams = [
    { teamId: 'MI', squad: [{ id: 'p_1', role: 'Batsman', rating: 90 }, { id: 'p_2', role: 'Bowler', rating: 88 }] },
    { teamId: 'CSK', squad: [{ id: 'p_3', role: 'Batsman', rating: 72 }] },
    { teamId: 'RCB', squad: [{ id: 'p_4', role: 'All-Rounder', rating: 82 }, { id: 'p_5', role: 'Wicket-Keeper', rating: 80 }] },
    { teamId: 'KKR', squad: [{ id: 'p_6', role: 'Bowler', rating: 76 }] },
  ];

  const miFinish = computeAuctionFinish(teams, 'MI');
  assert.equal(miFinish.rank, 1);
  assert.equal(miFinish.is1st, true);
  assert.equal(miFinish.isTop3, true);
  assert.equal(miFinish.isTop4, true);
  assert.equal(miFinish.leaguePoints, 25);

  const aiFinish = computeAuctionFinish(teams, 'CSK', {
    winner: { teamId: 'CSK' },
    teams: [
      { teamId: 'CSK', score: 94 },
      { teamId: 'MI', score: 90 },
      { teamId: 'RCB', score: 85 },
      { teamId: 'KKR', score: 80 },
    ],
  });
  assert.equal(aiFinish.rank, 1);
  assert.equal(aiFinish.rating, 94);
});

test('buildUserProfileStats merges local Solo & Cloud history without double-counting', () => {
  const localRooms = [
    {
      savedAt: 2000,
      state: {
        id: 'SOLO-111',
        hostId: 'u1',
        auctionType: 'mini',
        status: 'completed',
        settings: { budget: 120 },
        roomTeams: [
          {
            userId: 'u1',
            teamId: 'MI',
            teamName: 'Mumbai Indians',
            spent: 90,
            budgetRemaining: 30,
            squad: [
              { id: 'p_a', role: 'Batsman', rating: 92, bid: 15 },
              { id: 'p_b', role: 'Bowler', rating: 90, bid: 12 },
              { id: 'p_c', role: 'All-Rounder', rating: 88, bid: 10 },
              { id: 'p_d', role: 'Wicket-Keeper', rating: 86, bid: 8 },
            ],
          },
          {
            userId: 'bot_CSK',
            teamId: 'CSK',
            teamName: 'Chennai Super Kings',
            spent: 80,
            budgetRemaining: 40,
            squad: [{ id: 'p_e', role: 'Batsman', rating: 70, bid: 5 }],
          },
        ],
      },
    },
  ];

  const remoteHistory = [
    // Duplicate of SOLO-111 should be ignored in favor of local
    { roomId: 'SOLO-111', teamId: 'MI', mode: 'mini', status: 'completed', spent: 90, squad: [] },
    // Cloud completed auction
    {
      roomId: 'CLOUD-222',
      server: 'server-1',
      teamId: 'RCB',
      teamName: 'Royal Challengers',
      mode: 'mega',
      status: 'completed',
      spent: 100,
      squad: [{ id: 'p_x', role: 'Batsman', rating: 80 }],
      finalTeams: [
        { teamId: 'CSK', squad: [{ id: 'p_1', role: 'Batsman', rating: 91 }, { id: 'p_2', role: 'Bowler', rating: 90 }] },
        { teamId: 'MI', squad: [{ id: 'p_3', role: 'All-Rounder', rating: 86 }] },
        { teamId: 'RCB', squad: [{ id: 'p_x', role: 'Batsman', rating: 80 }] },
        { teamId: 'GT', squad: [{ id: 'p_4', role: 'Bowler', rating: 70 }] },
      ],
      createdAt: 1000,
    },
  ];

  const stats = buildUserProfileStats('u1', remoteHistory, 'all', localRooms);
  assert.equal(stats.auctionsPlayed, 2);
  assert.equal(stats.completedCount, 2);
  assert.equal(stats.wins1st, 1);
  assert.equal(stats.top3Finishes, 2);
  assert.equal(stats.top4Finishes, 2);
  assert.equal(stats.leaguePoints, 40); // 25 (1st) + 15 (3rd)
  assert.equal(stats.totalPlayers, 5);
  assert.equal(stats.totalSpent, 190);
});

