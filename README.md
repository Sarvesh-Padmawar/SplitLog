# SplitLog

SplitLog is a web app for recording shared expenses and tracking who owes whom. This repository contains a React single-page frontend and an Express API.

## Features available today

- Email/password and Google sign-in, email verification, and password reset
- Friend requests and friend search
- Personal expense splitting and group expense creation
- Expense revision history with soft deletion
- Group membership and group balance views
- Settlement requests and responses
- Notifications and live updates through Socket.IO
- Dashboard summaries, recent activity, and charts
- Profile updates and avatar uploads

## Architecture

```mermaid
flowchart LR
  Browser[Browser]
  Vercel[Vercel static SPA + /api rewrite proxy]
  API[Express API on Render]
  Socket[Socket.IO on Render]
  Mongo[(MongoDB Atlas)]
  Cloudinary[Cloudinary]
  SMTP[SMTP provider]
  Redis[(Optional Redis)]

  Browser -->|static assets| Vercel
  Browser -->|same-origin /api/*| Vercel
  Vercel -->|rewrite to /api/*| API
  Browser -->|direct connection with short-lived socket token| Socket
  API --> Mongo
  API --> Cloudinary
  API --> SMTP
  API -. optional cache .-> Redis
```

The browser uses the Vercel origin for HTTP API calls. The `/api/*` rewrite forwards those calls to Render, keeping session cookies same-origin and host-only. Socket.IO connects directly to Render using a short-lived token obtained through the API proxy.

## Stack

- Frontend: React 19, Vite, React Router, Axios, Socket.IO client
- Backend: Node.js, Express 5, Mongoose, Joi, Socket.IO
- Services: MongoDB, Cloudinary, SMTP; Redis caching is optional
- Tests: Vitest, Supertest, and Socket.IO client tests

## Run locally

Requirements: Node.js 22 and MongoDB. Redis, SMTP, Cloudinary, and Google OAuth are needed only for the corresponding integrations.

1. Copy `backend/.env.example` to `backend/.env` and set local values. Never commit `.env`.
2. In `backend`, run `npm ci`, then `npm run dev`.
3. Copy `frontend/splitlog-frontend/.env.example` to `frontend/splitlog-frontend/.env`.
4. In `frontend/splitlog-frontend`, run `npm ci`, then `npm run dev`.
5. Open the Vite URL shown in the terminal (normally `http://localhost:5173`).

Vite proxies `/api/*` to `http://localhost:5000`. Set `VITE_SOCKET_URL` to the backend origin when it is not running locally.

## Environment variables

### Backend

| Variable | Required | Purpose |
| --- | --- | --- |
| `NODE_ENV` | Production | Set to `production` on Render. |
| `PORT` | Render supplies it | HTTP server port. |
| `TRUST_PROXY` | Recommended | Number of trusted proxy hops; set for the deployed topology. |
| `ALLOWED_ORIGINS` | Production | Comma-separated exact browser origins; no paths or trailing slash. |
| `JWT_SECRET` | Production | Random secret used to sign session and socket tokens. |
| `COOKIE_SAME_SITE` | No | `lax` by default and required in production. |
| `MONGO_URI` | Yes | MongoDB connection string. |
| `CLIENT_URL` | Email features | Frontend origin used in email links. |
| `GOOGLE_CLIENT_ID` | Google sign-in | Google OAuth client ID. |
| `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS`, `EMAIL_FROM` | Email features | SMTP transport and sender settings. |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Uploads | Cloudinary credentials. |
| `REDIS_URL` | No | Enables Redis caching when configured. |
| `LEDGER_DEBUG` | No | Enables extra ledger diagnostics when set to `true`. |

### Environment safety

Before connecting, the backend refuses MongoDB URIs without an explicit database name because MongoDB would silently select the `test` database. It also refuses non-production environments when the database name contains `deploy`, `prod`, or `live` (case-insensitive). Set `ALLOW_DEFAULT_DB=true` or `ALLOW_PROD_DB_IN_DEV=true` to explicitly override the corresponding check. Production connections to database names containing `dev`, `test`, or `local` are allowed with a loud warning. These checks reduce accidental connections to the wrong database; they do not replace using separate credentials and databases per environment.

### Frontend

| Variable | Required | Purpose |
| --- | --- | --- |
| `VITE_API_URL` | No | Defaults to same-origin `/api`; use an override only for local development. |
| `VITE_SOCKET_URL` | Production | Direct Render backend origin for Socket.IO. |
| `VITE_GOOGLE_CLIENT_ID` | Google sign-in | Google OAuth client ID embedded in the frontend build. |

## Tests and checks

```powershell
Push-Location backend
npm ci
npm test
Pop-Location

Push-Location frontend\splitlog-frontend
npm ci
npm run lint
npm run build
Pop-Location
```

## Engineering decisions

- Expense, split, settlement, and settlement-allocation amounts are stored as safe integer paise. API and socket payloads keep rupee-valued amount fields through a serialization boundary. Split allocation uses deterministic largest-remainder allocation; equal remainders go to earlier participants, with the payer first where applicable.
- Financial transactions commit before their notifications are delivered; failed or rolled-back transactions do not emit those notifications.
- Expense changes are recorded as append-only revisions in the same transaction. Deleted expenses are tombstoned and excluded from active balances, history, and settlement allocation.
- API errors use a consistent JSON message contract and operational HTTP status.
- CORS controls which browser origins may read cross-origin responses. The API also checks Origin/Referer on cookie-authenticated unsafe methods; CORS alone is not CSRF protection.
- Express 5 request sanitization is implemented in-place for body and params, with a sanitized query parser rather than reassigning the read-only `req.query`.
- Dependency updates have been triaged incrementally; major upgrades are kept separate from compatible security fixes.
- A same-origin Vercel rewrite avoids cross-site session cookies. Socket.IO uses a one-minute, purpose-bound token rather than forwarding the long-lived session cookie to the backend socket origin.

## Known limitations

- There is no CSRF token. Cookie-authenticated unsafe requests rely on the Origin/Referer check and same-origin deployment; this is not a substitute for a CSRF token in every deployment topology.
- The test suite does not yet include real MongoDB integration tests or verify production index creation against a live database.
- Stored financial amounts use integer paise, while API and socket responses remain rupee-valued numbers. The schema change is intentionally reset-and-seed only; there is no migration for existing data.
- Free-tier hosting may sleep between requests, causing cold starts and delayed first responses.

## Local demo data

Only run the reset-and-seed command against a throwaway database. It deletes existing SplitLog users, friendships, groups, expenses, expense revisions, settlements, friend requests, and notifications before creating demo data.

```powershell
Push-Location backend
$env:ALLOW_DB_RESET = "true"
$env:MONGO_URI = "mongodb://127.0.0.1:27017/splitlog_demo"
npm run db:reset-seed
Pop-Location
```

The four demo users share the demo-only password `SplitLogDemo123!`. Do not use this password outside a local demo database. The script refuses to run unless `ALLOW_DB_RESET=true`; in production it also requires `CONFIRM_DB_NAME` to exactly match the connected database name.
