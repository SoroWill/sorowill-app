# #1032 App isolation levels

## Approach
`src/lib/appIsolation.ts` implements three isolation levels scoped to a single
will record: `read-committed` (last write wins), `repeatable-read` (optimistic
concurrency on `version`, stale writes merged with server-wins on overlap) and
`serializable` (stale writes rejected; writes serialized per record id).

## Files
- `src/lib/appIsolation.ts` — levels, conflict resolution, per-id serial queues.
- `src/app/api/mobile-sync/route.ts` — accepts `isolationLevel`, returns `isolation`.

## Order
1. Wire `isolationLevel` into remaining write routes (`/api/wills/[id]/snapshot`,
   reminders, notifications) using `applyIsolatedWrites`.
2. Add unit tests in `tests/unit/app-isolation.test.ts` covering each level,
   conflict resolution and concurrent serializable writes.
3. Add a perf test asserting per-id queues do not block unrelated ids.

## Done when
- Every write route honours an isolation level.
- Tests verify isolation, conflict handling and non-blocking serialization.
