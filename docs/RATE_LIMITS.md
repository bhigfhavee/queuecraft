# API rate limits

The release decision for [issue #1](https://github.com/bhigfhavee/queuecraft/issues/1)
depends on server-side enforcement and checks in an isolated environment. A Supabase
429 arrives after a request has already consumed provider capacity. Origin checks,
payload validation and row-level security also serve different purposes.

## Starting budgets

Each row has two independent counters. A request must fit both. Thresholds are
proposals for a small demo. Tune them using aggregate traffic and shared-network
impact before a public rollout.

| Operation | Window | Per IPv4 or IPv6 /64 | Per email or session |
| --- | ---: | ---: | ---: |
| Login | 10 min | 20 | 6 per email |
| Signup | 1 hour | 5 | 3 per email |
| GET /api/auth | 1 min | 120 | 30 per session |
| Logout revocation | 1 min | 30 | 5 per session |
| GET /api/workspace | 1 min | 240 | 60 per session |
| Workspace POST, PATCH and DELETE combined | 1 min | 90 | 20 per session |

Login attempts can consume password-checking capacity. Signup can consume email
quotas. Both count successes and failures before calling Auth. The lower signup
budget limits repeated mail requests. A normalized email budget spans networks,
so sustained attempts against one address can temporarily block its owner.
Review account recovery and bot checks before increasing thresholds.

Forged cookies still cost Auth or PostgREST work. An IP budget limits cookie
rotation. A second budget follows the opaque session across networks. This is
per token, so a new valid token gets a fresh session budget. No unverified user
claim controls a key. Supabase still authenticates the JWT and enforces RLS.
Reads can return 200 rows and the UI reads after writes, so reads have a larger,
separate allowance. Sharing one write budget prevents switching methods or
ticket IDs to obtain more writes.

## Enforcement and privacy

- The server sends one [Upstash REST](https://upstash.com/docs/redis/features/restapi)
  request to a shared Redis database before each protected upstream call.
  A [Lua script](https://redis.io/docs/latest/commands/incr/) increments the
  network counter first. Once that counter exceeds its limit, it skips the
  subject counter. A subject denial still consumes network budget.
- Redis starts each fixed window on its first increment and sets expiry once.
  Denied attempts never move that deadline. The first exhausted counter supplies
  the wait time from its remaining TTL, rounded up to at least one second.
  Both counters can be exhausted, so a retry can meet another limit. A burst
  spanning a reset can approach twice a window's allowance.
- With VERCEL=1, trust only a single valid IP from the platform's
  [x-vercel-forwarded-for header](https://vercel.com/docs/headers/request-headers).
  The direct Node server uses the peer socket. Reassess this boundary if adding
  a proxy. Shared NATs can exhaust one another's allowance.
- Keys contain a version, operation, dimension and HMAC-SHA256 digest using an
  independent server secret. Trim and lowercase email for counting. Send no
  raw IP, email, cookie, password, JWT or ticket data to Redis. Never log
  request bodies, headers, keys, provider exceptions or authorization data.
  Use aggregate counts by operation, outcome, status and latency only.
- Reject a local limit with 429 and Retry-After in seconds. Missing configuration,
  ambiguous client IP, timeouts (1.5 s), transport errors and invalid store
  replies fail closed with 503 and Retry-After of 5 seconds. Neither response
  calls Supabase. Responses are generic JSON with Cache-Control: no-store.
  A timeout can still consume a counter. Do not retry the increment automatically.
  An upstream 429 retains its existing sanitized response.
- Logout always expires the browser cookie on a valid same-origin logout
  request. Remote revocation is best effort and may be skipped under limits or
  outages. A 200 confirms local logout only.
- Static pages, assets and localStorage never depend on Redis. A missing cookie
  yields 401 before any remote call. The client checks for a session on load
  and keeps guest tickets local if that check fails. Invalid auth input,
  unsupported methods and invalid origins are rejected locally. Workspace calls
  with a cookie count before ticket validation.

## Rollout checks

1. Set UPSTASH_REDIS_REST_URL (HTTPS root URL), UPSTASH_REDIS_REST_TOKEN
   (write-capable) and RATE_LIMIT_SECRET (generate with `openssl rand -hex 32`)
   on the server only. Use a dedicated store with eviction disabled and an
   independent secret per environment. All instances in one environment must
   share the same store and secret. Rotation resets effective quotas.
2. Run `npm ci --ignore-scripts` and `npm run check`. Tests simulate Redis,
   Supabase, browser storage and time. They do not contact hosted services.
3. Before release, use an isolated preview with test-only Supabase and Redis.
   Verify header provenance, command support, expiry and shared enforcement
   across two instances with a small synthetic quota. Check the last permitted
   request, first rejection, recovery after expiry, missing credentials, logout
   and guest CRUD after reload. Review aggregate 429 and 503 counts and latency.
   Roll back the release if cloud access breaks. Never disable the guard by
   silently allowing traffic on store errors.
4. Verify [Supabase Auth quotas](https://supabase.com/docs/guides/auth/rate-limits)
   and mail settings separately. The provider can see shared server egress.
   Direct Supabase clients bypass these handlers. Keep RLS, database constraints
   and provider-side controls. Multiple networks and sessions can exceed a
   project-wide budget. Consider an aggregate signup budget aligned with SMTP
   capacity and provider bot checks.
5. Add coarse edge limits scoped to the two API paths to contain invalid requests,
   function invocations and Redis costs. Exclude the guest page and assets. Test
   in isolation before enforcement. This patch makes no infrastructure changes.

The local workflow suite also starts a real loopback HTTP server with synthetic
accounts and mocked Supabase/Redis responses. It covers auth cookies, ticket CRUD,
rejected cross-account mutations, logout and expired-session UI recovery without
writing private tickets to guest storage. This is not a hosted RLS verification.

Database regression CI starts an isolated Supabase stack and runs pgTAP against
the actual queue ticket policies. For an existing database, review the
separate `db/harden-ticket-grants.sql` script before applying it to an approved
isolated environment. Do not run it against a public demo without release review.

### Reproducible integration check

Run `TEST_LOCAL_REDIS=1 node --test test/redis-integration.test.js` only against a disposable Redis instance bound to loopback port 6379. The suite submits competing requests from separate handler instances, tests the real Lua script, expiry and failure on a corrupted non-expiring budget, and prints a p95 sample including local CLI startup. This is not a hosted throughput or latency claim. Hosted Redis credentials and authenticated integration still require an isolated deployment.
