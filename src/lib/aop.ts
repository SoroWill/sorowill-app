/**
 * Aspect-oriented programming (#1063): aspect definition, pointcut matching and advice execution.
 *
 * An aspect declares a pointcut (which calls it applies to) and advice (what it does around them).
 * Pointcuts match on a dotted target name such as `will.create` or `api.search`, with `*` matching
 * a single segment and `**` matching any number of segments. Pure and framework-free so it can be
 * used on the server and in the browser.
 */

export type AdviceKind = 'before' | 'after' | 'afterReturning' | 'afterThrowing' | 'around';

export interface JoinPoint {
  /** Dotted target name, e.g. `will.create`. */
  target: string;
  /** Arguments the advised call was made with. */
  args: unknown[];
  /** Advice kind currently executing. */
  kind: AdviceKind;
}

export interface AdviceContext {
  joinPoint: JoinPoint;
  /** Invokes the next advice in the chain, or the original function at the end of it. */
  proceed: (...args: unknown[]) => unknown;
}

export type AdviceFn = (context: AdviceContext) => unknown;

export interface Advice {
  kind: AdviceKind;
  fn: AdviceFn;
  /** Lower numbers run first. Defaults to 0. */
  order?: number;
}

export interface Aspect {
  name: string;
  /** One or more pointcut patterns; the aspect applies when any of them matches. */
  pointcut: string | string[];
  advice: Advice[];
}

/** Compiles a pointcut pattern into a matcher over dotted target names. */
export function compilePointcut(pattern: string): (target: string) => boolean {
  const segments = pattern
    .trim()
    .split('.')
    .filter(Boolean);
  let source = '^';
  let first = true;
  segments.forEach((segment, index) => {
    if (segment === '**') {
      // `**` matches any number of segments, including none.
      const isLast = index === segments.length - 1;
      if (first) source += isLast ? '(?:[^.]+(?:\\.[^.]+)*)?' : '(?:[^.]+(?:\\.[^.]+)*\\.)?';
      else source += isLast ? '(?:\\.[^.]+)*' : '(?:\\.[^.]+)*\\.';
      first = false;
      return;
    }
    const literal = segment === '*' ? '[^.]+' : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    source += first ? literal : `\\.${literal}`;
    first = false;
  });
  const regex = new RegExp(`${source}$`);
  return (target: string) => regex.test(target.trim());
}

/** True when `pattern` matches the dotted `target` name. */
export function matchesPointcut(pattern: string, target: string): boolean {
  return compilePointcut(pattern)(target);
}

/** True when any of the aspect's pointcuts match `target`. */
export function aspectMatches(aspect: Aspect, target: string): boolean {
  const patterns = Array.isArray(aspect.pointcut) ? aspect.pointcut : [aspect.pointcut];
  return patterns.some((pattern) => matchesPointcut(pattern, target));
}

/** Collects the advice of every matching aspect, ordered by `order` then aspect declaration order. */
export function collectAdvice(aspects: Aspect[], target: string): Advice[] {
  const collected: Array<{ advice: Advice; index: number }> = [];
  aspects.forEach((aspect, aspectIndex) => {
    if (!aspectMatches(aspect, target)) return;
    aspect.advice.forEach((advice, adviceIndex) => {
      collected.push({ advice, index: aspectIndex * 1000 + adviceIndex });
    });
  });
  return collected
    .sort((a, b) => (a.advice.order ?? 0) - (b.advice.order ?? 0) || a.index - b.index)
    .map((entry) => entry.advice);
}

/**
 * Wraps `fn` so that every call runs the advice of the matching aspects around it.
 * `before` advice runs first, `around` advice wraps the call, `afterReturning`/`afterThrowing`
 * observe the outcome, and `after` always runs last.
 */
export function weave<T extends (...args: never[]) => unknown>(
  target: string,
  fn: T,
  aspects: Aspect[],
): T {
  const advice = collectAdvice(aspects, target);
  if (advice.length === 0) return fn;

  const before = advice.filter((a) => a.kind === 'before');
  const around = advice.filter((a) => a.kind === 'around');
  const afterReturning = advice.filter((a) => a.kind === 'afterReturning');
  const afterThrowing = advice.filter((a) => a.kind === 'afterThrowing');
  const after = advice.filter((a) => a.kind === 'after');

  const wrapped = (...args: unknown[]): unknown => {
    const joinPoint: JoinPoint = { target, args, kind: 'before' };
    for (const entry of before) {
      entry.fn({ joinPoint: { ...joinPoint, kind: 'before' }, proceed: () => fn(...(args as never[])) });
    }

    const invoke = (index: number, currentArgs: unknown[]): unknown => {
      if (index >= around.length) return fn(...(currentArgs as never[]));
      const entry = around[index];
      return entry.fn({
        joinPoint: { target, args: currentArgs, kind: 'around' },
        proceed: (...nextArgs: unknown[]) =>
          invoke(index + 1, nextArgs.length > 0 ? nextArgs : currentArgs),
      });
    };

    let result: unknown;
    try {
      result = invoke(0, args);
    } catch (error) {
      for (const entry of afterThrowing) {
        entry.fn({ joinPoint: { ...joinPoint, kind: 'afterThrowing' }, proceed: () => fn(...(args as never[])) });
      }
      for (const entry of after) {
        entry.fn({ joinPoint: { ...joinPoint, kind: 'after' }, proceed: () => fn(...(args as never[])) });
      }
      throw error;
    }

    for (const entry of afterReturning) {
      entry.fn({ joinPoint: { ...joinPoint, kind: 'afterReturning' }, proceed: () => fn(...(args as never[])) });
    }
    for (const entry of after) {
      entry.fn({ joinPoint: { ...joinPoint, kind: 'after' }, proceed: () => fn(...(args as never[])) });
    }
    return result;
  };

  return wrapped as unknown as T;
}

/** Convenience helper: defines an aspect, normalising a single advice into a list. */
export function defineAspect(
  name: string,
  pointcut: string | string[],
  advice: Advice | Advice[],
): Aspect {
  return { name, pointcut, advice: Array.isArray(advice) ? advice : [advice] };
}
