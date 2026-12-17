import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  DownloadManager,
  type DownloadTask,
  type DownloadStatus,
} from './download-manager';

describe('DownloadManager', () => {
  let manager: DownloadManager;

  beforeEach(() => {
    manager = new DownloadManager();
  });

  describe('queue management', () => {
    it('enqueues downloads and preserves insertion order', () => {
      const a = manager.enqueue({ id: 'a', url: 'https://example.com/a.mp4', totalBytes: 100 });
      const b = manager.enqueue({ id: 'b', url: 'https://example.com/b.mp4', totalBytes: 200 });

      expect(a.status).toBe('queued');
      expect(b.status).toBe('queued');
      expect(manager.getQueue().map((t) => t.id)).toEqual(['a', 'b']);
    });

    it('dequeues the next task in FIFO order', () => {
      manager.enqueue({ id: 'a', url: 'https://example.com/a.mp4', totalBytes: 100 });
      manager.enqueue({ id: 'b', url: 'https://example.com/b.mp4', totalBytes: 200 });

      const next = manager.dequeue();
      expect(next?.id).toBe('a');
      expect(manager.getQueue().map((t) => t.id)).toEqual(['b']);
    });

    it('returns undefined when dequeuing an empty queue', () => {
      expect(manager.dequeue()).toBeUndefined();
    });

    it('tracks status transitions for a task', () => {
      manager.enqueue({ id: 'a', url: 'https://example.com/a.mp4', totalBytes: 100 });
      manager.start('a');
      expect(manager.getTask('a')?.status).toBe('downloading');

      manager.pause('a');
      expect(manager.getTask('a')?.status).toBe('paused');

      manager.complete('a');
      expect(manager.getTask('a')?.status).toBe('completed');
    });

    it('cancels a task and removes it from the queue', () => {
      manager.enqueue({ id: 'a', url: 'https://example.com/a.mp4', totalBytes: 100 });
      manager.cancel('a');

      expect(manager.getTask('a')?.status).toBe('cancelled');
      expect(manager.getQueue()).toHaveLength(0);
    });
  });

  describe('progress tracking', () => {
    it('updates downloaded bytes and computes percentage', () => {
      manager.enqueue({ id: 'a', url: 'https://example.com/a.mp4', totalBytes: 1000 });
      manager.start('a');
      manager.updateProgress('a', 250);

      const task = manager.getTask('a') as DownloadTask;
      expect(task.downloadedBytes).toBe(250);
      expect(task.progress).toBeCloseTo(0.25);
    });

    it('clamps progress to 1 when bytes exceed total', () => {
      manager.enqueue({ id: 'a', url: 'https://example.com/a.mp4', totalBytes: 100 });
      manager.start('a');
      manager.updateProgress('a', 150);

      expect(manager.getTask('a')?.progress).toBe(1);
    });

    it('reports 0 progress when totalBytes is unknown', () => {
      manager.enqueue({ id: 'a', url: 'https://example.com/a.mp4' });
      manager.start('a');
      manager.updateProgress('a', 50);

      const task = manager.getTask('a') as DownloadTask;
      expect(task.downloadedBytes).toBe(50);
      expect(task.progress).toBe(0);
    });

    it('notifies listeners on progress updates', () => {
      const listener = vi.fn();
      manager.onProgress(listener);

      manager.enqueue({ id: 'a', url: 'https://example.com/a.mp4', totalBytes: 100 });
      manager.start('a');
      manager.updateProgress('a', 50);

      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'a', downloadedBytes: 50, progress: 0.5 })
      );
    });
  });

  describe('resume support', () => {
    it('resumes a paused download from the last known byte offset', () => {
      manager.enqueue({ id: 'a', url: 'https://example.com/a.mp4', totalBytes: 1000 });
      manager.start('a');
      manager.updateProgress('a', 400);
      manager.pause('a');

      const resumed = manager.resume('a');
      expect(resumed?.status).toBe('downloading');
      expect(resumed?.resumeFrom).toBe(400);
    });

    it('resumes an interrupted download and continues progress', () => {
      manager.enqueue({ id: 'a', url: 'https://example.com/a.mp4', totalBytes: 1000 });
      manager.start('a');
      manager.updateProgress('a', 300);
      manager.interrupt('a');

      expect(manager.getTask('a')?.status).toBe('interrupted');

      const resumed = manager.resume('a');
      expect(resumed?.status).toBe('downloading');
      expect(resumed?.resumeFrom).toBe(300);

      manager.updateProgress('a', 600);
      expect(manager.getTask('a')?.progress).toBeCloseTo(0.6);
    });

    it('does not resume a completed download', () => {
      manager.enqueue({ id: 'a', url: 'https://example.com/a.mp4', totalBytes: 100 });
      manager.start('a');
      manager.complete('a');

      expect(manager.resume('a')).toBeUndefined();
    });

    it('returns undefined when resuming an unknown task', () => {
      expect(manager.resume('missing')).toBeUndefined();
    });
  });
});
