import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDisplayName } from '../src/lib/displayName.js';

test('display names trim input and validate inclusive Unicode length limits', () => {
  assert.equal(validateDisplayName('  AB  '), 'AB');
  assert.equal(validateDisplayName('🏏'.repeat(24)), '🏏'.repeat(24));
  for (const value of ['   ', 'A', '🏏'.repeat(25)]) assert.throws(() => validateDisplayName(value));
});

test('edits unlock exactly seven days later and saving an unchanged name is harmless', () => {
  const start = 1000;
  const unlock = start + 7 * 86400000;
  assert.throws(() => validateDisplayName('New', 'Old', start, unlock - 1));
  assert.equal(validateDisplayName('New', 'Old', start, unlock), 'New');
  assert.equal(validateDisplayName(' Old ', 'Old', start, start), 'Old');
});
