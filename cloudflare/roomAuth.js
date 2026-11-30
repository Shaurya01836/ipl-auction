const decode = value => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
let cachedKeys;
let expires = 0;

export async function verifyRoomToken(token, project) {
  if (!token || token.length > 8192) throw new Error('Invalid token');
  const [header, payload, signature, extra] = token.split('.');
  const parse = value => JSON.parse(new TextDecoder().decode(decode(value)));
  const { kid, alg } = parse(header);
  const claims = parse(payload);
  const now = Date.now() / 1000;
  if (extra !== undefined || alg !== 'RS256' || !kid || !project || claims.aud !== project ||
      claims.iss !== 'https://securetoken.google.com/' + project || !(claims.exp > now) ||
      !(claims.iat <= now + 30) || typeof claims.sub !== 'string' || !claims.sub ||
      claims.sub.length > 128 || claims.sub.startsWith('bot_')) throw new Error('Invalid token');
  if (!cachedKeys || now >= expires) {
    const res = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
    if (!res.ok) throw new Error('Identity service unavailable');
    cachedKeys = (await res.json()).keys;
    expires = now + Number(res.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1] || 300);
  }
  const jwk = cachedKeys.find(k => k.kid === kid);
  if (!jwk) throw new Error('Unknown signing key');
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('jwk', jwk, algorithm, false, ['verify']);
  if (!await crypto.subtle.verify(algorithm, key, decode(signature), new TextEncoder().encode(header + '.' + payload))) throw new Error('Invalid signature');
  return claims.sub;
}

