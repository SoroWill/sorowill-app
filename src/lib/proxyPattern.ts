import { hasPermission, type Permission, type Role } from '@/lib/rbac';

/**
 * App proxy pattern (issue #1065).
 *
 * A small, dependency-free proxy factory used to wrap expensive or
 * permission-gated resources (SDK clients, RPC handles, storage adapters) so
 * that:
 *
 *   - the real target is only constructed on first use (lazy initialization),
 *   - concurrent first calls share a single initialization (no duplicate work),
 *   - every access is checked against the caller's roles before the target is
 *     touched (access control).
 *
 * The proxy is a plain object with the same shape as the target, so callers
 * keep using the resource as if it were created eagerly.
 */

export interface ProxyAccessContext {
  /** Roles held by the caller, e.g. from `getRolesForAddress`. */
  roles: readonly Role[];
  /** Optional address, forwarded to the access predicate for auditing. */
  address?: string | null;
}

export interface ProxyOptions<T extends object> {
  /** Builds the real target. Called at most once, on first permitted access. */
  create: () => T | Promise<T>;
  /** Permission required for every access. Omit to allow any caller. */
  permission?: Permission;
  /** Custom access predicate; overrides `permission` when provided. */
  canAccess?: (context: ProxyAccessContext) => boolean;
  /** Context used when a caller does not pass one explicitly. */
  context?: ProxyAccessContext;
}

export class ProxyAccessError extends Error {
  constructor(message = 'Access denied') {
    super(message);
    this.name = 'ProxyAccessError';
  }
}

export interface AppProxy<T extends object> {
  /** The lazily created target. Throws `ProxyAccessError` when not permitted. */
  readonly target: T;
  /** Whether the target has been created yet. */
  isInitialized(): boolean;
  /** Resolves the target, initializing it on first permitted call. */
  resolve(context?: ProxyAccessContext): Promise<T>;
  /** Drops the cached target so the next access re-initializes it. */
  reset(): void;
}

function isAllowed(options: ProxyOptions<object>, context: ProxyAccessContext): boolean {
  if (options.canAccess) return options.canAccess(context);
  if (options.permission) return hasPermission(context.roles, options.permission);
  return true;
}

/**
 * Creates an app proxy around `options.create`.
 *
 * Access is checked before initialization, so an unauthorized caller can never
 * trigger construction of the target.
 */
export function createAppProxy<T extends object>(options: ProxyOptions<T>): AppProxy<T> {
  let instance: T | undefined;
  let pending: Promise<T> | undefined;

  const contextFor = (context?: ProxyAccessContext): ProxyAccessContext =>
    context ?? options.context ?? { roles: [] };

  const assertAllowed = (context?: ProxyAccessContext): void => {
    if (!isAllowed(options as ProxyOptions<object>, contextFor(context))) {
      throw new ProxyAccessError();
    }
  };

  const resolve = async (context?: ProxyAccessContext): Promise<T> => {
    assertAllowed(context);
    if (instance) return Promise.resolve(instance);
    if (!pending) {
      pending = Promise.resolve()
        .then(() => options.create())
        .then((created) => {
          instance = created;
          return created;
        })
        .finally(() => {
          pending = undefined;
        });
    }
    return pending;
  };

  const proxy = new Proxy({} as T, {
    get(_target, property) {
      assertAllowed();
      if (!instance) {
        // Synchronous access before initialization cannot await `create`;
        // callers that need lazy async init should use `resolve()`.
        throw new ProxyAccessError('Proxy is not initialized; call resolve() first');
      }
      const value = Reflect.get(instance, property, instance);
      return typeof value === 'function' ? value.bind(instance) : value;
    },
    has(_target, property) {
      assertAllowed();
      return instance ? Reflect.has(instance, property) : false;
    },
  });

  return {
    get target() {
      assertAllowed();
      if (!instance) {
        throw new ProxyAccessError('Proxy is not initialized; call resolve() first');
      }
      return proxy;
    },
    isInitialized: () => instance !== undefined,
    resolve,
    reset: () => {
      instance = undefined;
      pending = undefined;
    },
  };
}
