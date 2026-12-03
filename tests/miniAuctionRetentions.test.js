import test from 'node:test';
import assert from 'node:assert/strict';
import { IPL_PLAYERS } from '../src/data/players.js';
import { miniPlayerPool, MINI_AUCTION_PLAYERS } from '../src/data/miniAuctionPlayers.js';
import { TEAMS } from '../src/data/teams.js';
import {
  TOTAL_SALARY_CAP_CR,
  IPL_2027_RETENTIONS,
  IPL_2027_RELEASED_PLAYERS,
  getOfficialRetentions,
  calculateCustomTeamState
} from '../src/data/retentions.js';
import { auctionPlayerById, generatePlayerOrder, getNextUnsoldPlayerIndex } from '../src/lib/auctionRules.js';
import { createRoom, command } from '../cloudflare/room.js';
import { localAuctionReducer } from '../src/lib/localAuctionEngine.js';

test('TATA IPL 2027 financial integrity: all 10 franchises balance to ₹130.00 Cr', () => {
  const teamIds = ['CSK', 'DC', 'GT', 'KKR', 'LSG', 'MI', 'PBKS', 'RR', 'RCB', 'SRH'];

  teamIds.forEach((teamId) => {
    const data = IPL_2027_RETENTIONS[teamId];
    assert.ok(data, `Team data missing for ${teamId}`);
    const sum = parseFloat((data.totalSpent + (data.retentionDeduction || 0) + data.remainingPurse).toFixed(2));
    assert.equal(sum, TOTAL_SALARY_CAP_CR, `${teamId} purse sum must equal ₹130.00 Cr`);
    assert.ok(data.players.length >= 16 && data.players.length <= 22, `${teamId} must have between 16 and 22 retained players`);
  });
});

test('TATA IPL 2027 released player pool: all 83 released players map to IPL_PLAYERS', () => {
  assert.equal(IPL_2027_RELEASED_PLAYERS.length, 83, 'Released player list must contain exactly 83 players');
  assert.equal(IPL_2027_RELEASED_PLAYERS.some((p) => p.id === 'p_200'), false, 'Shahrukh Khan must be removed');
  assert.equal(IPL_2027_RELEASED_PLAYERS.some((p) => p.id === 'p_117'), false, 'Mitchell Starc must not be in released list');
  assert.equal(IPL_2027_RELEASED_PLAYERS.some((p) => p.id === 'p_139'), false, 'Travis Head must not be in released list');
  assert.equal(IPL_2027_RELEASED_PLAYERS.some((p) => p.id === 'p_174'), false, 'Jacob Bethell must not be in released list');

  IPL_2027_RELEASED_PLAYERS.forEach((rel) => {
    const found = IPL_PLAYERS.find((p) => p.id === rel.id);
    assert.ok(found, `Released player ${rel.name} (${rel.id}) must exist in IPL_PLAYERS`);
    assert.equal(found.role, rel.role, `Role mismatch for ${rel.name}`);
    assert.ok(rel.basePrice > 0, `Base price must be positive for ${rel.name}`);
  });
});

test('unregistered players (Mitchell Starc, Travis Head, Jacob Bethell) are excluded from Mini Auction but available in Mega Auction', () => {
  const starc = IPL_PLAYERS.find((p) => p.id === 'p_117');
  const head = IPL_PLAYERS.find((p) => p.id === 'p_139');
  const bethell = IPL_PLAYERS.find((p) => p.id === 'p_174');

  assert.ok(starc && head && bethell, 'All three players must exist in IPL_PLAYERS');
  assert.equal(starc.excludeFromMini, true);
  assert.equal(head.excludeFromMini, true);
  assert.equal(bethell.excludeFromMini, true);

  // Excluded from Mini Auction
  const miniOrder = generatePlayerOrder('mini');
  const miniIds = new Set(miniOrder.map((idx) => miniPlayerPool[idx].id));
  assert.equal(miniIds.has('p_117'), false, 'Mitchell Starc must NOT be in Mini Auction');
  assert.equal(miniIds.has('p_139'), false, 'Travis Head must NOT be in Mini Auction');
  assert.equal(miniIds.has('p_174'), false, 'Jacob Bethell must NOT be in Mini Auction');

  // Included in Mega Auction
  const megaOrder = generatePlayerOrder('mega');
  const megaIds = new Set(megaOrder.map((idx) => IPL_PLAYERS[idx].id));
  assert.equal(megaIds.has('p_117'), true, 'Mitchell Starc must be in Mega Auction');
  assert.equal(megaIds.has('p_139'), true, 'Travis Head must be in Mega Auction');
  assert.equal(megaIds.has('p_174'), true, 'Jacob Bethell must be in Mega Auction');
});

test('MS Dhoni (p_120) and Ajinkya Rahane (p_188) are retired from IPL and are designated as Legends', () => {
  const dhoni = IPL_PLAYERS.find((p) => p.id === 'p_120');
  assert.ok(dhoni, 'MS Dhoni must exist in IPL_PLAYERS');
  assert.equal(dhoni.set, 'Legends', 'MS Dhoni set must be Legends');
  assert.equal(dhoni.rating, 96, 'MS Dhoni must have elite legend rating');
  assert.ok(!dhoni.team, 'MS Dhoni must not have an assigned IPL 2027 team');

  const rahane = IPL_PLAYERS.find((p) => p.id === 'p_188');
  assert.ok(rahane, 'Ajinkya Rahane must exist in IPL_PLAYERS');
  assert.equal(rahane.set, 'Legends', 'Ajinkya Rahane set must be Legends');
  assert.equal(rahane.rating, 82, 'Ajinkya Rahane must have legend rating');
  assert.ok(!rahane.team, 'Ajinkya Rahane must not have an assigned IPL 2027 team');

  // Verify both are included in legends auction order
  const legendsOrder = generatePlayerOrder('legends');
  assert.ok(legendsOrder.some((idx) => IPL_PLAYERS[idx].id === 'p_120'), 'MS Dhoni must be in Legends auction pool');
  assert.ok(legendsOrder.some((idx) => IPL_PLAYERS[idx].id === 'p_188'), 'Ajinkya Rahane must be in Legends auction pool');

  // Verify both are NOT in mini auction order
  const miniOrder = generatePlayerOrder('mini');
  assert.equal(miniOrder.some((idx) => miniPlayerPool[idx].id === 'p_120'), false, 'MS Dhoni must NOT be in Mini auction pool');
  assert.equal(miniOrder.some((idx) => miniPlayerPool[idx].id === 'p_188'), false, 'Ajinkya Rahane must NOT be in Mini auction pool');
});

test('retained players in IPL_PLAYERS are tagged with correct team and retention details', () => {
  let retainedCount = 0;
  for (const [teamId, data] of Object.entries(IPL_2027_RETENTIONS)) {
    data.players.forEach((rp) => {
      const p = IPL_PLAYERS.find((pl) => pl.id === rp.id);
      assert.ok(p, `Retained player ${rp.name} (${rp.id}) must exist in IPL_PLAYERS`);
      assert.equal(p.team, teamId, `Player ${rp.name} must have team === ${teamId}`);
      assert.equal(p.retentionPrice, rp.price, `Player ${rp.name} retentionPrice must match`);
      assert.equal(p.isRetained, true, `Player ${rp.name} must be marked isRetained`);
      retainedCount++;
    });
  }
  assert.equal(retainedCount, 183, 'Exactly 183 players must be retained across 10 franchises');
});

test('Digvesh Rathi (p_1177) is retained in LSG and duplicate p_220 is removed, never in mini auction', () => {
  const p220 = IPL_PLAYERS.find(p => p.id === 'p_220');
  assert.equal(p220, undefined, 'Unassigned duplicate p_220 must not exist in IPL_PLAYERS');

  const lsgRathi = IPL_2027_RETENTIONS.LSG.players.find(p => p.id === 'p_1177');
  assert.ok(lsgRathi, 'Digvesh Rathi (p_1177) must be retained in LSG');

  const p1177 = IPL_PLAYERS.find(p => p.id === 'p_1177');
  assert.ok(p1177, 'Digvesh Rathi (p_1177) must exist in IPL_PLAYERS');
  assert.equal(p1177.team, 'LSG');
  assert.equal(p1177.isRetained, true);

  const miniOrder = generatePlayerOrder('mini');
  const inMini = miniOrder.some(idx => miniPlayerPool[idx].id === 'p_1177' || (miniPlayerPool[idx].name && miniPlayerPool[idx].name.toLowerCase().includes('digvesh')));
  assert.equal(inMini, false, 'Retained LSG player Digvesh Rathi must NOT appear in Mini Auction');
});

test('Lhuan-dre Pretorius is retained in RR (p_1180) and duplicate p_231 is removed, never in mini auction', () => {
  const p231 = IPL_PLAYERS.find(p => p.id === 'p_231');
  assert.equal(p231, undefined, 'Duplicate p_231 must be removed from IPL_PLAYERS');

  const rrPretorius = IPL_2027_RETENTIONS.RR.players.find(p => p.id === 'p_1180');
  assert.ok(rrPretorius, 'Lhuan-dre Pretorius (p_1180) must be retained in RR');

  const miniOrder = generatePlayerOrder('mini');
  const inMini = miniOrder.some(idx => miniPlayerPool[idx].id === 'p_1180' || miniPlayerPool[idx].name.toLowerCase().includes('pretorius'));
  assert.equal(inMini, false, 'Retained RR player Lhuan-dre Pretorius must NOT appear in Mini Auction');
});

test('Yash Raj Punja is retained in RR (p_1181) and duplicate p_340 is removed, never in mini auction', () => {
  const p340 = IPL_PLAYERS.find(p => p.id === 'p_340');
  assert.equal(p340, undefined, 'Duplicate p_340 must be removed from IPL_PLAYERS');

  const rrPunja = IPL_2027_RETENTIONS.RR.players.find(p => p.id === 'p_1181');
  assert.ok(rrPunja, 'Yash Raj Punja (p_1181) must be retained in RR');

  const p1181 = IPL_PLAYERS.find(p => p.id === 'p_1181');
  assert.ok(p1181, 'Yash Raj Punja (p_1181) must exist in IPL_PLAYERS');
  assert.equal(p1181.team, 'RR');
  assert.equal(p1181.isRetained, true);

  const miniOrder = generatePlayerOrder('mini');
  const inMini = miniOrder.some(idx => miniPlayerPool[idx].id === 'p_1181' || miniPlayerPool[idx].name.toLowerCase().includes('punja'));
  assert.equal(inMini, false, 'Retained RR player Yash Raj Punja must NOT appear in Mini Auction');
});

test('Gurnoor Singh Brar (p_1174) and Smaran Ravichandran (p_1183) duplicates are removed, retained in franchises', () => {
  assert.equal(IPL_PLAYERS.find(p => p.id === 'p_224'), undefined, 'Duplicate p_224 must be removed');
  assert.equal(IPL_PLAYERS.find(p => p.id === 'p_257'), undefined, 'Duplicate p_257 must be removed');

  const miniOrder = generatePlayerOrder('mini');
  const hasBrar = miniOrder.some(idx => miniPlayerPool[idx].id === 'p_1174' || miniPlayerPool[idx].name.toLowerCase().includes('gurnoor'));
  const hasSmaran = miniOrder.some(idx => miniPlayerPool[idx].id === 'p_1183' || miniPlayerPool[idx].name.toLowerCase().includes('smaran'));
  assert.equal(hasBrar, false, 'Retained GT player Gurnoor Brar must NOT appear in Mini Auction');
  assert.equal(hasSmaran, false, 'Retained SRH player Smaran Ravichandran must NOT appear in Mini Auction');
});

test('Auqib Nabi (p_1173) is retained in DC and duplicate p_311 is removed, never in mini auction', () => {
  const p311 = IPL_PLAYERS.find(p => p.id === 'p_311');
  assert.equal(p311, undefined, 'Duplicate p_311 must be removed from IPL_PLAYERS');

  const dcAuqib = IPL_2027_RETENTIONS.DC.players.find(p => p.id === 'p_1173');
  assert.ok(dcAuqib, 'Auqib Nabi (p_1173) must be retained in DC');
  assert.equal(dcAuqib.name, 'Auqib Nabi');

  const p1173 = IPL_PLAYERS.find(p => p.id === 'p_1173');
  assert.ok(p1173, 'Auqib Nabi (p_1173) must exist in IPL_PLAYERS');
  assert.equal(p1173.name, 'Auqib Nabi');
  assert.equal(p1173.team, 'DC');
  assert.equal(p1173.isRetained, true);

  const miniOrder = generatePlayerOrder('mini');
  const inMini = miniOrder.some(idx => miniPlayerPool[idx].id === 'p_1173' || (miniPlayerPool[idx].name && miniPlayerPool[idx].name.toLowerCase().includes('auqib')));
  assert.equal(inMini, false, 'Retained DC player Auqib Nabi must NOT appear in Mini Auction');
});

test('Mini draws the official list exactly once with its reserve prices and no retained players', () => {
  const miniOrder = generatePlayerOrder('mini');
  assert.equal(miniOrder.length, 282);
  const retained = new Set(Object.values(IPL_2027_RETENTIONS).flatMap(t => t.players.map(p => p.id)));
  const draw = miniOrder.map(i => miniPlayerPool[i]);
  assert.equal(new Set(draw.map(p => p.id)).size, 282);
  for (const entry of MINI_AUCTION_PLAYERS) {
    const p = draw.find(p => p.name === entry.name);
    assert.equal(p.basePrice, entry.reserveLakh / 100);
    assert.equal(p.miniSetNumber, entry.setNumber);
    assert.ok(p.role && p.country && p.rating && !retained.has(p.id));
  }
});

test('cloud and Solo Mini use official opening bids and preserve the legacy profile', t => {
  t.mock.method(Math, 'random', () => 0.999999);
  const room = createRoom('MINI', 'host', { team:'MI', auctionType:'mini' }, 1000);
  command(room, 'guest', { type:'join', team:'CSK' }, 1000);
  command(room, 'host', { type:'start' }, 1000);
  const id = room.currentAuction.playerId;
  assert.equal(id, MINI_AUCTION_PLAYERS[0].playerId);
  command(room, 'host', { type:'bid', expectedPlayerId:id }, 1001);
  assert.equal(room.currentAuction.currentBid, 2);
  const solo = localAuctionReducer(null, { type:'INIT_AUCTION', roomId:'MINI-SOLO',
    humanUser:{ uid:'host', team:'MI' }, auctionType:'mini' });
  assert.equal(localAuctionReducer(solo, { type:'PLACE_BID', bidderId:'host', now:1001 }).currentAuction.currentBid, 2);
  const legacyIndex = IPL_PLAYERS.findIndex(p => p.id === id);
  assert.equal(miniPlayerPool[legacyIndex], IPL_PLAYERS[legacyIndex]);
  assert.equal(auctionPlayerById(id, {auctionType:'mini'}), IPL_PLAYERS[legacyIndex]);
  assert.equal(auctionPlayerById(id, room).set, 'BA1');
  for (const [i, idx] of room.playerOrder.entries()) {
    assert.equal(getNextUnsoldPlayerIndex(room.playerOrder, miniPlayerPool[idx].id, [], 'mini'), room.playerOrder[i + 1]);
  }
});

test('calculateCustomTeamState: dynamic purse refunds when user releases a player', () => {
  // CSK default: 19 players, 28.05 Cr purse, 99.95 spent
  const defaultState = calculateCustomTeamState('CSK');
  assert.equal(defaultState.remainingPurse, 28.05);
  assert.equal(defaultState.totalSpent, 99.95);
  assert.equal(defaultState.retainedSquad.length, 19);

  // User releases Rahul Chahar (price: 5.2 Cr)
  const cskPlayers = IPL_2027_RETENTIONS.CSK.players;
  const rahul = cskPlayers.find((p) => p.name === 'Rahul Chahar');
  const customIds = cskPlayers.filter((p) => p.id !== rahul.id).map((p) => p.id);
  const updatedState = calculateCustomTeamState('CSK', customIds);

  assert.equal(updatedState.retainedSquad.length, 18);
  assert.equal(updatedState.releasedPlayers.length, 1);
  assert.equal(updatedState.releasedPlayers[0].name, 'Rahul Chahar');
  assert.equal(updatedState.totalSpent, 94.75); // 99.95 - 5.20 = 94.75
  assert.equal(updatedState.remainingPurse, 33.25); // 130.00 - 94.75 - 2.00 = 33.25

  // When generating mini lot order with user release, Rahul Chahar is included!
  const customOrder = generatePlayerOrder('mini', { userReleasedPlayerIds: [rahul.id] });
  assert.equal(customOrder.length, 283, 'Custom release adds a lot');
  const hasRahul = customOrder.some((idx) => miniPlayerPool[idx].id === rahul.id);
  assert.ok(hasRahul, 'Rahul Chahar must now be present in the auction pool');
});

test('localAuctionEngine: INIT_AUCTION in mini mode initializes authentic squads and remaining purses', () => {
  const state = localAuctionReducer(null, {
    type: 'INIT_AUCTION',
    roomId: 'SOLO-MINI01',
    humanUser: { uid: 'u_human', displayName: 'Captain', team: 'CSK' },
    auctionType: 'mini',
    settings: { bidTimer: 10 }
  });

  assert.equal(state.auctionType, 'mini');
  assert.equal(state.settings.budget, 130.0);

  // Human team (CSK) checks
  const humanTeam = state.roomTeams.find((t) => t.teamId === 'CSK');
  assert.ok(humanTeam, 'CSK roomTeam must exist');
  assert.equal(humanTeam.budgetRemaining, 28.05, 'CSK starting purse must be 28.05 Cr');
  assert.equal(humanTeam.spent, 99.95, 'CSK starting spent must be 99.95 Cr');
  assert.equal(humanTeam.squad.length, 19, 'CSK starting squad must have 19 retained players');
  assert.ok(humanTeam.squad.every((p) => p.isRetained === true), 'All starting squad members must be marked isRetained');

  // AI teams check (e.g. MI, PBKS, GT)
  const miTeam = state.roomTeams.find((t) => t.teamId === 'MI');
  assert.equal(miTeam.budgetRemaining, 30.25, 'MI starting purse must be 30.25 Cr');
  assert.equal(miTeam.squad.length, 16, 'MI starting squad must have 16 retained players');

  const pbksTeam = state.roomTeams.find((t) => t.teamId === 'PBKS');
  assert.equal(pbksTeam.budgetRemaining, 25.60, 'PBKS starting purse must be 25.60 Cr');
  assert.equal(pbksTeam.squad.length, 18, 'PBKS starting squad must have 18 retained players');

  const gtTeam = state.roomTeams.find((t) => t.teamId === 'GT');
  assert.equal(gtTeam.budgetRemaining, 8.75, 'GT starting purse must be 8.75 Cr');
  assert.equal(gtTeam.squad.length, 22, 'GT starting squad must have 22 retained players');

  // Verify first live lot is from the unassigned open pool
  assert.equal(state.playerOrder.length, 282, 'Official Mini pool');
  const firstPlayer = miniPlayerPool[state.playerOrder[0]];
  assert.ok(firstPlayer, 'First live lot must exist');
  assert.ok(!firstPlayer.team, 'First lot player must not have an assigned team');
  assert.ok(firstPlayer.set !== 'Legends' || firstPlayer.includeInMini === true, 'First lot player must not be an excluded legend');
});

test('player images: every player has a valid image (Wikipedia URL if available, initial SVG fallback otherwise)', () => {
  assert.equal(IPL_PLAYERS.length, 468);
  const bracewellIdx = IPL_PLAYERS.findIndex((p) => p.id === 'p_1199');
  assert.ok(bracewellIdx !== -1 && IPL_PLAYERS[bracewellIdx].name === 'Michael Bracewell');
  assert.equal(generatePlayerOrder('mini').includes(bracewellIdx), false, 'Michael Bracewell must be excluded from mini');
  assert.equal(generatePlayerOrder('mega').includes(bracewellIdx), true, 'Michael Bracewell must be included in mega');
  assert.equal(generatePlayerOrder('sprint11').includes(bracewellIdx), true, 'Michael Bracewell must be included in sprint11');
  assert.equal(generatePlayerOrder('sprint5').includes(bracewellIdx), true, 'Michael Bracewell must be included in sprint5');
  assert.equal(IPL_PLAYERS.some((p) => p.id === 'p_200'), false, 'Shahrukh Khan must not exist in IPL_PLAYERS');
  const withoutImage = IPL_PLAYERS.filter(p => !p.image || typeof p.image !== 'string' || p.image.trim() === '');
  assert.equal(withoutImage.length, 0, 'Zero players should have missing or empty image');

  // Specific players with verified Wikipedia images
  const lukeWood = IPL_PLAYERS.find(p => p.id === 'p_1163');
  assert.ok(lukeWood.image.includes('wikimedia.org'), 'Luke Wood should have Wikipedia image');

  const auqibNabi = IPL_PLAYERS.find(p => p.id === 'p_1173');
  assert.ok(auqibNabi.image.includes('wikimedia.org'), 'Auqib Nabi should have Wikipedia image');
  assert.equal(auqibNabi.name, 'Auqib Nabi');

  // Players without external photos have offline-safe SVG data URI avatar
  const venu = IPL_PLAYERS.find(p => p.id === 'p_1144');
  assert.ok(venu.image.startsWith('data:image/svg+xml;utf8,'), 'Venugopal Rao should have SVG initials avatar');
  assert.ok(decodeURIComponent(venu.image).includes('>VENUGOPAL<'), 'Venugopal Rao avatar must contain VENUGOPAL');
});

test('cloud multiplayer retentions: calculateCustomTeamState initializes non-host players and heals team state', () => {
  const teams = ['CSK', 'DC', 'GT', 'KKR', 'LSG', 'MI', 'PBKS', 'RR', 'RCB', 'SRH'];

  teams.forEach((teamId) => {
    const customState = calculateCustomTeamState(teamId);
    const official = IPL_2027_RETENTIONS[teamId];

    assert.equal(customState.remainingPurse, official.remainingPurse, `Remaining purse for ${teamId} must match official`);
    assert.equal(customState.totalSpent, official.totalSpent, `Total spent for ${teamId} must match official`);
    assert.equal(customState.retainedSquad.length, official.players.length, `Retained squad length for ${teamId} must match official`);

    // Verify all players in retained squad have bid, team, and isRetained set
    customState.retainedSquad.forEach((rp) => {
      assert.equal(rp.team, teamId);
      assert.equal(rp.bid, rp.price);
      assert.equal(rp.isRetained, true);
    });
  });
});


