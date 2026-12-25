export type DownloadStatus =
  | "queued"
  | "downloading"
  | "paused"
  | "completed"
  | "cancelled"
  | "interrupted";

export interface DownloadTask {
  id: string;
  url: string;
  totalBytes?: number;
  downloadedBytes: number;
  progress: number;
  status: DownloadStatus;
  resumeFrom?: number;
  createdAt: number;
  updatedAt: number;
}

export interface EnqueueInput {
  id: string;
  url: string;
  totalBytes?: number;
}

export type ProgressListener = (task: DownloadTask) => void;

function computeProgress(downloadedBytes: number, totalBytes?: number): number {
  if (!totalBytes || totalBytes <= 0) return 0;
  return Math.min(1, downloadedBytes / totalBytes);
}

/**
 * Tracks the state of externally-driven downloads (#955).
 *
 * This manager does not perform network I/O itself; callers report progress
 * via `updateProgress`/`start`/`complete`/etc. as chunks arrive from whatever
 * transport they use, and this class is the single source of truth for each
 * task's status, byte counts and resume offset.
 */
export class DownloadManager {
  private tasks = new Map<string, DownloadTask>();
  private queue: string[] = [];
  private listeners = new Set<ProgressListener>();

  enqueue(input: EnqueueInput): DownloadTask {
    const now = Date.now();
    const task: DownloadTask = {
      id: input.id,
      url: input.url,
      totalBytes: input.totalBytes,
      downloadedBytes: 0,
      progress: 0,
      status: "queued",
      createdAt: now,
      updatedAt: now,
    };
    this.tasks.set(task.id, task);
    this.queue.push(task.id);
    this.emit(task);
    return { ...task };
  }

  dequeue(): DownloadTask | undefined {
    const id = this.queue.shift();
    if (id === undefined) return undefined;
    const task = this.tasks.get(id);
    return task ? { ...task } : undefined;
  }

  getTask(id: string): DownloadTask | undefined {
    const task = this.tasks.get(id);
    return task ? { ...task } : undefined;
  }

  getQueue(): DownloadTask[] {
    return this.queue
      .map((id) => this.tasks.get(id))
      .filter((task): task is DownloadTask => task !== undefined)
      .map((task) => ({ ...task }));
  }

  onProgress(listener: ProgressListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(id: string): void {
    const task = this.tasks.get(id);
    if (!task) return;
    task.status = "downloading";
    task.updatedAt = Date.now();
    this.emit(task);
  }

  pause(id: string): void {
    const task = this.tasks.get(id);
    if (!task) return;
    task.status = "paused";
    task.updatedAt = Date.now();
    this.emit(task);
  }

  interrupt(id: string): void {
    const task = this.tasks.get(id);
    if (!task) return;
    task.status = "interrupted";
    task.updatedAt = Date.now();
    this.emit(task);
  }

  complete(id: string): void {
    const task = this.tasks.get(id);
    if (!task) return;
    task.status = "completed";
    task.updatedAt = Date.now();
    this.emit(task);
  }

  cancel(id: string): void {
    const task = this.tasks.get(id);
    if (!task) return;
    task.status = "cancelled";
    task.updatedAt = Date.now();
    this.queue = this.queue.filter((qid) => qid !== id);
    this.emit(task);
  }

  updateProgress(id: string, downloadedBytes: number): void {
    const task = this.tasks.get(id);
    if (!task) return;
    task.downloadedBytes = downloadedBytes;
    task.progress = computeProgress(downloadedBytes, task.totalBytes);
    task.updatedAt = Date.now();
    this.emit(task);
  }

  resume(id: string): DownloadTask | undefined {
    const task = this.tasks.get(id);
    if (!task) return undefined;
    if (task.status !== "paused" && task.status !== "interrupted") return undefined;
    task.status = "downloading";
    task.resumeFrom = task.downloadedBytes;
    task.updatedAt = Date.now();
    this.emit(task);
    return { ...task };
  }

  private emit(task: DownloadTask): void {
    const snapshot = { ...task };
    for (const listener of this.listeners) listener(snapshot);
  }
}
