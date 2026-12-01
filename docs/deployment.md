# Deployment guide

This deployment uses a Vercel static frontend and a Render Node backend, without a custom domain. The browser sends HTTP requests to the Vercel origin; Vercel rewrites `/api/*` to Render. The browser connects directly to Render for Socket.IO with a short-lived socket token.

## 1. MongoDB Atlas

1. Create a MongoDB Atlas cluster and database user.
2. Add the Render outbound network access needed by your Atlas configuration. For a temporary setup, Atlas can allow broad access, but restrict it as soon as practical.
3. Copy the application connection string into Render as `MONGO_URI`. URL-encode special characters in the database username or password.
4. Ensure the database user has read/write access to the application database.

## 2. Render backend

Create a Web Service from this repository:

- Root Directory: `backend`
- Runtime: Node
- Build Command: `npm ci`
- Start Command: `npm start`
- Node version: 22 (set the Render Node version/runtime to 22)
- Health check path: `/api/health`

Set these Render environment variables (use actual service credentials; do not commit them):

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `ALLOWED_ORIGINS` | Exact Vercel production URL, e.g. `https://your-project.vercel.app`, with no trailing slash |
| `CLIENT_URL` | Same exact Vercel production URL, with no trailing slash |
| `TRUST_PROXY` | `2` for the expected client → Vercel → Render forwarded chain; verify the observed forwarded chain after deploy |
| `JWT_SECRET` | A new, randomly generated high-entropy secret, distinct from development |
| `MONGO_URI` | MongoDB Atlas connection string |
| `COOKIE_SAME_SITE` | `lax` (required; production rejects `none` or other values) |
| `EMAIL_HOST` | SMTP host |
| `EMAIL_PORT` | SMTP port (typically `587` or `465`) |
| `EMAIL_USER` | SMTP username |
| `EMAIL_PASS` | SMTP password or provider token |
| `EMAIL_FROM` | Verified sender address |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID used by the backend |
| `REDIS_URL` | Optional Redis URL; leave unset to disable cache |
| `LEDGER_DEBUG` | Optional; normally `false` |

Render supplies `PORT`. Do not set `ALLOWED_ORIGINS` to `*`. Production startup fails when `ALLOWED_ORIGINS` or `JWT_SECRET` is missing, or when `COOKIE_SAME_SITE=none`.

### Proxy hop and client-IP note

`TRUST_PROXY` is the number of proxy hops Express trusts from the backend outward. With a request chain of client → Vercel → Render, and an `X-Forwarded-For` chain containing the client followed by Vercel, `2` trusts the Render-facing proxy and Vercel and resolves the leftmost client IP. Express rate limiters use `req.ip`, so they then key on that client IP.

The actual Render/Vercel forwarding chain can vary by platform routing and plan. Verify the number of forwarded addresses using Render request logs or an authorized diagnostic before relying on IP-based limits. Do not blindly increase this value: trusting more hops than the deployed path permits spoofed forwarded addresses; trusting too few may make rate limits key on a proxy rather than the client.

## 3. Vercel frontend

Create a Vercel project from this repository:

- Root Directory: `frontend/splitlog-frontend`
- Framework Preset: Vite
- Build Command: `npm run build`
- Output Directory: `dist`
- Install Command: `npm ci`

The `vercel.json` in the frontend root rewrites `/api/(.*)` to the backend before its SPA fallback to `/index.html`. Replace the clearly marked `BACKEND_HOST` placeholder in that file with the Render backend hostname (host only; the rule already uses `https://`).

Set Vercel build environment variables:

| Variable | Value |
| --- | --- |
| `VITE_SOCKET_URL` | Render backend HTTPS origin, e.g. `https://your-api.onrender.com` |
| `VITE_GOOGLE_CLIENT_ID` | Google OAuth client ID |
| `VITE_API_URL` | Leave unset or set to `/api` so HTTP uses the same-origin rewrite |

Vite variables are public build-time values. Never put secrets in `VITE_*`.

## 4. Google OAuth

In Google Cloud Console, add the Vercel production origin (for example `https://your-project.vercel.app`) to **Authorized JavaScript origins** for the OAuth client. Add the local Vite origin (`http://localhost:5173`) for local testing. The backend verifies the ID token against the same `GOOGLE_CLIENT_ID`.

## 5. Post-deploy checklist

- Confirm Render starts with Node 22 and `/api/health` returns `200 {"status":"ok"}`.
- Replace `BACKEND_HOST` and confirm Vercel's `/api/health` rewrite reaches Render.
- Confirm production `ALLOWED_ORIGINS` exactly matches the Vercel origin and has no trailing slash.
- Sign in, refresh, sign out, and verify the host-only `HttpOnly; Secure; SameSite=Lax` session cookie is set and cleared.
- Create a split and confirm the socket connection is authenticated; inspect browser network activity to ensure the socket handshake uses a short-lived token, not the session cookie.
- Verify email verification/reset links point to `CLIENT_URL`.
- Test Google sign-in and avatar uploads with the production OAuth and Cloudinary settings.
- Check Render request logs for the effective proxy hop count before trusting IP-based rate limiting.

Render free services may sleep when idle. Expect a cold-start delay on the first API or socket connection after inactivity.
