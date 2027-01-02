# Queuecraft — issue tracker

A small portfolio issue-tracking app with a public, browser-local sample workspace and a private cloud workspace. Live demo: https://queuecraft-demo.vercel.app

## Run locally
Node.js 22+; no external npm dependencies.
```sh
npm ci
npm run check
npm start
```
Open http://127.0.0.1:3000. Guest mode works with no credentials.
To use private cloud mode in a configured Supabase project, apply db/schema.sql once, enable email/password authentication, configure authorized site/redirect URL in Supabase, copy .env.example to .env and supply the project URL and publishable key. Configure the three server-only rate limit variables in .env.example as described in [API rate limits](docs/RATE_LIMITS.md). Cloud requests fail closed if the shared limiter is missing. Run `node --env-file=.env server.js`. Do not add secret/service-role keys.

## Architecture
Browser HTML/CSS/JavaScript → same-origin Node REST endpoints → Supabase Auth and PostgREST → PostgreSQL. Public demo mode is browser localStorage; no data is written to the cloud until authenticated. Private CRUD uses the signed-in user's JWT. RLS denies cross-account reads and writes. Session cookies are HttpOnly, SameSite=Lax, Secure on Vercel. Origin checks reject cross-origin mutations. The backend validates payload size, field lengths, status and priority, and strips client-supplied ownership metadata.

See docs/API.md and docs/ARCHITECTURE.md.

## CI and tests
`npm run check` runs syntax checks and Node tests, including mocked API requests, rate limits, store failures and guest storage. The isolated database migration was applied and RLS metadata verified; a rolled-back two-user SQL fixture checked owner visibility and cross-user read/update/delete denial. Vercel deployed READY; homepage/assets returned 200, anonymous workspace API returned 401. Full authenticated browser signup and CRUD have not been exercised end-to-end; email confirmation configuration and visual browser validation remain review gates. Do not treat this demo as customer-ready.

## Portfolio learning
This implementation was AI-assisted. Review the code, run the demo, explain the data flow, make your own meaningful change, and be transparent about which work you personally completed. No paid client, real users or production SLA is claimed.


## Source release
This repository contains the reviewed portfolio implementation. Current tests use mocked API calls and do not transmit requests to a real database. The hosted demo may lag source changes until a deployment is verified.
