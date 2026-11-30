import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import worker from '../cloudflare/worker.js';

test('an authenticated room POST keeps CORS headers when the room backend rejects', async t => {
  const origin = 'https://crickauction.in';
  const project = 'room-test';
  const now = Math.floor(Date.now() / 1000);
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const payload = encode({ iss: 'https://securetoken.google.com/' + project, aud: project, sub: 'tester', iat: now, exp: now + 60 });
  const signed = encode({ alg: 'RS256', kid: 'test' }) + '.' + payload;
  const token = signed + '.' + sign('sha256', Buffer.from(signed), privateKey).toString('base64url');
  t.mock.method(globalThis, 'fetch', async () => Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test' }] }));
  const error = new Error('simulated backend failure');
  const log = t.mock.method(console, 'error', () => {});
  const response = await worker.fetch(new Request('https://worker.test/api/room/ABC123', {
    method: 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + token }, body: JSON.stringify({ type: 'summary' }),
  }), {
    FIREBASE_PROJECT_ID: project,
    AUCTION_ROOMS: { getByName: () => ({ fetch: async () => { throw error; } }) },
  });
  assert.equal(response.status, 500);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
  assert.deepEqual(await response.json(), { error: 'Room service unavailable. Please try again.' });
  assert.ok(log.mock.calls.some(call => call.arguments.includes(error)));
});
