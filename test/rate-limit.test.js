import assert from 'node:assert/strict';
import {test, beforeEach, afterEach} from 'node:test';
import auth from '../api/auth.js';
import workspace from '../api/workspace.js';
import {invoke, mockServices} from '../test-support/http.js';

const login = {action: 'login', email: 'demo@example.invalid', password: 'mock-password'};
const signup = {...login, action: 'signup'};
const ticket = {title: 'Demo ticket', priority: 'High', status: 'Open'};
const url = '/api/workspace?id=9efb2ec5-cd3c-45ac-847b-b41d266aa701';
let services, now;

// A synchronous Redis test double shared by every handler. No network or real clock.
beforeEach(() => {
  services = mockServices();
  const counters = new Map();
  now = 0;
  services.redis = async ([op, script, n, ip, subject, seconds, ...caps], options) => {
    assert.equal(op, 'EVAL');
    assert.match(script, /INCR/);
    assert.equal(n, 2);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer mock-redis-token');
    assert.ok(options.signal instanceof AbortSignal);
    for (const [i, key] of [ip, subject].entries()) {
      let counter = counters.get(key);
      if (!counter || counter.end <= now) {
        counter = {count: 0, end: now + seconds};
        counters.set(key, counter);
      }
      if (++counter.count > caps[i]) return Response.json({result: counter.end - now});
    }
    return Response.json({result: 0});
  };
});
afterEach(() => services.restore());

function blocked(r, wait) {
  assert.equal(r.statusCode, 429);
  assert.equal(r.headers['Retry-After'], String(wait));
  assert.equal(r.headers['Cache-Control'], 'no-store');
  assert.equal(r.headers['Content-Type'], 'application/json');
  assert.deepEqual(r.body, {error: 'Too many requests. Try again later.'});
  assert.equal(r.headers['Set-Cookie'], undefined);
}

test('guest boot and anonymous workspace require no store or cloud configuration', async () => {
  delete process.env.RATE_LIMIT_SECRET;
  for (const handler of [auth, workspace]) {
    assert.equal((await invoke(handler, 'GET', undefined, {session: false})).statusCode, 401);
  }
  assert.equal(services.commands.length, 0);
  assert.equal(services.calls.length, 0);
});

test('origin, method and invalid login checks precede remote work', async () => {
  assert.equal((await invoke(auth, 'POST', login, {origin: null})).statusCode, 403);
  assert.equal((await invoke(auth, 'POST', {})).statusCode, 400);
  assert.equal((await invoke(workspace, 'PUT')).statusCode, 405);
  assert.equal(services.commands.length, 0);
  assert.equal(services.calls.length, 0);
});

test('login failures consume budget across IPs and email case, denied retries do not extend it', async () => {
  services.supabase = async () => Response.json({}, {status: 400});
  for (let i = 0; i < 6; i++) assert.equal((await invoke(auth, 'POST', login)).statusCode, 400);
  now = 570;
  blocked(await invoke(auth, 'POST', {...login, email: ' DEMO@EXAMPLE.INVALID '}, {ip: '192.0.2.7'}), 30);
  now = 599;
  blocked(await invoke(auth, 'POST', login), 1);
  assert.equal(services.calls.length, 6);
  now++;
  assert.equal((await invoke(auth, 'POST', login)).statusCode, 400);
  assert.equal(services.calls.length, 7);
});

test('signup has independent email and network caps despite changing forwarded headers', async () => {
  const attempt = (email, ip) => invoke(auth, 'POST', {...signup, email},
    {ip, extra: {'x-forwarded-for': email, 'x-real-ip': email}});
  for (let i = 0; i < 3; i++) assert.equal((await attempt(signup.email)).statusCode, 200);
  blocked(await attempt(signup.email, '192.0.2.2'), 3600);
  for (let i = 0; i < 2; i++) assert.equal((await attempt(i + '@example.invalid')).statusCode, 200);
  blocked(await attempt('new@example.invalid'), 3600);
  assert.equal((await attempt('new@example.invalid', '192.0.2.2')).statusCode, 200);
  assert.equal((await invoke(auth, 'POST', login)).statusCode, 200);
  assert.equal(services.calls.length, 7);
});

test('parallel writes share one session budget across methods, instances and networks', async () => {
  const second = (await import('../api/workspace.js?second')).default;
  services.supabase = async () => Response.json([ticket]);
  const responses = await Promise.all(Array.from({length: 24}, (_, i) =>
    invoke(i % 2 ? workspace : second, ['POST', 'PATCH', 'DELETE'][i % 3], ticket,
      {url, ip: '192.0.2.' + (i + 1)})));
  assert.equal(responses.filter(r => [200, 201].includes(r.statusCode)).length, 20);
  const denied = responses.filter(r => r.statusCode === 429);
  assert.equal(denied.length, 4);
  for (const r of denied) blocked(r, 60);
  assert.equal(services.calls.length, 20);
  for (const method of ['POST', 'PATCH', 'DELETE']) blocked(await invoke(workspace, method, ticket, {url}), 60);
  assert.equal(services.calls.length, 20);
  assert.equal((await invoke(workspace, 'GET')).statusCode, 200);
  assert.equal((await invoke(workspace, 'POST', ticket, {session: 'other'})).statusCode, 201);
});

test('rotating cookies cannot evade the IP budget', async () => {
  for (let i = 0; i < 90; i++) {
    await invoke(workspace, 'POST', ticket, {session: 'session' + i});
  }
  blocked(await invoke(workspace, 'POST', ticket, {session: 'different'}), 60);
  assert.equal(services.calls.length, 90);
});

test('reads and session checks have separate budgets', async () => {
  for (const [handler, limit] of [[auth, 30], [workspace, 60]]) {
    for (let i = 0; i < limit; i++) assert.equal((await invoke(handler, 'GET')).statusCode, 200);
    blocked(await invoke(handler, 'GET'), 60);
  }
  assert.equal(services.calls.length, 90);
});

test('logout clears the cookie even when remote revocation is limited or unavailable', async () => {
  for (let i = 0; i < 7; i++) {
    if (i === 6) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    const r = await invoke(auth, 'POST', {action: 'logout'});
    assert.equal(r.statusCode, 200);
    assert.match(r.headers['Set-Cookie'], /^qc_session=; .*Max-Age=0/);
  }
  assert.equal(services.calls.length, 5);
});

test('opaque, scoped keys exclude credentials and raw identifiers', async () => {
  await invoke(auth, 'POST', login);
  await invoke(auth, 'GET');
  await invoke(workspace, 'GET');
  for (const cmd of services.commands) {
    assert.match(cmd[3], /^queuecraft:v1:\w+:ip:[a-f0-9]{64}$/);
    assert.match(cmd[4], /^queuecraft:v1:\w+:subject:[a-f0-9]{64}$/);
    for (const raw of [login.email, login.password, '192.0.2.1', 'test-jwt',
      process.env.RATE_LIMIT_SECRET, process.env.UPSTASH_REDIS_REST_TOKEN]) {
      assert.ok(!JSON.stringify(cmd).includes(raw));
    }
  }
  assert.notEqual(services.commands[1][4].split(':').pop(), services.commands[2][4].split(':').pop());
});

test('trusted address selection groups IPv6 /64 and mapped IPv4, ignores headers off Vercel', async () => {
  const key = async (ip, socket) => {
    assert.equal((await invoke(auth, 'GET', undefined, {ip, socket})).statusCode, 200);
    return services.commands.at(-1)[3];
  };
  assert.equal(await key('2001:db8::10'), await key('2001:0db8:0:0:1:2:3:4'));
  assert.notEqual(await key('2001:db8::10'), await key('2001:db8:0:1::1'));
  const v4 = await key('192.0.2.7');
  assert.equal(await key('::ffff:192.0.2.7'), v4);
  delete process.env.VERCEL;
  assert.equal(await key('203.0.113.5', '192.0.2.7'), v4);
});

test('missing or ambiguous source and incomplete or insecure configuration fail closed', async () => {
  const env = process.env;
  for (const [ip, overrides] of [[null, {}], ['192.0.2.1, 192.0.2.2', {}],
    ['192.0.2.1', {RATE_LIMIT_SECRET: 'short'}], ['192.0.2.1', {UPSTASH_REDIS_REST_TOKEN: ''}],
    ...['http://redis.invalid','https://user:password@redis.invalid','https://redis.invalid/other',
      'https://redis.invalid/?unexpected=1','https://redis.invalid/#unexpected'].map(UPSTASH_REDIS_REST_URL =>
      ['192.0.2.1', {UPSTASH_REDIS_REST_URL}])]) {
    process.env = {...env, ...overrides};
    assert.equal((await invoke(auth, 'POST', login, {ip})).statusCode, 503);
  }
  assert.equal(services.commands.length, 0);
  assert.equal(services.calls.length, 0);
});

test('timeouts, provider errors and invalid replies never reach Supabase or leak diagnostics', async t => {
  const log = ['log', 'warn', 'error'].map(name => t.mock.method(console, name, () => {}));
  for (const fail of [
    () => { throw new DOMException('test-jwt', 'TimeoutError'); },
    () => new Response('test-jwt', {status: 429}),
    () => new Response('bad json'),
    ...[{}, {result: 0, error: 'test-jwt'}, {result: '0'}, {result: -1}, {result: 9999}].map(
      value => () => Response.json(value)),
  ]) {
    services.redis = fail;
    for (const r of [await invoke(auth, 'POST', login), await invoke(workspace, 'GET')]) {
      assert.equal(r.statusCode, 503);
      assert.equal(r.headers['Retry-After'], '5');
      assert.equal(r.headers['Cache-Control'], 'no-store');
      assert.deepEqual(r.body, {error: 'Service temporarily unavailable.'});
    }
  }
  for (const method of log) assert.equal(method.mock.callCount(), 0);
  assert.equal(services.calls.length, 0);
});

test('Supabase 429 still maps to a sanitized error independently of the local budget', async () => {
  services.supabase = async () => Response.json({error: 'test-jwt'}, {status: 429});
  const r = await invoke(workspace, 'GET');
  assert.equal(r.statusCode, 429);
  assert.deepEqual(r.body, {error: 'Too many requests. Try again later.'});
  assert.equal(services.calls.length, 1);
});

