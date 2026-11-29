import test from 'node:test';
import assert from 'node:assert/strict';
import { getNextMatchmakingHost, selectMatchmakingRoom } from '../src/lib/matchmaking.js';

test('selectMatchmakingRoom picks oldest open room where preferredTeam is unclaimed', () => {
  const candidates = [
    {
      id: 'FULL1',
      server: 'server-1',
      auction_type: 'mega',
      players: Array.from({ length: 10 }, (_, i) => ({ id: `u_${i}`, team: `T${i}` })),
    },
    {
      id: 'TAKEN1',
      server: 'server-1',
      auction_type: 'mega',
      players: [{ id: 'u_a', team: 'MI' }, { id: 'u_b', team: 'CSK' }],
    },
    {
      id: 'OPEN1',
      server: 'server-2',
      auction_type: 'mega',
      players: [{ id: 'u_c', team: 'RCB' }],
    },
  ];

  const match = selectMatchmakingRoom(candidates, { mode: 'mega', preferredTeam: 'MI' });
  assert.deepEqual(match, { id: 'OPEN1', server: 'server-2', humanCount: 1, teamAvailable: true, switchedServer: false });

  const fallback = selectMatchmakingRoom([candidates[0], candidates[1]], { mode: 'mega', preferredTeam: 'MI' });
  assert.deepEqual(fallback, { id: 'TAKEN1', server: 'server-1', humanCount: 2, teamAvailable: false, switchedServer: false });
});

test('selectMatchmakingRoom prefers preferredServer and falls back across servers or excludes busy ones', () => {
  const candidates = [
    { id: 'S2_OPEN', server: 'server-2', auction_type: 'mega', players: [{ id: 'u_1', team: 'RCB' }] },
    { id: 'S1_OPEN', server: 'server-1', auction_type: 'mega', players: [{ id: 'u_2', team: 'KKR' }] },
  ];

  const onPreferred = selectMatchmakingRoom(candidates, { mode: 'mega', preferredTeam: 'MI', preferredServer: 'server-1' });
  assert.deepEqual(onPreferred, { id: 'S1_OPEN', server: 'server-1', humanCount: 1, teamAvailable: true, switchedServer: false });

  const switched = selectMatchmakingRoom(candidates, { mode: 'mega', preferredTeam: 'MI', preferredServer: 'server-3' });
  assert.deepEqual(switched, { id: 'S2_OPEN', server: 'server-2', humanCount: 1, teamAvailable: true, switchedServer: true });

  const excluded = selectMatchmakingRoom(candidates, { mode: 'mega', preferredTeam: 'MI', preferredServer: 'server-1', excludeServers: ['server-1'] });
  assert.deepEqual(excluded, { id: 'S2_OPEN', server: 'server-2', humanCount: 1, teamAvailable: true, switchedServer: true });
});

test('selectMatchmakingRoom prioritises rooms with more humans and discovers 10/10 bot-filled lobbies', () => {
  const fullWithBots = {
    id: 'S5_MORE_HUMANS',
    server: 'server-5',
    auction_type: 'mega',
    players: [
      { id: 'u_1', team: 'CSK' },
      { id: 'u_2', team: 'RCB' },
      { id: 'u_3', team: 'KKR' },
      { id: 'bot_MI', team: 'MI', isBot: true },
      { id: 'bot_GT', team: 'GT', isBot: true },
      { id: 'bot_RR', team: 'RR', isBot: true },
      { id: 'bot_SRH', team: 'SRH', isBot: true },
      { id: 'bot_DC', team: 'DC', isBot: true },
      { id: 'bot_PBKS', team: 'PBKS', isBot: true },
      { id: 'bot_LSG', team: 'LSG', isBot: true },
    ],
  };
  const fewerHumansOnPreferred = {
    id: 'S1_ONE_HUMAN',
    server: 'server-1',
    auction_type: 'mega',
    players: [{ id: 'u_9', team: 'CSK' }],
  };

  const picked = selectMatchmakingRoom([fewerHumansOnPreferred, fullWithBots], {
    mode: 'mega',
    preferredTeam: 'MI',
    preferredServer: 'server-1',
  });
  assert.deepEqual(picked, {
    id: 'S5_MORE_HUMANS',
    server: 'server-5',
    humanCount: 3,
    teamAvailable: true,
    switchedServer: true,
  });
});

test('selectMatchmakingRoom respects The Hundred 8-team cap', () => {
  const candidates = [
    {
      id: 'HUND8',
      server: 'server-1',
      auction_type: 'hundred',
      players: Array.from({ length: 8 }, (_, i) => ({ id: `u_${i}`, team: `H${i}` })),
    },
  ];
  assert.equal(selectMatchmakingRoom(candidates, { mode: 'hundred', preferredTeam: 'LDN' }), null);
});

test('getNextMatchmakingHost promotes next online human player', () => {
  const players = [
    { id: 'u_host', name: 'Host', isOnline: true },
    { id: 'bot_CSK', name: 'CSK Bot', isOnline: true },
    { id: 'u_offline', name: 'Away', isOnline: false },
    { id: 'u_next', name: 'NextHuman', isOnline: true },
  ];
  const next = getNextMatchmakingHost(players, 'u_host');
  assert.equal(next?.id, 'u_next');
});

