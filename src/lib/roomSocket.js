import { auth } from './firebase.js';

export function roomUrl(roomId, socket = false) {
  if (!/^[A-Z0-9]{1,12}$/.test(roomId)) throw new Error('Invalid online room code.');
  const url = new URL('/' + (socket ? 'ws' : 'api') + '/room/' + roomId, import.meta.env?.VITE_DIRECTORY_API_URL || window.location.origin);
  if (socket) url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url;
}
const token = async () => {
  await auth.authStateReady();
  if (!auth.currentUser) throw new Error('Please sign in again.');
  return auth.currentUser.getIdToken();
};
export async function roomRequest(id, action) {
  const url = roomUrl(id);
  const response = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json' }, body: JSON.stringify(action) });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { code: result.code });
  return result;
}
function apply(obj, path, index, op) {
  const next = Array.isArray(obj) ? [...obj] : { ...obj };
  const key = path[index];
  if (index + 1 < path.length) next[key] = apply(next[key], path, index + 1, op);
  else if (op.length === 1) delete next[key];
  else next[key] = op[1];
  return next;
}
export function joinOnFirstSnapshot(uid, join) {
  let checked = false;
  return room => {
    if (checked) return;
    checked = true;
    if (!room.players.some(player => player.id === uid) && !room.bannedPlayers.includes(uid)) join();
  };
}
export function openRoom(id, onState, onClose, onSnapshot) {
  const url = roomUrl(id, true);
  let ws, timer, room, closed = false, tries = 0, offset = 0;
  const pending = new Map();
  function disconnected(reason, terminal) {
    for (const p of pending.values()) p.reject(new Error('Disconnected. Check the latest room state.'));
    pending.clear();
    room = null;
    if (closed) return;
    onClose(reason, terminal);
    if (!terminal) timer = setTimeout(connect, Math.min(15000, 400 * 2 ** tries++) + Math.random() * 250);
  }
  async function connect() {
    try {
      const jwt = await token();
      if (closed) return;
      const start = Date.now();
      ws = new WebSocket(url, ['auction', jwt]);
      ws.onmessage = ({data}) => {
        if (closed) return;
        const msg = JSON.parse(data);
        if (msg.type === 'ACK') {
          const p = pending.get(msg.requestId);
          pending.delete(msg.requestId);
          if (msg.error) p?.reject(new Error(msg.error));
          else p?.resolve();
        } else if (msg.type === 'ROOM_SNAPSHOT') {
          tries = 0;
          offset = msg.serverNow - (Date.now() + start) / 2;
          room = msg.room;
          onState(room);
          onSnapshot?.(room);
        } else if (room && msg.ops) {
          for (const op of msg.ops) room = apply(room, op[0], 0, op);
          if (msg.message && !room.messages.some(entry => entry.id === msg.message.id)) {
            room = { ...room, messages: [...room.messages, msg.message].slice(-50) };
          }
          onState(room);
        }
      };
      ws.onclose = e => disconnected(e.reason, [4003,4004].includes(e.code));
    } catch (e) { disconnected(e.message, false); }
  }
  const hide = () => { closed = true; clearTimeout(timer); ws?.close(); };
  const show = e => { if (e.persisted) { closed = false; connect(); } };
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', show);
  connect();
  return {
    id, now: () => Date.now() + offset,
    send(action) {
      if (!room || ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Reconnecting to the auction.'));
      const requestId = crypto.randomUUID();
      return new Promise((resolve, reject) => {
        pending.set(requestId, { resolve, reject });
        ws.send(JSON.stringify({ ...action, requestId }));
      });
    },
    close() {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
      closed = true;
      clearTimeout(timer);
      ws?.close();
      disconnected();
    },
  };
}

