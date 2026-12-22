# #1070 App plugin system — remaining work

## Built
- `src/lib/plugins.ts`: `PluginManager` with registration/loading (`register`, `load`, `loadById`),
  lifecycle (`enable`, `disable`, `unload`, `unloadAll`, `status`, `list`) and a communication API
  (`emit`, `on`, shared `get`/`set` store, per-plugin `PluginContext`).

## Remaining
1. **Tests** — add `src/lib/plugins.test.ts` (vitest) covering:
   - loading a plugin runs `onLoad` and sets status `loaded`
   - duplicate id throws `PluginError`
   - enable/disable/unload transitions and invalid transitions throw
   - `emit`/`on` delivers payloads with the sender id; unsubscribe stops delivery
   - `unload` removes the plugin's subscriptions
   - shared store `get`/`set`
2. **App wiring** — create a singleton manager (e.g. `src/lib/pluginRegistry.ts` exporting
   `pluginManager = createPluginManager()`) and register built-in plugins at app start
   (`src/app/layout-client.tsx`), calling `unloadAll()` on unmount.
3. **UI (optional)** — a settings page listing plugins with enable/disable toggles using
   `pluginManager.list()` / `enable()` / `disable()`.

## Done when
- `npm run typecheck`, `npm run lint` and `npm test` pass with the new tests.
- A plugin can be registered, loaded, enabled, disabled and unloaded, and can exchange messages
  with the app through `PluginContext`.
