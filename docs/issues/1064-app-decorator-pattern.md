# #1064 App decorator pattern

## Built in this change
- `src/lib/appDecorator.ts`: `AppHandler` / `AppDecorator` types, `composeDecorators`,
  `DecoratedApp` + `createApp` fluent builder, and reusable decorators
  `mapInput`, `mapOutput`, `tap`, `catchError`.
- Chain is compiled once and cached (`DecoratedApp.build()`), so per-call cost is
  one loop over pre-bound functions — no per-invocation array allocation.

## Remaining work
1. **Tests** — add `tests/unit/appDecorator.test.ts` covering:
   - ordering: `composeDecorators(base, [a, b])` runs `a` outermost (input a→b→base, output base→b→a);
   - short-circuit: a decorator that does not call `next` skips the base handler;
   - `mapInput` / `mapOutput` / `tap` / `catchError` behaviour, including async transforms;
   - `DecoratedApp.use()` invalidates the cached compiled handler;
   - performance: 10k `run()` calls with 5 decorators stays within a small ms budget.
2. **Wiring** — adopt `createApp` in one existing app entry point (e.g. a route
   handler in `src/app/api/**/route.ts`) to demonstrate behaviour composition in
   production code, keeping the diff scoped to that route.
3. **Docs** — add a short section to `docs/API.md` describing the decorator chain
   and the built-in decorators.

## Done when
- Unit tests above pass under `npm test`.
- At least one route uses `createApp(...).use(...)` and behaves identically to before.
- `npm run typecheck` and `npm run lint` are clean.
