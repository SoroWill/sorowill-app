/**
 * App configuration management (#1071).
 *
 * Loads a typed configuration object from layered sources, supports
 * environment-specific overrides, and can hot-reload when the underlying
 * source changes.
 *
 * Resolution order (later wins):
 *   1. built-in defaults
 *   2. `config/default.json` (optional, read from disk when available)
 *   3. `config/<NODE_ENV>.json` (optional)
 *   4. `APP_CONFIG_<KEY>` environment variables (e.g. APP_CONFIG_FEATURE_FLAGS)
 *
 * Hot reload: `subscribe` registers a listener invoked whenever the config is
 * reloaded (via `reloadConfig()` or when the watched file's mtime changes).
 * `startWatching()` polls the config directory and reloads on change; it is a
 * no-op outside Node (e.g. in the browser) and returns a stop function.
 */

import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface AppConfig {
  appName: string;
  environment: string;
  network: 'testnet' | 'mainnet';
  featureFlags: Record<string, boolean>;
  rateLimit: { max: number; windowMs: number };
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}

export const DEFAULT_APP_CONFIG: AppConfig = {
  appName: 'SoroWill',
  environment: 'development',
  network: 'testnet',
  featureFlags: {},
  rateLimit: { max: 60, windowMs: 60_000 },
  logLevel: 'info',
};

type Listener = (config: AppConfig) => void;

const listeners = new Set<Listener>();
let currentConfig: AppConfig | null = null;
let lastSignature = '';

function configDir(): string {
  return process.env.APP_CONFIG_DIR || join(process.cwd(), 'config');
}

function readJsonFile(path: string): Partial<AppConfig> | null {
  try {
    const raw = readFileSync(path, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Partial<AppConfig>) : null;
  } catch {
    return null;
  }
}

function parseEnvOverrides(): Partial<AppConfig> {
  const overrides: Partial<AppConfig> = {};
  const env = process.env;

  if (env.APP_CONFIG_APP_NAME) overrides.appName = env.APP_CONFIG_APP_NAME;
  if (env.APP_CONFIG_NETWORK === 'testnet' || env.APP_CONFIG_NETWORK === 'mainnet') {
    overrides.network = env.APP_CONFIG_NETWORK;
  }
  if (env.APP_CONFIG_LOG_LEVEL) {
    const level = env.APP_CONFIG_LOG_LEVEL;
    if (level === 'debug' || level === 'info' || level === 'warn' || level === 'error') {
      overrides.logLevel = level;
    }
  }
  if (env.APP_CONFIG_FEATURE_FLAGS) {
    try {
      const parsed = JSON.parse(env.APP_CONFIG_FEATURE_FLAGS) as Record<string, unknown>;
      const flags: Record<string, boolean> = {};
      for (const [key, value] of Object.entries(parsed)) flags[key] = Boolean(value);
      overrides.featureFlags = flags;
    } catch {
      // Ignore malformed JSON; keep lower-precedence flags.
    }
  }
  const max = Number(env.APP_CONFIG_RATE_LIMIT_MAX);
  const windowMs = Number(env.APP_CONFIG_RATE_LIMIT_WINDOW_MS);
  if (Number.isFinite(max) && max > 0) {
    overrides.rateLimit = { ...(overrides.rateLimit ?? DEFAULT_APP_CONFIG.rateLimit), max: Math.floor(max) };
  }
  if (Number.isFinite(windowMs) && windowMs > 0) {
    overrides.rateLimit = {
      ...(overrides.rateLimit ?? DEFAULT_APP_CONFIG.rateLimit),
      windowMs: Math.floor(windowMs),
    };
  }
  return overrides;
}

function mergeConfig(base: AppConfig, patch: Partial<AppConfig>): AppConfig {
  return {
    ...base,
    ...patch,
    featureFlags: { ...base.featureFlags, ...(patch.featureFlags ?? {}) },
    rateLimit: { ...base.rateLimit, ...(patch.rateLimit ?? {}) },
  };
}

function computeSignature(): string {
  const dir = configDir();
  const env = process.env.NODE_ENV || 'development';
  const parts: string[] = [env];
  for (const file of ['default.json', `${env}.json`]) {
    try {
      const stat = statSync(join(dir, file));
      parts.push(`${file}:${stat.mtimeMs}:${stat.size}`);
    } catch {
      parts.push(`${file}:missing`);
    }
  }
  parts.push(JSON.stringify(parseEnvOverrides()));
  return parts.join('|');
}

/** Load the configuration from all sources without touching the cache. */
export function loadConfig(): AppConfig {
  const env = process.env.NODE_ENV || 'development';
  const dir = configDir();
  let config: AppConfig = { ...DEFAULT_APP_CONFIG, environment: env };

  const defaults = readJsonFile(join(dir, 'default.json'));
  if (defaults) config = mergeConfig(config, defaults);

  const envSpecific = readJsonFile(join(dir, `${env}.json`));
  if (envSpecific) config = mergeConfig(config, envSpecific);

  config = mergeConfig(config, parseEnvOverrides());
  return config;
}

/** Return the cached configuration, loading it on first use. */
export function getConfig(): AppConfig {
  if (!currentConfig) {
    currentConfig = loadConfig();
    lastSignature = computeSignature();
  }
  return currentConfig;
}

/** Force a reload from source and notify subscribers. */
export function reloadConfig(): AppConfig {
  currentConfig = loadConfig();
  lastSignature = computeSignature();
  for (const listener of listeners) listener(currentConfig);
  return currentConfig;
}

/** Register a listener invoked on every reload. Returns an unsubscribe function. */
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Poll the config sources and reload when they change. Returns a stop function.
 * Safe to call in non-Node environments (returns a no-op stop function).
 */
export function startWatching(intervalMs = 5_000): () => void {
  if (typeof setInterval !== 'function') return () => {};
  const timer = setInterval(() => {
    const signature = computeSignature();
    if (signature !== lastSignature) reloadConfig();
  }, intervalMs);
  // Do not keep the process alive solely for config polling.
  if (typeof timer === 'object' && timer !== null && 'unref' in timer) {
    (timer as { unref: () => void }).unref();
  }
  return () => clearInterval(timer);
}

/** Test-only: clear the cached config and all listeners. */
export function resetConfigCache(): void {
  currentConfig = null;
  lastSignature = '';
  listeners.clear();
}
