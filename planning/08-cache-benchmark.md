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
- Unit/integration suites and frontend checks were not run: the decision gate requires stopping without removal when p95 is at or above 300 ms.
