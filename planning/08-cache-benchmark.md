# Redis Cache Decision Benchmark

Date: 2026-12-04
Branch: `c1-cache-decision`

## Decision gate

The decision rule was set before measurement: remove the Redis cache only when the uncached `fetchDashboardSummary` p95 at 10k active expenses is below 300 ms. Otherwise, keep the cache and stop.

**Result: keep the Redis cache.** The measured p95 was 1,270.96 ms, well above the threshold. No cache, dashboard-version, dependency, or application changes were made.

## Method

The standalone script is [benchmark-cache-decision.js](../backend/src/scripts/benchmark-cache-decision.js). It uses the existing in-memory MongoDB replica-set helper, one WiredTiger node on MongoDB 7.0.14, and never reads the application database URI. Redis is explicitly disconnected. Each read operation had five warm-ups followed by 30 timed calls.

The full benchmark took approximately 5 minutes 17 seconds. The MongoDB binary was downloaded once for the benchmark environment. A separate cold download into an isolated directory took 111.4 seconds for download and extraction; the downloader reported a 591.6 MB archive, and the extracted `mongod` executable was 63,694,848 bytes (about 60.7 MiB). Replica-set startup with the binary cached took 1.44 seconds.

## Seed shape

| Data | Count |
|---|---:|
| Users | 4 |
| Friend relationships | 3 |
| Active personal expenses | 10,000 |
| Tombstoned personal expenses | 100 |
| Active group expenses | 500 |
| Tombstoned group expenses | 10 |
| Accepted friend settlements | 100 |
| Accepted group settlements | 20 |

All seed expense and settlement amounts were integer paise. Every personal expense involved the benchmark user; each active group expense included all three active group members. Expenses were bulk inserted, and accepted settlements included expense allocations.

## Uncached read timings

All values are milliseconds. p50/p95 are across 30 timed calls after five warm-ups.

| Operation | p50 | p95 | Mean |
|---|---:|---:|---:|
| `fetchDashboardSummary` | 1,234.06 | **1,270.96** | 1,224.42 |
| `fetchFriendBalances` | 1,680.78 | 1,845.06 | 1,680.11 |
| `fetchRecentTransactions` | 5,244.32 | 5,915.95 | 5,290.37 |
| `calculateGroupBalances` | 48.35 | 58.96 | 49.59 |

## Write timings

Each cell represents 200 sequential real-service calls per mode. “Without version writes” stubbed `User.updateMany` and `Group.updateOne` at the Mongoose model boundary; the service and transaction paths still ran, and the group-version read remained. This is a directional comparison, not a fully isolated estimate of version-helper overhead.

| Service | Version writes | p50 | p95 | Mean |
|---|---|---:|---:|---:|
| `createExpense` | With | 38.93 | 48.56 | 40.22 |
| `createExpense` | Stubbed | 40.63 | 45.78 | 40.92 |
| `createGroupExpense` | With | 48.07 | 56.50 | 47.97 |
| `createGroupExpense` | Stubbed | 44.33 | 48.74 | 44.48 |

The personal-expense difference was within run-to-run noise. The group write path was about 3.5 ms slower on average with version writes in this run; `Group.balanceVersion` must remain regardless, since it is also a transaction conflict token.

## Concurrent creates

Twenty pairs of concurrent `createExpense` calls from the same user produced 40 successful calls and no failures. Instrumentation observed 40 transactions and 60 transaction callback attempts: 20 transaction retries and zero terminal transient-transaction failures.

## Alternative to evaluate

The dashboard summary currently fetches and hydrates all matching active expenses (including a `paidBy` populate) and accepted settlements, then `calculateDashboardSummary` repeatedly filters the full expense and settlement arrays once per peer. A candidate is one MongoDB aggregation pipeline:

1. Match the user's active expenses once (`deletedAt: null`).
2. Use `$facet` branches for peer balances and monthly totals. In the balances branch, unwind splits and group accepted expense amounts by peer and direction.
3. Use a correlated `$lookup` for accepted settlements, preserving explicit allocation amounts and the legacy linked-expense fallback while excluding settlements orphaned by tombstones.
4. Merge peer totals, sum the net amounts, and return the existing summary fields in integer paise before the existing rupee serialization.

This would avoid hydrating thousands of Mongoose documents and the JavaScript per-peer rescans. Before replacing the cache, compare the aggregation output against `calculateDashboardSummary` for allocations, pending/rejected splits, self-expenses, month boundaries, legacy settlements, and tombstones; then remeasure the same 10k fixture.

## Notes

- The first benchmark invocation exposed a script import mistake (`redisClient` is a default export); that script-only issue was corrected, and the completed run produced the timings above.
- Mongoose emitted its existing deprecation warning about the `new` option in `findOneAndUpdate`; no benchmark assertion or service operation failed.
- No unit/integration suites or frontend checks were run for the C1 decision; C2 validation is recorded below.

## C2 dashboard performance re-evaluation

Branch: `c2-dashboard-performance`

### Read-only profile before edits

The diagnostic profile used 10,000 active personal expenses, 500 active group expenses, 100 personal tombstones, three friends, and accepted settlements. These few-sample measurements are separate from the 30-call benchmark below. Query time includes the top-level Mongoose query, population, and hydration; non-query time is elapsed time minus that duration.

| Read path | Median total ms | Median query ms | Median non-query ms | Pure algorithm timing |
|---|---:|---:|---:|---:|
| `fetchDashboardSummary` | 3,100 | 1,955 | 1,145 | `calculateDashboardSummary`: 446.85 ms average |
| `fetchFriendBalances` | 4,054 | 3,159 | 745 | `calculateNetBalances`: 370.55 ms average |
| `fetchRecentTransactions` | 4,745 | 1,124 | 3,664 | Mapping/filtering/sorting dominated the remainder |
| `getLedger` | 1,513 | 1,061 | 452 | Uses `calculateNetBalances` |
| `getLedgerWithFriend` | 474 | 253 | 221 | Single-pair calculation |

The friend-balance profile was noisy: early samples exceeded four seconds, with later samples around 1.5–1.6 seconds.

Before optimization, summary and net-balance calculations re-filtered all expense and settlement arrays once per peer, approximately O(F(E+S)) plus per-pair balance work. Recent transactions also filtered those arrays per encountered peer, mapped and calculated every expense, then sorted the full result; FIFO allocation was already memoized once per peer, not once per expense. `getLedgerWithFriend` already works on one queried pair and was O(Epair+Spair), not friends-by-expenses.

### Method and seed shapes

The standalone script remains [benchmark-cache-decision.js](../backend/src/scripts/benchmark-cache-decision.js). It uses the guarded one-node in-memory replica set (MongoDB 7.0.14), explicitly disconnects Redis, and does not read `MONGO_URI`. Each operation had five warm-ups and 30 timed calls. The before run took about 6 minutes 20 seconds; the final optimized run took about 1 minute 40 seconds. Cached-binary replica-set startup was 1.46 seconds.

| Dataset | Friends | Active personal expenses | Tombstoned personal | Active group expenses | Tombstoned group | Accepted settlements |
|---|---:|---:|---:|---:|---:|---:|
| Large | 3 | 10,000 | 100 | 500 | 10 | 100 personal + 20 group |
| Typical | 8 | 300 | 5 | 0 | 0 | 100 personal |

All seed amounts were integer paise. Personal expenses involved the benchmark user, group expenses included all active group members, and writes were bulk inserts. The typical fixture omits group expenses.

### Before/after timings

All values are milliseconds, p50/p95 from 30 timed calls after five warm-ups.

**Large dataset**

| Operation | Before p50 | Before p95 | After p50 | After p95 |
|---|---:|---:|---:|---:|
| `fetchDashboardSummary` | 1,248.25 | 1,346.48 | 271.05 | **294.73** |
| `fetchFriendBalances` | 1,652.94 | 1,723.59 | 683.87 | **896.60** |
| `fetchRecentTransactions` | 5,150.15 | 5,505.65 | 394.88 | **455.20** |
| `getLedger` | 1,674.61 | 1,860.86 | 236.99 | 278.56 |
| `getLedgerWithFriend` | 508.35 | 565.98 | 564.26 | 2,007.93 |
| `calculateGroupBalances` | 49.05 | 60.53 | 56.08 | 111.33 |

**Typical-user dataset**

| Operation | Before p50 | Before p95 | After p50 | After p95 |
|---|---:|---:|---:|---:|
| `fetchDashboardSummary` | 57.56 | 69.49 | 19.33 | 24.02 |
| `fetchFriendBalances` | 72.28 | 80.37 | 19.57 | 25.78 |
| `fetchRecentTransactions` | 154.92 | 190.97 | 21.60 | 32.82 |
| `getLedger` | 74.04 | 85.86 | 25.13 | 33.17 |
| `getLedgerWithFriend` | 22.22 | 27.73 | 25.49 | 27.48 |

### Query plans and index decision

`explain("executionStats")` on the real replica-set fixture showed the existing indexes used (`IXSCAN` under the OR branches); no index was added:

| Query shape | Winning stages | Returned | Docs examined | Keys examined |
|---|---|---:|---:|---:|
| Active user expenses | `OR`, `IXSCAN`, `FETCH` | 10,500 | 21,000 | 14,001 |
| Accepted user settlements | `OR`, `IXSCAN`, `FETCH` | 120 | 120 | 121 |
| User friendships | `SUBPLAN`, `OR`, `IXSCAN`, `FETCH` | 3 | 3 | 3 |
| Active pair expenses | `OR`, `IXSCAN`, `FETCH` | 3,668 | 9,891 | 6,223 |

The active user query returns 10,000 personal plus 500 group expenses; its two OR branches overlap, accounting for the higher examined-document count. Remaining read cost includes fetching/materializing all active expense documents and per-pair balance/FIFO work. A follow-up single-pass aggregation could group accepted split amounts and settlement allocations by counterparty in MongoDB, but must preserve legacy allocation behavior, tombstone exclusion, pending/rejected splits, and exact paise arithmetic before replacing these reads.

### Cache decision

The C2 gate requires large-dataset uncached p95 below 300 ms for both `fetchDashboardSummary` and `fetchFriendBalances`, and below 500 ms for `fetchRecentTransactions`. Summary (294.73 ms) and recent transactions (455.20 ms) meet their thresholds; friend balances (896.60 ms) does not.

**Decision: retain Redis and all dashboard-version plumbing.** The gate is not met. The p95 friend-balance result had a large outlier, but its p50 was also 683.87 ms, so the failure is not solely that outlier. No Redis dependency, `REDIS_URL`, `User.dashboardSummaryVersion`, or increment helper was removed. Group balance-version behavior remains untouched.

### Correctness and validation

Test-only reference implementations were retained for the prior calculations. Hand-built odd-paise fixtures compared dashboard summaries, friend balances, recent transactions, and the `getLedger` result against those references. Deterministic fast-check fixtures compared summary/net-balance calculations and recent transactions; an additional fixture verifies lean unpopulated ObjectIds. The existing odd-paise `getLedgerWithFriend` characterization also passed. All comparisons passed; no API response keys or money values changed.

- Backend unit tests: 33 files, 193 tests passed.
- Real-database integration tests: 2 files, 22 tests passed in 27.23 seconds.
- Frontend lint: passed with one existing `MobileSidebar.jsx` hook-dependency warning.
- Frontend build: passed; existing stale Browserslist data and large-chunk warnings remain.

The first oracle run exposed an incorrect `signedRupeesToPaise` import in the test-only reference helper; that was corrected and the oracle passed against unchanged application code before optimization. The first full unit-suite run then exposed two old query mocks that did not implement the newly used `.select()`/`.lean()` chain; the mocks were updated and the full suite passed. No application bug was found. Benchmark timings were noisy in some p95 tails, particularly friend balances and the single-pair ledger, and MongoDB emitted existing Mongoose deprecation warnings.
