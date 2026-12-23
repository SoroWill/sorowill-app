/**
 * App decorator pattern support.
 *
 * An "app" is any async handler `(input, context) => Promise<output>`.
 * A decorator wraps an app, optionally transforming input before the call
 * and/or output after it, and may short-circuit by not calling `next`.
 *
 * Decorators compose into a chain. The chain is built once (at construction
 * time) so per-invocation overhead is a single loop over pre-bound functions.
 */

export interface AppContext {
  readonly [key: string]: unknown;
}

export type AppHandler<TInput, TOutput, TContext extends AppContext = AppContext> = (
  input: TInput,
  context: TContext,
) => Promise<TOutput> | TOutput;

export type AppDecorator<TInput, TOutput, TContext extends AppContext = AppContext> = (
  next: AppHandler<TInput, TOutput, TContext>,
) => AppHandler<TInput, TOutput, TContext>;

/** A decorator that only observes/transforms the output. */
export function mapOutput<TInput, TOutput, TContext extends AppContext = AppContext>(
  transform: (output: TOutput, input: TInput, context: TContext) => TOutput | Promise<TOutput>,
): AppDecorator<TInput, TOutput, TContext> {
  return (next) => async (input, context) => transform(await next(input, context), input, context);
}

/** A decorator that only transforms the input before delegating. */
export function mapInput<TInput, TOutput, TContext extends AppContext = AppContext>(
  transform: (input: TInput, context: TContext) => TInput | Promise<TInput>,
): AppDecorator<TInput, TOutput, TContext> {
  return (next) => async (input, context) => next(await transform(input, context), context);
}

/** Runs `onError` when the wrapped app throws, then rethrows (or returns a fallback). */
export function catchError<TInput, TOutput, TContext extends AppContext = AppContext>(
  onError: (error: unknown, input: TInput, context: TContext) => TOutput | Promise<TOutput>,
): AppDecorator<TInput, TOutput, TContext> {
  return (next) => async (input, context) => {
    try {
      return await next(input, context);
    } catch (error) {
      return onError(error, input, context);
    }
  };
}

/** Invokes `before` and `after` hooks around the wrapped app. */
export function tap<TInput, TOutput, TContext extends AppContext = AppContext>(hooks: {
  before?: (input: TInput, context: TContext) => void | Promise<void>;
  after?: (output: TOutput, input: TInput, context: TContext) => void | Promise<void>;
}): AppDecorator<TInput, TOutput, TContext> {
  return (next) => async (input, context) => {
    if (hooks.before) await hooks.before(input, context);
    const output = await next(input, context);
    if (hooks.after) await hooks.after(output, input, context);
    return output;
  };
}

/**
 * Composes decorators into a single handler.
 *
 * Decorators are applied left-to-right as written, so the first decorator in
 * the list is the outermost wrapper (it sees the input first and the output
 * last). The chain is assembled once here, not per call.
 */
export function composeDecorators<TInput, TOutput, TContext extends AppContext = AppContext>(
  base: AppHandler<TInput, TOutput, TContext>,
  decorators: readonly AppDecorator<TInput, TOutput, TContext>[],
): AppHandler<TInput, TOutput, TContext> {
  let handler = base;
  for (let i = decorators.length - 1; i >= 0; i -= 1) {
    handler = decorators[i](handler);
  }
  return handler;
}

/** Fluent builder for an app with a decorator chain. */
export class DecoratedApp<TInput, TOutput, TContext extends AppContext = AppContext> {
  private readonly base: AppHandler<TInput, TOutput, TContext>;
  private readonly decorators: AppDecorator<TInput, TOutput, TContext>[] = [];
  private compiled: AppHandler<TInput, TOutput, TContext> | null = null;

  constructor(base: AppHandler<TInput, TOutput, TContext>) {
    this.base = base;
  }

  /** Adds a decorator to the chain. Invalidates the compiled handler. */
  use(decorator: AppDecorator<TInput, TOutput, TContext>): this {
    this.decorators.push(decorator);
    this.compiled = null;
    return this;
  }

  /** Returns the composed handler, compiling the chain on first use. */
  build(): AppHandler<TInput, TOutput, TContext> {
    if (!this.compiled) {
      this.compiled = composeDecorators(this.base, this.decorators);
    }
    return this.compiled;
  }

  /** Runs the composed handler. */
  run(input: TInput, context: TContext): Promise<TOutput> {
    return Promise.resolve(this.build()(input, context));
  }
}

/** Convenience factory: `createApp(handler).use(a).use(b)`. */
export function createApp<TInput, TOutput, TContext extends AppContext = AppContext>(
  base: AppHandler<TInput, TOutput, TContext>,
): DecoratedApp<TInput, TOutput, TContext> {
  return new DecoratedApp(base);
}
