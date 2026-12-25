/**
 * App service locator (#1062).
 *
 * A small, typed registry of application services with lazy instantiation.
 * Services are registered as factories and are only constructed the first time
 * they are looked up; the instance is then cached for the lifetime of the
 * locator (or until `reset`/`unregister` is called).
 *
 * Usage:
 *   const locator = createServiceLocator();
 *   locator.register('clock', () => createClockService());
 *   const clock = locator.get('clock'); // factory runs once
 */

export type ServiceFactory<T> = () => T;

export interface ServiceLocator<Services extends Record<string, unknown>> {
  /** Register a lazy factory for `name`. Throws if already registered. */
  register<K extends keyof Services & string>(
    name: K,
    factory: ServiceFactory<Services[K]>,
  ): void;
  /** Register or replace the factory for `name`. */
  override<K extends keyof Services & string>(
    name: K,
    factory: ServiceFactory<Services[K]>,
  ): void;
  /** Look up a service, instantiating it on first access. */
  get<K extends keyof Services & string>(name: K): Services[K];
  /** Look up a service if registered, otherwise `undefined`. */
  tryGet<K extends keyof Services & string>(name: K): Services[K] | undefined;
  /** Whether a factory is registered for `name`. */
  has(name: keyof Services & string): boolean;
  /** Whether the service has already been instantiated. */
  isResolved(name: keyof Services & string): boolean;
  /** Drop the cached instance so the next `get` re-runs the factory. */
  reset(name: keyof Services & string): void;
  /** Remove a registration and any cached instance. */
  unregister(name: keyof Services & string): void;
  /** Drop every cached instance (registrations are kept). */
  resetAll(): void;
  /** Registered service names. */
  names(): string[];
}

export class ServiceNotFoundError extends Error {
  constructor(name: string) {
    super(`Service "${name}" is not registered in the service locator.`);
    this.name = 'ServiceNotFoundError';
  }
}

interface Registration<T> {
  factory: ServiceFactory<T>;
  instance?: T;
  resolved: boolean;
}

export function createServiceLocator<
  Services extends Record<string, unknown> = Record<string, unknown>,
>(): ServiceLocator<Services> {
  const registry = new Map<string, Registration<unknown>>();

  function resolve<T>(entry: Registration<T>): T {
    if (!entry.resolved) {
      entry.instance = entry.factory();
      entry.resolved = true;
    }
    return entry.instance as T;
  }

  return {
    register(name, factory) {
      if (registry.has(name)) {
        throw new Error(`Service "${name}" is already registered.`);
      }
      registry.set(name, { factory, resolved: false });
    },

    override(name, factory) {
      registry.set(name, { factory, resolved: false });
    },

    get<K extends keyof Services & string>(name: K) {
      const entry = registry.get(name);
      if (!entry) throw new ServiceNotFoundError(name);
      return resolve(entry) as Services[K];
    },

    tryGet<K extends keyof Services & string>(name: K) {
      const entry = registry.get(name);
      if (!entry) return undefined;
      return resolve(entry) as Services[K];
    },

    has(name) {
      return registry.has(name);
    },

    isResolved(name) {
      return registry.get(name)?.resolved ?? false;
    },

    reset(name) {
      const entry = registry.get(name);
      if (!entry) return;
      entry.instance = undefined;
      entry.resolved = false;
    },

    unregister(name) {
      registry.delete(name);
    },

    resetAll() {
      for (const entry of registry.values()) {
        entry.instance = undefined;
        entry.resolved = false;
      }
    },

    names() {
      return [...registry.keys()];
    },
  };
}

/** Shared application-wide locator. */
export const serviceLocator = createServiceLocator();
