/**
 * Dependency injection container (#1061).
 *
 * A small, framework-free DI container with:
 *  - token-based registration of values, factories and classes
 *  - autowiring: class constructors declare their dependencies via
 *    `static inject = [...]` (or `@Inject` metadata) and are resolved recursively
 *  - scope management: `singleton` (one instance per container), `scoped`
 *    (one instance per scope, e.g. per request) and `transient` (new instance
 *    on every resolve)
 *
 * Scopes are created with `container.createScope()` and inherit registrations
 * from their parent container while keeping their own scoped instances.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a constructor accepting any argument shape is the only sound way to type "any class".
export type Constructor<T = unknown> = new (...args: any[]) => T;

export type Token<T = unknown> = string | symbol | Constructor<T> | InjectionToken<T>;

export interface InjectionToken<T> {
  readonly id: symbol;
  readonly description: string;
  /** Phantom type carrier; never set at runtime. */
  readonly __type?: T;
}

export function createToken<T>(description: string): InjectionToken<T> {
  return { id: Symbol(description), description };
}

export type Scope = 'singleton' | 'scoped' | 'transient';

export type Factory<T> = (container: Container) => T;

export interface Registration<T = unknown> {
  token: Token<T>;
  scope: Scope;
  factory: Factory<T>;
  /** Class registrations can be autowired from their `inject` metadata. */
  autowire: boolean;
}

export class DIError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DIError';
  }
}

function tokenName(token: Token): string {
  if (typeof token === 'string') return token;
  if (typeof token === 'symbol') return token.toString();
  if (typeof token === 'function') return token.name || 'anonymous class';
  return token.description;
}

/** Reads constructor dependency tokens declared on a class. */
function getInjectedTokens(target: Constructor): Token[] {
  const inject = (target as { inject?: Token[] }).inject;
  return Array.isArray(inject) ? inject : [];
}

export class Container {
  private readonly registrations = new Map<Token, Registration>();
  private readonly singletons = new Map<Token, unknown>();
  private readonly scopedInstances = new Map<Token, unknown>();
  private readonly resolving = new Set<Token>();
  private readonly parent?: Container;

  constructor(parent?: Container) {
    this.parent = parent;
  }

  /** Registers a concrete value. Always treated as a singleton. */
  registerValue<T>(token: Token<T>, value: T): this {
    this.registrations.set(token, {
      token,
      scope: 'singleton',
      factory: () => value,
      autowire: false,
    });
    this.singletons.set(token, value);
    return this;
  }

  /** Registers a factory function. */
  registerFactory<T>(token: Token<T>, factory: Factory<T>, scope: Scope = 'transient'): this {
    this.registrations.set(token, { token, scope, factory, autowire: false });
    return this;
  }

  /**
   * Registers a class. Dependencies are autowired from `static inject` unless
   * an explicit factory is supplied.
   */
  registerClass<T>(
    token: Token<T>,
    target: Constructor<T>,
    scope: Scope = 'transient',
  ): this {
    this.registrations.set(token, {
      token,
      scope,
      factory: (container) => {
        const deps = getInjectedTokens(target).map((dep) => container.resolve(dep));
        return new target(...deps);
      },
      autowire: true,
    });
    return this;
  }

  /** Registers an already-constructed class token for autowiring. */
  register<T>(target: Constructor<T>, scope: Scope = 'transient'): this {
    return this.registerClass(target, target, scope);
  }

  has(token: Token): boolean {
    return this.registrations.has(token) || (this.parent?.has(token) ?? false);
  }

  private findRegistration<T>(token: Token<T>): Registration<T> | undefined {
    return (this.registrations.get(token) as Registration<T> | undefined) ?? this.parent?.findRegistration(token);
  }

  resolve<T>(token: Token<T>): T {
    const registration = this.findRegistration(token);
    if (!registration) {
      throw new DIError(`No registration found for ${tokenName(token)}`);
    }

    if (registration.scope === 'singleton') {
      const owner = this.ownerForSingleton(token);
      if (owner.singletons.has(token)) {
        return owner.singletons.get(token) as T;
      }
      const instance = this.instantiate(registration);
      owner.singletons.set(token, instance);
      return instance;
    }

    if (registration.scope === 'scoped') {
      if (this.scopedInstances.has(token)) {
        return this.scopedInstances.get(token) as T;
      }
      const instance = this.instantiate(registration);
      this.scopedInstances.set(token, instance);
      return instance;
    }

    return this.instantiate(registration);
  }

  /** Singletons live on the root container so scopes share them. */
  private ownerForSingleton(token: Token): Container {
    let current: Container = this;
    while (current.parent && current.parent.findRegistration(token)) {
      current = current.parent;
    }
    return current;
  }

  private instantiate<T>(registration: Registration<T>): T {
    if (this.resolving.has(registration.token)) {
      throw new DIError(`Circular dependency detected for ${tokenName(registration.token)}`);
    }
    this.resolving.add(registration.token);
    try {
      return registration.factory(this) as T;
    } finally {
      this.resolving.delete(registration.token);
    }
  }

  /** Creates a child scope. Scoped instances are isolated per scope. */
  createScope(): Container {
    return new Container(this);
  }

  /** Disposes scoped instances held by this container. */
  dispose(): void {
    this.scopedInstances.clear();
  }
}

/** Creates a root container, optionally pre-populated by a registrar callback. */
export function createContainer(register?: (container: Container) => void): Container {
  const container = new Container();
  register?.(container);
  return container;
}

/** Default application-wide container. */
export const rootContainer = createContainer();
