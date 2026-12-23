/**
 * Runtime strategy selection (#1067).
 *
 * A strategy encapsulates one interchangeable algorithm behind a single
 * interface. Callers depend only on the interface and on the registry below,
 * so the active algorithm can be swapped at runtime (by name or by env) without
 * touching any calling code.
 */

export interface Strategy<TInput, TOutput> {
  /** Stable identifier used to select this strategy at runtime. */
  readonly name: string;
  /** Runs the algorithm. */
  execute(input: TInput): TOutput;
}

export type StrategyMap<TInput, TOutput> = Record<string, Strategy<TInput, TOutput>>;

export class StrategyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StrategyError';
  }
}

/**
 * Holds a set of interchangeable strategies and the currently selected one.
 * Selection and switching are validated so an unknown name fails loudly.
 */
export class StrategyRegistry<TInput, TOutput> {
  private readonly strategies: Map<string, Strategy<TInput, TOutput>>;
  private activeName: string;

  constructor(
    strategies: StrategyMap<TInput, TOutput>,
    defaultName: string,
  ) {
    this.strategies = new Map(Object.entries(strategies));
    if (this.strategies.size === 0) {
      throw new StrategyError('At least one strategy is required.');
    }
    this.activeName = this.resolveName(defaultName);
  }

  /** Names of every registered strategy, in registration order. */
  names(): string[] {
    return [...this.strategies.keys()];
  }

  /** Name of the currently selected strategy. */
  get active(): string {
    return this.activeName;
  }

  /** The currently selected strategy instance. */
  get current(): Strategy<TInput, TOutput> {
    return this.strategies.get(this.activeName)!;
  }

  /** Selects a strategy by name. Throws when the name is unknown. */
  select(name: string): Strategy<TInput, TOutput> {
    this.activeName = this.resolveName(name);
    return this.current;
  }

  /** Runs the currently selected strategy. */
  execute(input: TInput): TOutput {
    return this.current.execute(input);
  }

  private resolveName(name: string): string {
    if (!this.strategies.has(name)) {
      throw new StrategyError(
        `Unknown strategy "${name}". Available: ${this.names().join(', ')}.`,
      );
    }
    return name;
  }
}

/**
 * Builds a registry, letting an environment variable override the default
 * strategy so the algorithm can be switched per deployment without code changes.
 */
export function createStrategyRegistry<TInput, TOutput>(
  strategies: StrategyMap<TInput, TOutput>,
  options: { defaultName: string; envVar?: string; env?: NodeJS.ProcessEnv },
): StrategyRegistry<TInput, TOutput> {
  const env = options.env ?? process.env;
  const override = options.envVar ? env[options.envVar]?.trim() : undefined;
  const selected = override && override.length > 0 ? override : options.defaultName;
  if (override && override.length > 0 && !(override in strategies)) {
    throw new StrategyError(
      `Unknown strategy "${override}" from ${options.envVar}. Available: ${Object.keys(strategies).join(', ')}.`,
    );
  }
  return new StrategyRegistry(strategies, selected);
}
