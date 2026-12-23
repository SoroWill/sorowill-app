/**
 * Per-app operation throttling (#1039).
 *
 * Complements `src/lib/rate-limit.ts` (which bounds a single client's request
 * rate) by bounding how much work each *app* may have in flight at once and
 * sharing a global concurrency budget fairly between apps.
 *
 * Three pieces:
 *   - Throttle rules: per-app limits (max in-flight operations, max queued
 *     operations, max operations per window) resolved from env overrides.
 *   - Backpressure: when an app is at its in-flight limit its operations queue
 *     (bounded); when the queue is full, or the global budget is exhausted, the
 *     caller is rejected with a retry hint instead of piling up work.
 *   - Fairness: queued operations are admitted round-robin across apps, so one
 *     busy app cannot starve the others.
 *
 * Environment variables:
 *   APP_THROTTLE_DEFAULT_MAX_IN_FLIGHT   (default: 4)
 *   APP_THROTTLE_DEFAULT_MAX_QUEUED      (default: 32)
 *   APP_THROTTLE_DEFAULT_MAX_PER_WINDOW  (default: 600)
 *   APP_THROTTLE_DEFAULT_WINDOW_MS       (default: 60000)
 *   APP_THROTTLE_GLOBAL_MAX_IN_FLIGHT    (default: 32)
 *   APP_THROTTLE_<APP>_MAX_IN_FLIGHT / _MAX_QUEUED / _MAX_PER_WINDOW / _WINDOW_MS
 * where <APP> is the app id uppercased with non-alphanumerics turned into
 * underscores.
 */

export interface AppThrottleRule {
  /** Maximum operations for this app running at the same time. */
  maxInFlight: number;
  /** Maximum operations waiting for a slot before backpressure rejects. */
  maxQueued: number;
  /** Maximum operations admitted per window. */
  maxPerWindow: number;
  /** Window length in milliseconds. */
  windowMs: number;
}

export const DEFAULT_APP_THROTTLE_RULE: AppThrottleRule = {
  maxInFlight: 4,
  maxQueued: 32,
  maxPerWindow: 600,
  windowMs: 60_000,
};

export const DEFAULT_GLOBAL_MAX_IN_FLIGHT = 32;

function parsePositiveInt(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return Math.floor(parsed);
}

function envKeyForApp(appId: string): string {
  return appId
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Resolve the throttle rule for an app: per-app override, then global default. */
export function getAppThrottleRule(appId: string): AppThrottleRule {
  const key = envKeyForApp(appId);
  const pick = (suffix: string, fallback: number): number =>
    parsePositiveInt(process.env[`APP_THROTTLE_${key}_${suffix}`]) ??
    parsePositiveInt(process.env[`APP_THROTTLE_DEFAULT_${suffix}`]) ??
    fallback;

  return {
    maxInFlight: pick('MAX_IN_FLIGHT', DEFAULT_APP_THROTTLE_RULE.maxInFlight),
    maxQueued: pick('MAX_QUEUED', DEFAULT_APP_THROTTLE_RULE.maxQueued),
    maxPerWindow: pick('MAX_PER_WINDOW', DEFAULT_APP_THROTTLE_RULE.maxPerWindow),
    windowMs: pick('WINDOW_MS', DEFAULT_APP_THROTTLE_RULE.windowMs),
  };
}

/** The shared in-flight budget across all apps. */
export function getGlobalMaxInFlight(): number {
  return parsePositiveInt(process.env.APP_THROTTLE_GLOBAL_MAX_IN_FLIGHT) ?? DEFAULT_GLOBAL_MAX_IN_FLIGHT;
}

export type ThrottleOutcome = 'admitted' | 'queued' | 'rejected';

export interface ThrottleDecision {
  outcome: ThrottleOutcome;
  /** Milliseconds until a slot is likely to free up, for a Retry-After hint. */
  retryAfterMs: number;
  /** Why the operation was rejected, when `outcome === 'rejected'`. */
  reason?: 'queue_full' | 'window_exceeded' | 'global_budget';
}

interface AppState {
  inFlight: number;
  queue: Array<() => void>;
  windowCount: number;
  windowResetAt: number;
}

const apps = new Map<string, AppState>();
let globalInFlight = 0;
/** Round-robin cursor over app ids that currently have queued work. */
let rrCursor = 0;

function stateFor(appId: string): AppState {
  let state = apps.get(appId);
  if (!state) {
    state = { inFlight: 0, queue: [], windowCount: 0, windowResetAt: 0 };
    apps.set(appId, state);
  }
  return state;
}

function pruneExpiredWindows(now: number): void {
  for (const [appId, state] of apps) {
    if (state.inFlight === 0 && state.queue.length === 0 && state.windowResetAt <= now) {
      apps.delete(appId);
    }
  }
}

/**
 * Admit queued work for apps that have capacity, round-robin so no single app
 * monopolises the global budget.
 */
function drainQueue(): void {
  const globalMax = getGlobalMaxInFlight();
  let progressed = true;
  while (progressed && globalInFlight < globalMax) {
    progressed = false;
    const candidates = [...apps.keys()].filter((appId) => {
      const state = apps.get(appId)!;
      return state.queue.length > 0 && state.inFlight < getAppThrottleRule(appId).maxInFlight;
    });
    if (candidates.length === 0) break;

    // Start from the round-robin cursor so the next app in line gets the slot.
    const start = rrCursor % candidates.length;
    const ordered = [...candidates.slice(start), ...candidates.slice(0, start)];
    for (const appId of ordered) {
      if (globalInFlight >= globalMax) break;
      const state = apps.get(appId)!;
      const rule = getAppThrottleRule(appId);
      if (state.inFlight >= rule.maxInFlight) continue;
      const resume = state.queue.shift();
      if (!resume) continue;
      state.inFlight += 1;
      globalInFlight += 1;
      rrCursor = (candidates.indexOf(appId) + 1) % Math.max(1, candidates.length);
      progressed = true;
      resume();
      break;
    }
  }
}

/**
 * Try to start an operation for `appId`.
 *
 * Returns `admitted` when the operation may run immediately (the caller must
 * call the returned `release` when done), `queued` when it is waiting for a
 * slot (the returned promise resolves with a `release` once admitted), or
 * `rejected` when backpressure applies.
 */
export function acquireAppSlot(
  appId: string,
  now: number = Date.now(),
): {
  outcome: 'admitted';
  release: () => void;
} | {
  outcome: 'queued';
  admitted: Promise<() => void>;
} | {
  outcome: 'rejected';
  decision: ThrottleDecision;
} {
  const rule = getAppThrottleRule(appId);
  const state = stateFor(appId);

  if (state.windowResetAt <= now) {
    state.windowCount = 0;
    state.windowResetAt = now + rule.windowMs;
  }
  if (state.windowCount >= rule.maxPerWindow) {
    return {
      outcome: 'rejected',
      decision: {
        outcome: 'rejected',
        reason: 'window_exceeded',
        retryAfterMs: Math.max(0, state.windowResetAt - now),
      },
    };
  }

  const globalMax = getGlobalMaxInFlight();
  if (state.inFlight < rule.maxInFlight && globalInFlight < globalMax) {
    state.windowCount += 1;
    state.inFlight += 1;
    globalInFlight += 1;
    return { outcome: 'admitted', release: makeRelease(appId) };
  }

  if (state.queue.length >= rule.maxQueued) {
    return {
      outcome: 'rejected',
      decision: {
        outcome: 'rejected',
        reason: globalInFlight >= globalMax ? 'global_budget' : 'queue_full',
        retryAfterMs: Math.max(1, Math.ceil(rule.windowMs / Math.max(1, rule.maxPerWindow))),
      },
    };
  }

  state.windowCount += 1;
  const admitted = new Promise<() => void>((resolve) => {
    state.queue.push(() => resolve(makeRelease(appId)));
  });
  return { outcome: 'queued', admitted };
}

function makeRelease(appId: string): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const state = apps.get(appId);
    if (!state) return;
    state.inFlight = Math.max(0, state.inFlight - 1);
    globalInFlight = Math.max(0, globalInFlight - 1);
    drainQueue();
    pruneExpiredWindows(Date.now());
  };
}

/**
 * Run `task` under the app's throttle rule, waiting for a slot when the app is
 * at its in-flight limit. Throws a `ThrottleRejectedError` when backpressure
 * rejects the operation.
 */
export async function withAppThrottle<T>(appId: string, task: () => Promise<T> | T): Promise<T> {
  const result = acquireAppSlot(appId);
  if (result.outcome === 'rejected') {
    throw new ThrottleRejectedError(appId, result.decision);
  }
  const release = result.outcome === 'admitted' ? result.release : await result.admitted;
  try {
    return await task();
  } finally {
    release();
  }
}

export class ThrottleRejectedError extends Error {
  readonly appId: string;
  readonly decision: ThrottleDecision;

  constructor(appId: string, decision: ThrottleDecision) {
    super(`App "${appId}" is throttled (${decision.reason ?? 'backpressure'})`);
    this.name = 'ThrottleRejectedError';
    this.appId = appId;
    this.decision = decision;
  }
}

/** Snapshot of current throttle state, for status endpoints and tests. */
export function getAppThrottleSnapshot(): {
  globalInFlight: number;
  globalMaxInFlight: number;
  apps: Record<string, { inFlight: number; queued: number }>;
} {
  const snapshot: Record<string, { inFlight: number; queued: number }> = {};
  for (const [appId, state] of apps) {
    snapshot[appId] = { inFlight: state.inFlight, queued: state.queue.length };
  }
  return { globalInFlight, globalMaxInFlight: getGlobalMaxInFlight(), apps: snapshot };
}

/** Builds a 429 response carrying a `Retry-After` header for a rejected operation. */
export function buildThrottleResponse(decision: ThrottleDecision): Response {
  const retryAfter = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
  return new Response(
    JSON.stringify({
      error: 'App is throttled. Please try again later.',
      reason: decision.reason ?? 'backpressure',
      retryAfterSeconds: retryAfter,
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(retryAfter),
      },
    },
  );
}

/** Clears all throttle state. Used by tests. */
export function resetAppThrottle(): void {
  apps.clear();
  globalInFlight = 0;
  rrCursor = 0;
}
