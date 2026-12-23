import { describe, it, expect } from 'vitest';
import { Container, DIError, createContainer, createToken } from './container';

class Logger {
  readonly lines: string[] = [];
  log(line: string) {
    this.lines.push(line);
  }
}

class Repository {
  static inject = [Logger];
  constructor(readonly logger: Logger) {}
}

class Service {
  static inject = [Repository, Logger];
  constructor(readonly repo: Repository, readonly logger: Logger) {}
}

describe('DI container', () => {
  it('resolves registered values and factories', () => {
    const container = createContainer((c) => {
      c.registerValue('answer', 42);
      c.registerFactory('double', (c) => (c.resolve<number>('answer') as number) * 2);
    });
    expect(container.resolve<number>('answer')).toBe(42);
    expect(container.resolve<number>('double')).toBe(84);
  });

  it('autowires class dependencies recursively', () => {
    const container = createContainer((c) => {
      c.register(Logger, 'singleton');
      c.register(Repository, 'singleton');
      c.register(Service, 'singleton');
    });
    const service = container.resolve(Service);
    expect(service).toBeInstanceOf(Service);
    expect(service.repo).toBeInstanceOf(Repository);
    expect(service.repo.logger).toBe(service.logger);
    expect(container.resolve(Service)).toBe(service);
  });

  it('supports injection tokens', () => {
    const TOKEN = createToken<{ name: string }>('config');
    const container = createContainer((c) => c.registerValue(TOKEN, { name: 'sorowill' }));
    expect(container.resolve(TOKEN).name).toBe('sorowill');
  });

  it('creates a new instance for transient registrations', () => {
    const container = createContainer((c) => c.register(Logger, 'transient'));
    expect(container.resolve(Logger)).not.toBe(container.resolve(Logger));
  });

  it('isolates scoped instances per scope and shares singletons', () => {
    const root = createContainer((c) => {
      c.register(Logger, 'singleton');
      c.register(Repository, 'scoped');
    });
    const scopeA = root.createScope();
    const scopeB = root.createScope();

    expect(scopeA.resolve(Repository)).toBe(scopeA.resolve(Repository));
    expect(scopeA.resolve(Repository)).not.toBe(scopeB.resolve(Repository));
    expect(scopeA.resolve(Logger)).toBe(scopeB.resolve(Logger));
    expect(scopeA.resolve(Logger)).toBe(root.resolve(Logger));

    scopeA.dispose();
    expect(scopeA.resolve(Repository)).not.toBe(scopeB.resolve(Repository));
  });

  it('throws on missing registrations and circular dependencies', () => {
    const container = new Container();
    expect(() => container.resolve('missing')).toThrow(DIError);

    class A {
      static inject: unknown[] = [];
    }
    class B {
      static inject = [A];
    }
    A.inject = [B];
    container.register(A);
    container.register(B);
    expect(() => container.resolve(A)).toThrow(/Circular dependency/);
  });
});
