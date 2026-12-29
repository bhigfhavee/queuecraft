# Architecture and security

## Data model
auth.users (id PK) 1 → N queue_tickets (id PK, owner_id FK auth.users.id ON DELETE CASCADE, title, description, priority, status, created_at, updated_at). The composite index on owner_id/status/updated_at supports ownership-filtered and status-filtered queries. Constraints reject invalid field lengths and enum values even when clients bypass the application API. RLS policies use auth.uid() for row ownership; authenticated role has limited CRUD grants, anon has none. No service role is used.

## Request flow
1. Email/password submitted to same-origin /api/auth. Supabase authenticates, returning a time-limited token.
2. Server sets an HttpOnly session cookie; tokens are not returned to browser JavaScript.
3. /api/workspace extracts token, enforces same-origin writes and validates editable fields; PostgREST executes as the requesting user.
4. PostgreSQL grants/RLS/constraints are final access controls. Browser re-fetches after writes.
5. Guest demo uses sample rows in localStorage, explicitly distinct from the cloud workspace.

## Threat model and limits
- Cross-account data exposure: RLS owner-only read/write/delete and per-user insertion check.
- CSRF: exact Origin/Host check and SameSite cookie; production Secure.
- XSS: no user HTML injection; textContent rendering; restrictive CSP.
- Injection: UUID allowlist and fixed PostgREST filter shape; field whitelist.
- Oversized payload: 16 KB application limit; validation at API and DB.
- [Shared API rate limits](RATE_LIMITS.md) check a network and an email or opaque session before outbound calls. Guest CRUD remains browser-local.
- Remaining: refresh-token rotation/longer sessions, account recovery UX, pagination beyond 200 tickets, optimistic concurrency control, edge filtering, provider quotas and preview verification of shared limits, email delivery setup, observability/backup policy, robust browser E2E authenticated tests and accessible UI review. Do not deploy sensitive or real client data before these controls are reviewed.
- Direct Supabase REST clients with their own JWT can change their own permitted data; server validation is convenience and no substitute for database constraints.

## Tradeoff
A minimal dependency-free JavaScript interface is easier to inspect than a large framework for this exercise. A future migration to React/TypeScript can reuse API contracts. One table keeps validation and isolation testable. Add comments/activity tables with composite ownership constraints and migration tests only when requirements justify them.
