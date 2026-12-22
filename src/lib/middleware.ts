/**
 * Middleware pipeline (#1069).
 *
 * A small, runtime-agnostic chain of middleware functions that wrap a request
 * handler. Each middleware receives the request and a `next` callback; it may
 * short-circuit by returning a response, or call `next()` to continue the
 * chain. Errors thrown anywhere in the chain propagate to the caller unless a
 * middleware catches them, and the pipeline's `onError` hook turns an uncaught
 * error into a response.
 *
 * Only Web-standard APIs are used so the module runs on the Edge Runtime.
 */

export interface MiddlewareContext {
  /** The incoming request. */
  request: Request;
  /** Values shared between middleware in the same chain. */
  state: Record<string, unknown>;
}

export type MiddlewareNext = () => Promise<Response>;

export type Middleware = (context: MiddlewareContext, next: MiddlewareNext) => Response | Promise<Response>;

export type RequestHandler = (context: MiddlewareContext) => Response | Promise<Response>;

export interface MiddlewarePipelineOptions {
  /** Turns an uncaught error from the chain into a response. */
  onError?: (error: unknown, context: MiddlewareContext) => Response | Promise<Response>;
}

export interface MiddlewarePipeline {
  /** Runs the chain for a request and resolves with the final response. */
  handle(request: Request): Promise<Response>;
}

function defaultOnError(error: unknown): Response {
  const message = error instanceof Error ? error.message : 'Internal server error';
  return Response.json({ ok: false, error: message }, { status: 500 });
}

/**
 * Builds a pipeline from an ordered list of middleware and a terminal handler.
 * Middleware run in the order given; the first one to return a response without
 * calling `next()` short-circuits the rest of the chain.
 */
export function createMiddlewarePipeline(
  middleware: readonly Middleware[],
  handler: RequestHandler,
  options: MiddlewarePipelineOptions = {},
): MiddlewarePipeline {
  const onError = options.onError ?? defaultOnError;

  return {
    async handle(request: Request): Promise<Response> {
      const context: MiddlewareContext = { request, state: {} };

      const dispatch = (index: number): Promise<Response> => {
        if (index >= middleware.length) {
          return Promise.resolve(handler(context));
        }
        const current = middleware[index];
        let called = false;
        const next: MiddlewareNext = () => {
          if (called) {
            return Promise.reject(new Error('next() called more than once in middleware'));
          }
          called = true;
          return dispatch(index + 1);
        };
        return Promise.resolve(current(context, next));
      };

      try {
        return await dispatch(0);
      } catch (error) {
        return await onError(error, context);
      }
    },
  };
}

/** Convenience helper: runs a one-off chain for a single request. */
export function runMiddleware(
  request: Request,
  middleware: readonly Middleware[],
  handler: RequestHandler,
  options?: MiddlewarePipelineOptions,
): Promise<Response> {
  return createMiddlewarePipeline(middleware, handler, options).handle(request);
}
