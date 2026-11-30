import test from 'node:test';
import assert from 'node:assert/strict';
import { IPL_PLAYERS } from '../src/data/players.js';
import { HUNDRED_PLAYERS } from '../src/data/hundredPlayers.js';
import { MIN_MODERN_RATING, MAX_MODERN_RATING, clampModernRating, computeFallbackRating } from '../src/lib/playerRatings.js';

test('clampModernRating and computeFallbackRating stay within 55-95', () => {
  assert.equal(clampModernRating(10), MIN_MODERN_RATING);
  assert.equal(clampModernRating(99), MAX_MODERN_RATING);
  assert.equal(computeFallbackRating({ set: 'Marquee Set 1', basePrice: 2 }), 88);
  assert.equal(computeFallbackRating({ set: 'Uncapped Batters', basePrice: 0.3 }), 68);
});

test('all modern IPL_PLAYERS have calibrated integer ratings in [55, 95]', () => {
  const modern = IPL_PLAYERS.filter((p) => p.set !== 'Legends');
  assert.ok(modern.length > 250);
  for (const p of modern) {
    assert.equal(Number.isInteger(p.rating), true, `${p.name} rating should be an integer`);
    assert.ok(
      p.rating >= MIN_MODERN_RATING && p.rating <= MAX_MODERN_RATING,
      `${p.name} rating ${p.rating} out of [${MIN_MODERN_RATING}, ${MAX_MODERN_RATING}]`,
    );
  }

  const bumrah = modern.find((p) => p.name === 'Jasprit Bumrah');
  const sky = modern.find((p) => p.name === 'Suryakumar Yadav');
  assert.ok(bumrah && bumrah.rating >= 90, `Expected Bumrah >= 90, got ${bumrah?.rating}`);
  assert.ok(sky && sky.rating >= 88, `Expected SKY >= 88, got ${sky?.rating}`);
});

test('Legends and HUNDRED_PLAYERS ratings remain preserved', () => {
  const abd = IPL_PLAYERS.find((p) => p.set === 'Legends' && p.name === 'AB de Villiers');
  const gayle = IPL_PLAYERS.find((p) => p.set === 'Legends' && p.name === 'Chris Gayle');
  assert.equal(abd?.rating, 97);
  assert.equal(gayle?.rating, 97);

  const buttlerHundred = HUNDRED_PLAYERS.find((p) => p.name === 'Jos Buttler');
  const brookHundred = HUNDRED_PLAYERS.find((p) => p.name === 'Harry Brook');
  assert.equal(buttlerHundred?.rating, 91);
  assert.equal(brookHundred?.rating, 90);
});

