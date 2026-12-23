/**
 * Priority-based operation queue (#1040).
 *
 * Operations are enqueued with a numeric priority (higher runs first) and are
 * served FIFO within the same priority tier. Aging prevents starvation: every
 * operation's effective priority grows the longer it waits, so a low-priority
 * operation eventually overtakes newer high-priority work.
 */

export interface PriorityQueueOptions {
  /** Milliseconds of waiting that add one point of effective priority. */
  agingIntervalMs?: number;
  /** Maximum effective-priority boost an operation can accumulate. */
  maxAgingBoost?: number;
  /** Clock used for aging; defaults to Date.now. */
  now?: () => number;
}

export interface PriorityQueueEntry<T> {
  value: T;
  priority: number;
  enqueuedAt: number;
  sequence: number;
}

const DEFAULT_AGING_INTERVAL_MS = 1_000;
const DEFAULT_MAX_AGING_BOOST = 10;

export class PriorityQueue<T> {
  private items: PriorityQueueEntry<T>[] = [];
  private sequence = 0;
  private agingIntervalMs: number;
  private maxAgingBoost: number;
  private now: () => number;

  constructor(options: PriorityQueueOptions = {}) {
    this.agingIntervalMs = Math.max(1, options.agingIntervalMs ?? DEFAULT_AGING_INTERVAL_MS);
    this.maxAgingBoost = Math.max(0, options.maxAgingBoost ?? DEFAULT_MAX_AGING_BOOST);
    this.now = options.now ?? Date.now;
  }

  /** Number of queued operations. */
  get size(): number {
    return this.items.length;
  }

  /** True when no operations are queued. */
  get isEmpty(): boolean {
    return this.items.length === 0;
  }

  /** Adds an operation to the queue. Higher priority is served first. */
  enqueue(value: T, priority = 0): PriorityQueueEntry<T> {
    const entry: PriorityQueueEntry<T> = {
      value,
      priority,
      enqueuedAt: this.now(),
      sequence: this.sequence++,
    };
    this.items.push(entry);
    return entry;
  }

  /** Removes and returns the next operation, or undefined when empty. */
  dequeue(): T | undefined {
    const index = this.bestIndex();
    if (index === -1) return undefined;
    return this.items.splice(index, 1)[0].value;
  }

  /** Returns the next operation without removing it. */
  peek(): T | undefined {
    const index = this.bestIndex();
    return index === -1 ? undefined : this.items[index].value;
  }

  /** Removes all queued operations. */
  clear(): void {
    this.items = [];
  }

  /** Effective priority of an entry at the given time, including aging. */
  effectivePriority(entry: PriorityQueueEntry<T>, now: number = this.now()): number {
    const waited = Math.max(0, now - entry.enqueuedAt);
    const boost = Math.min(this.maxAgingBoost, Math.floor(waited / this.agingIntervalMs));
    return entry.priority + boost;
  }

  private bestIndex(): number {
    if (this.items.length === 0) return -1;
    const now = this.now();
    let best = 0;
    let bestPriority = this.effectivePriority(this.items[0], now);
    for (let i = 1; i < this.items.length; i += 1) {
      const priority = this.effectivePriority(this.items[i], now);
      if (
        priority > bestPriority ||
        (priority === bestPriority && this.items[i].sequence < this.items[best].sequence)
      ) {
        best = i;
        bestPriority = priority;
      }
    }
    return best;
  }
}
