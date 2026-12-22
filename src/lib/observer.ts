/**
 * App-wide observer/subscriber pattern (#1066).
 *
 * A small, dependency-free event bus used to publish domain events, manage
 * subscriptions (including wildcard and one-shot listeners) and deliver
 * notifications to registered observers. Delivery is isolated per listener so
 * one failing observer never blocks the others.
 */

export type Observer<T = unknown> = (payload: T) => void | Promise<void>;

export interface Subscription {
  /** Removes the listener. Safe to call more than once. */
  unsubscribe(): void;
  /** Whether the listener is still registered. */
  readonly active: boolean;
}

export interface PublishResult {
  /** Number of listeners that were invoked. */
  delivered: number;
  /** Errors thrown by listeners, in invocation order. */
  errors: unknown[];
}

export interface ObserverBusOptions {
  /** Called when a listener throws or rejects. Defaults to console.error. */
  onError?: (error: unknown, event: string) => void;
}

const WILDCARD = '*';

interface ListenerEntry {
  id: number;
  event: string;
  observer: Observer<never>;
  once: boolean;
  active: boolean;
}

export class ObserverBus {
  private readonly listeners = new Map<string, Set<ListenerEntry>>();
  private readonly onError: (error: unknown, event: string) => void;
  private nextId = 1;

  constructor(options: ObserverBusOptions = {}) {
    this.onError =
      options.onError ??
      ((error, event) => {
        console.error(`[observer] listener for "${event}" failed`, error);
      });
  }

  /**
   * Subscribe to an event. Pass `'*'` to observe every event. Returns a
   * subscription handle whose `unsubscribe()` removes the listener.
   */
  subscribe<T = unknown>(event: string, observer: Observer<T>, options: { once?: boolean } = {}): Subscription {
    const entry: ListenerEntry = {
      id: this.nextId++,
      event,
      observer: observer as Observer<never>,
      once: options.once ?? false,
      active: true,
    };
    const set = this.listeners.get(event) ?? new Set<ListenerEntry>();
    set.add(entry);
    this.listeners.set(event, set);

    const bus = this;
    return {
      unsubscribe() {
        bus.remove(entry);
      },
      get active() {
        return entry.active;
      },
    };
  }

  /** Subscribe to a single delivery of an event. */
  once<T = unknown>(event: string, observer: Observer<T>): Subscription {
    return this.subscribe(event, observer, { once: true });
  }

  /** Remove a listener entry and prune empty event buckets. */
  private remove(entry: ListenerEntry): void {
    if (!entry.active) return;
    entry.active = false;
    const set = this.listeners.get(entry.event);
    if (!set) return;
    set.delete(entry);
    if (set.size === 0) this.listeners.delete(entry.event);
  }

  /** Number of listeners registered for an event (or all events for `'*'`). */
  listenerCount(event?: string): number {
    if (event !== undefined) return this.listeners.get(event)?.size ?? 0;
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }

  /** Remove every listener, optionally only for one event. */
  clear(event?: string): void {
    if (event !== undefined) {
      const set = this.listeners.get(event);
      if (set) for (const entry of set) entry.active = false;
      this.listeners.delete(event);
      return;
    }
    for (const set of this.listeners.values()) {
      for (const entry of set) entry.active = false;
    }
    this.listeners.clear();
  }

  /**
   * Publish an event to all matching listeners (exact match plus wildcard).
   * Listeners are snapshotted before invocation so subscribing/unsubscribing
   * during delivery does not affect the current dispatch. Errors are captured
   * and reported rather than thrown, so every observer is notified.
   */
  async publish<T = unknown>(event: string, payload?: T): Promise<PublishResult> {
    const targets: ListenerEntry[] = [];
    const exact = this.listeners.get(event);
    if (exact) targets.push(...exact);
    if (event !== WILDCARD) {
      const wildcard = this.listeners.get(WILDCARD);
      if (wildcard) targets.push(...wildcard);
    }

    const errors: unknown[] = [];
    let delivered = 0;

    for (const entry of targets) {
      if (!entry.active) continue;
      if (entry.once) this.remove(entry);
      delivered += 1;
      try {
        await entry.observer(payload as never);
      } catch (error) {
        errors.push(error);
        this.onError(error, event);
      }
    }

    return { delivered, errors };
  }
}

/** Shared application-wide observer bus. */
export const appObserver = new ObserverBus();
