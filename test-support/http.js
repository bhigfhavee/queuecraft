import assert from 'node:assert/strict';

export function mockServices() {
  const originalFetch = globalThis.fetch;
  const originalEnv = process.env;
  process.env = {...originalEnv,
    SUPABASE_URL: 'https://example.invalid', SUPABASE_PUBLISHABLE_KEY: 'mock-key',
    VERCEL: '1', UPSTASH_REDIS_REST_URL: 'https://redis.invalid',
    UPSTASH_REDIS_REST_TOKEN: 'mock-redis-token', RATE_LIMIT_SECRET: 'a'.repeat(64),
  };
  const services = {
    calls: [], commands: [],
    redis: async () => Response.json({result: 0}),
    supabase: async () => Response.json([]),
    restore() {
      process.env = originalEnv;
      globalThis.fetch = originalFetch;
    },
  };
  globalThis.fetch = async (url, options) => {
    if (url === 'https://redis.invalid') {
      const command = JSON.parse(options.body);
      services.commands.push(command);
      return services.redis(command, options);
    }
    assert.equal(new URL(url).origin, 'https://example.invalid');
    services.calls.push({url, options});
    return services.supabase(url, options);
  };
  return services;
}

export async function invoke(handler, method, body, {
  url = '/api/workspace', session = true, origin = 'https://demo.example',
  ip = '192.0.2.1', socket = '127.0.0.1', extra = {},
} = {}) {
  const headers = {host: 'demo.example', origin, 'x-vercel-forwarded-for': ip, ...extra};
  if (session) headers.cookie = 'qc_session=' + (session === true ? 'test-jwt' : session);
  const req = {method, url, headers, body, socket: {remoteAddress: socket}};
  const response = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(data) { this.body = JSON.parse(data); },
  };
  await handler(req, response);
  return response;
}
