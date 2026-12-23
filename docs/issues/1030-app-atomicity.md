# #1030 Implement app atomicity

## Built
- `src/lib/atomicTransaction.ts`: transaction core over any `StorageLike` backend.
  - `runAtomic` / `runAtomicSync` snapshot every key touched via `txGet` / `txSet` /
    `txRemove` and restore them on throw (rollback), re-throwing the original error.
  - Nested transactions join the outer transaction so the whole unit rolls back together.
  - `isTransactionActive()` exposes transaction state.

## Remaining
1. Wire multi-step localStorage writers to the transaction helpers, in this order:
   - `src/lib/willVersions.ts` (append version + update will record)
   - `src/lib/addressBook.ts` (add/remove entry + activity log)
   - `src/lib/willPassword.ts` (`createWillLock` writes lock + session unlock marker)
   - `src/lib/beneficiaryWhitelist.ts` (normalize + persist)
2. Add unit tests in `tests/unit/atomicTransaction.test.ts`:
   - commit path persists all writes
   - throw mid-way restores every touched key (including keys that did not exist)
   - nested transaction rolls back as one unit
   - `runAtomicSync` behaves identically for sync work
3. Done when: each wired operation either completes fully or leaves storage byte-identical
   to its pre-call state, and the tests above pass.
