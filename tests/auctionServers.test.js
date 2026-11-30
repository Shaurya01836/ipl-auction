import test from 'node:test';
import assert from 'node:assert/strict';
import { SERVER_LOCAL, isValidServer, normalizeServer, getServerMeta, getServerFromSearch, getAuctionServer, withServerParam } from '../src/lib/auctionServers.js';

test('legacy cloud invitations and directory rows resolve to the unified server', () => {
  for (const hint of ['primary','secondary', ...Array.from({length:7},(_,i)=>'server-'+(i+1))]) {
    assert.equal(getServerFromSearch('?server=' + hint), 'server-1');
    assert.equal(getAuctionServer({settings:{server:hint}}), 'server-1');
    assert.equal(withServerParam('/lobby/ABC123?x=1#team',hint), '/lobby/ABC123?x=1#team');
  }
  assert.equal(getServerFromSearch('?server=bogus'),null);
});

test('SERVER_LOCAL is recognized, normalized, and flagged as isLocal', () => {
  assert.equal(SERVER_LOCAL, 'local');
  assert.equal(isValidServer('local'), true);
  assert.equal(normalizeServer('local'), 'local');
  assert.equal(getServerFromSearch('?server=local'), 'local');
  assert.equal(withServerParam('/auction/SOLO-123456', 'local'), '/auction/SOLO-123456?server=local');
  
  const localMeta = getServerMeta('local');
  assert.equal(localMeta.id, 'local');
  assert.equal(localMeta.isLocal, true);
  assert.match(localMeta.label, /Local/i);
});
