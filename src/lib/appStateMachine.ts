/**
 * App state machine framework (#1068).
 *
 * A small, dependency-free finite state machine used to model app-level flows
 * (wallet connection, will creation, claim/inheritance). It covers the three
 * acceptance criteria: state definitions, transition logic and event handling.
 */

export type StateValue = string;

export interface TransitionDefinition<S extends StateValue, E extends StateValue> {
  /** Event that triggers the transition. */
  event: E;
  /** State the machine moves to. */
  to: S;
  /** Optional guard; the transition only fires when it returns true. */
  guard?: (context: unknown, payload?: unknown) => boolean;
  /** Optional side effect run after the state changes. */
  action?: (context: unknown, payload?: unknown) => void;
}

export interface StateDefinition<S extends StateValue, E extends StateValue> {
  /** Transitions allowed out of this state, keyed by event. */
  on?: Partial<Record<E, TransitionDefinition<S, E> | TransitionDefinition<S, E>[]>>;
  /** True when no further transitions are allowed from this state. */
  terminal?: boolean;
}

export type StateMachineDefinition<S extends StateValue, E extends StateValue> = {
  /** The state the machine starts in. */
  initial: S;
  /** Every state the machine knows about. */
  states: Record<S, StateDefinition<S, E>>;
};

export interface TransitionResult<S extends StateValue> {
  /** True when a transition fired. */
  changed: boolean;
  /** State before the event was handled. */
  from: S;
  /** State after the event was handled. */
  to: S;
  /** The event that was handled. */
  event: StateValue;
}

export type StateListener<S extends StateValue> = (
  state: S,
  previous: S,
  event: StateValue,
) => void;

export class InvalidTransitionError<S extends StateValue, E extends StateValue> extends Error {
  constructor(
    public readonly from: S,
    public readonly event: E,
  ) {
    super(`No transition from "${from}" on event "${event}".`);
    this.name = 'InvalidTransitionError';
  }
}

/**
 * A finite state machine with guarded transitions and event listeners.
 */
export class StateMachine<S extends StateValue, E extends StateValue> {
  private current: S;
  private readonly listeners = new Set<StateListener<S>>();

  constructor(
    private readonly definition: StateMachineDefinition<S, E>,
    private context: unknown = undefined,
  ) {
    if (!definition.states[definition.initial]) {
      throw new Error(`Initial state "${definition.initial}" is not defined.`);
    }
    this.current = definition.initial;
  }

  /** The current state. */
  get state(): S {
    return this.current;
  }

  /** The shared context passed to guards and actions. */
  getContext(): unknown {
    return this.context;
  }

  /** Replace the context passed to guards and actions. */
  setContext(context: unknown): void {
    this.context = context;
  }

  /** True when the current state is marked terminal. */
  isTerminal(): boolean {
    return Boolean(this.definition.states[this.current]?.terminal);
  }

  /** True when `event` has at least one transition defined out of the current state. */
  can(event: E): boolean {
    return this.candidates(event).length > 0;
  }

  /**
   * Handle an event. Returns the transition result; when no transition is
   * allowed the state is unchanged and `changed` is false.
   */
  send(event: E, payload?: unknown): TransitionResult<S> {
    const from = this.current;
    const transition = this.resolve(event, payload);
    if (!transition) {
      return { changed: false, from, to: from, event };
    }

    this.current = transition.to;
    transition.action?.(this.context, payload);
    for (const listener of this.listeners) {
      listener(this.current, from, event);
    }
    return { changed: true, from, to: this.current, event };
  }

  /**
   * Handle an event, throwing `InvalidTransitionError` when it is not allowed.
   */
  transition(event: E, payload?: unknown): TransitionResult<S> {
    const result = this.send(event, payload);
    if (!result.changed) {
      throw new InvalidTransitionError(result.from, event);
    }
    return result;
  }

  /** Subscribe to state changes; returns an unsubscribe function. */
  subscribe(listener: StateListener<S>): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Reset the machine back to its initial state without firing listeners. */
  reset(): void {
    this.current = this.definition.initial;
  }

  private candidates(event: E): TransitionDefinition<S, E>[] {
    const stateDef = this.definition.states[this.current];
    if (!stateDef || stateDef.terminal) return [];
    const entry = stateDef.on?.[event];
    if (!entry) return [];
    return Array.isArray(entry) ? entry : [entry];
  }

  private resolve(event: E, payload?: unknown): TransitionDefinition<S, E> | undefined {
    for (const transition of this.candidates(event)) {
      if (!this.definition.states[transition.to]) continue;
      if (transition.guard && !transition.guard(this.context, payload)) continue;
      return transition;
    }
    return undefined;
  }
}

/** Convenience factory for creating a state machine. */
export function createStateMachine<S extends StateValue, E extends StateValue>(
  definition: StateMachineDefinition<S, E>,
  context?: unknown,
): StateMachine<S, E> {
  return new StateMachine(definition, context);
}
