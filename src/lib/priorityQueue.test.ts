import { describe, expect, it } from 'vitest';
import { PriorityQueue } from './priorityQueue';

describe('PriorityQueue', () => {
  it('serves higher priority operations first', () => {
    const queue = new PriorityQueue<string>();
    queue.enqueue('low', 1);
    queue.enqueue('high', 10);
    queue.enqueue('medium', 5);

    expect(queue.dequeue()).toBe('high');
    expect(queue.dequeue()).toBe('medium');
    expect(queue.dequeue()).toBe('low');
  });

  it('breaks ties FIFO within a priority tier', () => {
    const queue = new PriorityQueue<string>();
    queue.enqueue('first', 5);
    queue.enqueue('second', 5);
    queue.enqueue('third', 5);

    expect(queue.dequeue()).toBe('first');
    expect(queue.dequeue()).toBe('second');
    expect(queue.dequeue()).toBe('third');
  });

  it('supports peek, size and empty checks', () => {
    const queue = new PriorityQueue<string>();
    expect(queue.size).toBe(0);
    expect(queue.isEmpty).toBe(true);
    expect(queue.peek()).toBeUndefined();
    expect(queue.dequeue()).toBeUndefined();

    queue.enqueue('a', 1);
    queue.enqueue('b', 2);
    expect(queue.size).toBe(2);
    expect(queue.isEmpty).toBe(false);
    expect(queue.peek()).toBe('b');
    expect(queue.size).toBe(2);
  });

  it('ages waiting operations so low priority work cannot starve', () => {
    let now = 0;
    const queue = new PriorityQueue<string>({
      agingIntervalMs: 100,
      maxAgingBoost: 10,
      now: () => now,
    });

    queue.enqueue('low', 0);
    now = 1_000;
    queue.enqueue('high', 5);

    // The low-priority operation has aged past the high-priority one.
    expect(queue.dequeue()).toBe('low');
    expect(queue.dequeue()).toBe('high');
  });

  it('caps the aging boost at maxAgingBoost', () => {
    let now = 0;
    const queue = new PriorityQueue<string>({
      agingIntervalMs: 100,
      maxAgingBoost: 2,
      now: () => now,
    });

    queue.enqueue('low', 0);
    now = 10_000;
    queue.enqueue('high', 5);

    expect(queue.dequeue()).toBe('high');
    expect(queue.dequeue()).toBe('low');
  });

  it('clears all queued operations', () => {
    const queue = new PriorityQueue<string>();
    queue.enqueue('a', 1);
    queue.enqueue('b', 2);
    queue.clear();
    expect(queue.size).toBe(0);
    expect(queue.isEmpty).toBe(true);
  });
});
