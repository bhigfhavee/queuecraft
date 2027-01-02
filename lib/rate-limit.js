import {createHmac} from 'node:crypto';
import {isIP, SocketAddress} from 'node:net';
import {HttpError} from './core.js';

// Fixed windows start on first use. The subject is an email or an opaque
// session, never a user ID taken from an unverified JWT.
const policies = {
  login:   {seconds: 600,  ip: 20,  subject: 6},
  signup:  {seconds: 3600, ip: 5,   subject: 3},
  session: {seconds: 60,   ip: 120, subject: 30},
  logout:  {seconds: 60,   ip: 30,  subject: 5},
  read:    {seconds: 60,   ip: 240, subject: 60},
  write:   {seconds: 60,   ip: 90,  subject: 20},
};

// One atomic operation across instances. Charge the network first so a
// blocked source cannot keep creating new keys by rotating credentials.
const consume = `
for i, key in ipairs(KEYS) do
  local existing = redis.call("GET", key)
  if existing then
    local ttl = redis.call("PTTL", key)
    if ttl < 0 or ttl > tonumber(ARGV[1]) * 1000 or not string.match(existing, '^[1-9][0-9]*$') then
      return redis.error_reply("invalid rate-limit state")
    end
  end
  local count = redis.call("INCR", key)
  if count == 1 then redis.call("EXPIRE", key, ARGV[1]) end
  if count > tonumber(ARGV[i + 1]) then
    local ttl = redis.call("PTTL", key)
    if ttl < 0 then return redis.error_reply("missing expiration") end
    return math.max(1, math.ceil(ttl / 1000))
  end
end
return 0`;

function network(req) {
  // Only the Vercel ingress may supply this header. Never trust a client
  // forwarding chain or use the function's internal socket as a fallback.
  const ip = process.env.VERCEL === '1'
    ? req.headers['x-vercel-forwarded-for'] : req.socket?.remoteAddress;
  if (typeof ip !== 'string' || ip.includes('%') || !isIP(ip)) throw new Error();
  if (isIP(ip) === 4) return ip;
  const canonical = new SocketAddress({address: ip, family: 'ipv6'}).address;
  if (canonical.startsWith('::ffff:')) return canonical.slice(7);
  // Group temporary IPv6 addresses on the same /64.
  const [left, right] = canonical.split('::');
  const head = left ? left.split(':') : [];
  const tail = right ? right.split(':') : [];
  const words = [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail];
  return words.slice(0, 4).join(':') + '::/64';
}

async function consumeBudget(req, action, subject) {
  const {UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token,
         RATE_LIMIT_SECRET: secret} = process.env;
  const endpoint = new URL(url);
  if (!token || !secret || secret.length < 32 || endpoint.protocol !== 'https:' ||
      endpoint.username || endpoint.password || endpoint.pathname !== '/' || endpoint.search || endpoint.hash) {
    throw new Error();
  }
  const {seconds, ip, subject: limit} = policies[action];
  function key(kind, value) {
    const prefix = 'queuecraft:v1:' + action + ':' + kind + ':';
    return prefix + createHmac('sha256', secret).update(prefix).update(value).digest('hex');
  }
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(1500),
    headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
    body: JSON.stringify(['EVAL', consume, 2, key('ip', network(req)),
      key('subject', subject), seconds, ip, limit]),
  });
  if (!response.ok) throw new Error();
  const data = await response.json();
  if (!data || 'error' in data || !Number.isInteger(data.result) ||
      data.result < 0 || data.result > seconds) throw new Error();
  return data.result;
}

export async function rateLimit(req, action, subject) {
  let retry;
  try {
    retry = await consumeBudget(req, action, subject);
  } catch {
    // Never forward provider diagnostics, log identifiers or allow an
    // unmetered fallback when a shared store cannot be reached.
    throw new HttpError(503, 'Service temporarily unavailable.', 5);
  }
  if (retry) throw new HttpError(429, 'Too many requests. Try again later.', retry);
}

