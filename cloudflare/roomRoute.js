import { verifyRoomToken } from './roomAuth.js';

export async function routeRoom(request, env, route, json, withCors) {
  const isSocket = route[1] === 'ws';
  if (isSocket ? request.headers.get('Upgrade')?.toLowerCase() !== 'websocket' : request.method !== 'POST') return json({ error: 'Invalid room request' }, 400);
  const protocols = (request.headers.get('Sec-WebSocket-Protocol') || '').split(',').map(v => v.trim());
  const token = isSocket && protocols[0] === 'auction' ? protocols[1] : request.headers.get('Authorization')?.replace(/^Bearer /, '');
  let uid;
  try { uid = await verifyRoomToken(token, env.FIREBASE_PROJECT_ID); }
  catch { return json({ error: 'Please sign in again.' }, 401); }
  const headers = new Headers(request.headers);
  headers.set('X-Room-User', uid);
  headers.delete('Authorization');
  const stub = env.AUCTION_ROOMS.getByName(route[2]);
  if (isSocket) {
    headers.set('Sec-WebSocket-Protocol', 'auction');
    return stub.fetch(request.url,{headers});
  }
  const body = await request.text();
  if (body.length > 12000) return json({ error: 'Message too large' }, 413);
  let action;
  try { action = JSON.parse(body); } catch { return json({ error: 'Invalid command' }, 400); }
  if (!['create','join','cancel','convert','summary'].includes(action?.type)) return json({ error: 'Invalid command' }, 400);
  if (action.type === 'create' && await env.DB.prepare('SELECT id FROM auctions WHERE id=?1 UNION ALL SELECT id FROM legacy_room_parts WHERE id=?1 LIMIT 1').bind(route[2]).first()) {
    return json({ error: 'Room code is taken.', code: 'ROOM_CODE_TAKEN' }, 409);
  }
  return withCors(await stub.fetch(request.url,{method:'POST',headers,body}));
}

