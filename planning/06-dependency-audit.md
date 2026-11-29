# Dependency security triage

## Baseline

Read-only production audits (`npm audit --omit=dev`) on branch `a5-deps`:

| Package | Baseline findings |
|---|---:|
| Backend | 12: 2 moderate, 8 high, 2 critical |
| Frontend | 7: 1 moderate, 6 high |

`npm audit fix --dry-run --omit=dev` identified semver-compatible targets for every affected package except Nodemailer. The audit recommends Nodemailer 10.6.1, a major upgrade; it is excluded from automatic fixes below.

## Findings

| Package | Severity | Installed version | Fixed version | Direct or transitive | Semver-compatible fix or major upgrade | Reachable in this app | Risk of upgrading |
|---|---|---:|---:|---|---|---|---|
| `body-parser` | High | 2.2.1 | 2.4.0 | Transitive | Semver-compatible | Express JSON parsing in [`app.js`](../backend/src/app.js#L66). | Request parsing behavior; exercise malformed/compressed JSON handling. |
| `engine.io` | High | 6.6.9 | 6.6.13 | Transitive | Semver-compatible | Socket.IO server is initialized in [`socket/index.js`](../backend/src/socket/index.js#L1). | Socket transport and handshake behavior; run socket smoke tests. |
| `express-rate-limit` | Moderate | 8.3.1 | 8.7.5 | Direct | Semver-compatible | Global and auth rate limiters in [`app.js`](../backend/src/app.js#L4) and [`rateLimit.middleware.js`](../backend/src/middleware/rateLimit.middleware.js#L10). | Check limiter headers, IP handling, and auth throttling. |
| `ip-address` | High | 10.1.0 | 10.7.7 | Transitive | Semver-compatible | Pulled in by rate limiting; see [`rateLimit.middleware.js`](../backend/src/middleware/rateLimit.middleware.js#L10). | IP parsing and subnet decisions may change; verify proxy/IP trust configuration. |
| `joi` | High | 18.2.1 | 18.3.2 | Direct | Semver-compatible | Auth and group input validation in [`auth.validators.js`](../backend/src/modules/auth/auth.validators.js#L1) and [`group.validators.js`](../backend/src/modules/group/group.validators.js#L1). | Recheck validation rules and user-visible error messages. |
| `mongoose` | Critical | 9.0.2 | 9.13.1 | Direct | Semver-compatible | Used by expense and settlement transactions in [`expense.service.js`](../backend/src/modules/expenses/expense.service.js#L7) and [`settlement.service.js`](../backend/src/modules/settlements/settlement.service.js#L8). | Highest behavioral risk: query sanitization/casting changes can affect balances, settlements, and transactions. Validate ledger invariants with integration tests. |
| `multer` | High | 2.2.0 | 2.5.0 | Direct | Semver-compatible | Avatar upload parsing and limits in [`upload.middleware.js`](../backend/src/middleware/upload.middleware.js#L1), used by [`user.routes.js`](../backend/src/modules/users/user.routes.js#L11). | Retest multipart parsing, file-size limits, and error handling. |
| `nodemailer` | High | 8.0.4 | 10.6.1 | Direct | **Major upgrade required**; do not apply in this task. | Auth email transport and sends in [`email.utils.js`](../backend/src/utils/email.utils.js#L18). | Major-version migration risk to SMTP transport and message behavior; test verification and password-reset email flows before upgrading. |
| `path-to-regexp` | High | 8.3.0 | 8.4.2 | Transitive | Semver-compatible | Express route matching and mounted routes in [`app.js`](../backend/src/app.js#L69). | Retest route matching, parameters, and error/404 behavior. |
| `proxy-addr` | Critical | 2.0.7 | 2.0.8 | Transitive | Semver-compatible | IP resolution is exercised by Express and the rate limiters in [`app.js`](../backend/src/app.js#L45). | Verify client-IP and forwarded-header behavior, especially behind a proxy. |
| `qs` | Moderate | 6.14.0 | 6.17.1 | Transitive | Semver-compatible | Express query parsing feeds controllers, e.g. [`friend.controller.js`](../backend/src/modules/friends/friend.controller.js#L55). | Recheck query parsing for filters and pagination. |
| `socket.io-parser` (backend) | High | 4.2.6 | 4.2.7 | Transitive | Semver-compatible | Used by the Socket.IO server initialized in [`socket/index.js`](../backend/src/socket/index.js#L1). | Verify client/server event compatibility and reconnect behavior. |
| `axios` | High | 1.13.2 | 1.21.1 | Direct | Semver-compatible | Shared API client in [`axios.js`](../frontend/splitlog-frontend/src/shared/services/axios.js#L1). | Retest interceptors, API errors, redirects, and uploads. |
| `follow-redirects` | Moderate | 1.15.11 | 1.16.3 | Transitive | Semver-compatible | Installed through Axios; the app uses the shared Axios client in [`axios.js`](../frontend/splitlog-frontend/src/shared/services/axios.js#L1). This is primarily Axios's Node adapter path and is not expected in the browser runtime. | Low application risk; verify any Node-side scripts that use Axios. |
| `form-data` | High | 4.0.5 | 4.0.6 | Transitive | Semver-compatible | Installed through Axios. Browser avatar upload uses native `FormData` in [`SettingsPage.jsx`](../frontend/splitlog-frontend/src/pages/Settings/SettingsPage.jsx#L53). | Low browser-runtime risk; verify upload requests after the Axios update. |
| `react-router` | High | 7.11.0 | 7.18.7 | Transitive | Semver-compatible | Route rendering and navigation are used in [`App.jsx`](../frontend/splitlog-frontend/src/App.jsx#L1). | Retest protected routes, redirects, URL parameters, and navigation. |
| `react-router-dom` | High | 7.11.0 | 7.18.7 | Direct | Semver-compatible | App route tree in [`App.jsx`](../frontend/splitlog-frontend/src/App.jsx#L1). | Same route and navigation risk as `react-router`; update the pair together. |
| `socket.io-parser` (frontend) | High | 4.2.6 | 4.2.7 | Transitive | Semver-compatible | Socket.IO client connection in [`socket.js`](../frontend/splitlog-frontend/src/services/socket/socket.js#L1). | Verify event payload compatibility and reconnection behavior with the server. |
| `zod` | High | 4.4.3 | 4.6.7 | Direct | Semver-compatible | Auth and group form validation in [`auth.validation.js`](../frontend/splitlog-frontend/src/modules/auth/utils/auth.validation.js#L1) and [`CreateGroupExpenseModal.jsx`](../frontend/splitlog-frontend/src/features/groups/components/CreateGroupExpenseModal.jsx#L3). | Recheck schemas, coercion, and validation messages. |

## Auth, money, uploads, email, and sockets

- **Money flows:** Mongoose backs expense creation and settlement transactions; see the linked expense and settlement services above. The available Mongoose fix stays within major version 9, but needs ledger-specific verification.
- **Uploads:** Multer handles avatar uploads, with a 5 MB limit and MIME filtering in [`upload.middleware.js`](../backend/src/middleware/upload.middleware.js#L5).
- **Email:** Nodemailer sends verification and password-reset messages through [`email.utils.js`](../backend/src/utils/email.utils.js#L18).
- **Authentication:** No production audit finding was reported for `jsonwebtoken` or `bcrypt`. They are used for JWT verification/signing in [`auth.middleware.js`](../backend/src/modules/auth/auth.middleware.js#L1) and [`auth.utils.js`](../backend/src/modules/auth/auth.utils.js#L2), and password hashing in [`auth.service.js`](../backend/src/modules/auth/auth.service.js#L1).
- **Sockets:** No direct finding was reported for `socket.io`; its transitive `engine.io` and `socket.io-parser` dependencies are affected. The backend and frontend connection points are linked above.

## Major-upgrade recommendation

The only major target in the production findings is Nodemailer 10.6.1. The application's current use is `createTransport` and email sending in [`email.utils.js`](../backend/src/utils/email.utils.js#L18). The upgrade crosses Nodemailer 9 and 10: v9 now validates TLS certificates by default for remote content fetches (including attachment URLs, OAuth2 token endpoints, and HTTPS proxy CONNECT), so previously accepted self-signed, expired, or hostname-mismatched certificates will fail; v10 requires Node.js 20 or newer and ships TypeScript-based ESM/CommonJS builds. Confirm the deployment runtime is Node.js 20+ before upgrading. The compatible update to 8.0.11 still leaves the finding open. Recommend scheduling Nodemailer as a separate near-term change with focused SMTP/auth-email tests, not waiting on Ledger v2 tests. A future Mongoose major upgrade should wait until Ledger v2 integration tests cover expense and settlement invariants; no Mongoose major is required by this audit.

## Remediation and verification

Ran `npm audit fix --omit=dev` separately in the backend and frontend package roots, without `--force`. This updates production dependencies only. No application source or dependency manifest ranges were changed; the validated lockfiles were committed separately.

| Package | Before | After | Remaining |
|---|---:|---:|---|
| Backend | 12: 2 moderate, 8 high, 2 critical | 1 high | Nodemailer 8.0.11; its audited fix requires 10.6.1. |
| Frontend | 7: 1 moderate, 6 high | 0 | None. |

Validation ran in isolated clean copies so running local servers could not lock native modules:

- Backend `npm test`: 3 test files and 26 tests passed after each package update.
- Frontend `npm run lint`: passed with two existing React hook dependency warnings.
- Frontend `npm run build`: passed; emitted the existing stale Browserslist data and large-chunk warnings.
- Final `npm audit --omit=dev`: backend retains only Nodemailer; frontend reports zero vulnerabilities.

Commits: backend `06d32f5`; frontend `b5b8ebf`.
