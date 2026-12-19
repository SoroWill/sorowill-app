export type DownloadStatus =
  | "queued"
  | "downloading"
  | "paused"
  | "completed"
  | "failed";

export interface DownloadTask {
  id: string;
  url: string;
  destination: string;
  totalBytes: number;
  downloadedBytes: number;
  status: DownloadStatus;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface DownloadProgress {
  id: string;
  downloadedBytes: number;
  totalBytes: number;
  percentage: number;
  status: DownloadStatus;
}

export type ProgressListener = (progress: DownloadProgress) => void;

export interface DownloadManagerOptions {
  maxConcurrent?: number;
  fetcher?: typeof fetch;
}

interface InternalTask extends DownloadTask {
  controller?: AbortController;
  chunks: Uint8Array[];
}

const DEFAULT_MAX_CONCURRENT = 2;

export class DownloadManager {
  private tasks = new Map<string, InternalTask>();
  private queue: string[] = [];
  private active = 0;
  private listeners = new Set<ProgressListener>();
  private maxConcurrent: number;
  private fetcher: typeof fetch;

  constructor(options: DownloadManagerOptions = {}) {
    this.maxConcurrent = Math.max(1, options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT);
    this.fetcher = options.fetcher ?? fetch;
  }

  enqueue(url: string, destination: string, totalBytes = 0): DownloadTask {
    const id = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const now = Date.now();
    const task: InternalTask = {
      id,
      url,
      destination,
      totalBytes,
      downloadedBytes: 0,
      status: "queued",
      createdAt: now,
      updatedAt: now,
      chunks: [],
    };
    this.tasks.set(id, task);
    this.queue.push(id);
    this.emit(task);
    this.pump();
    return this.snapshot(task);
  }

  dequeue(id: string): boolean {
    const task = this.tasks.get(id);
    if (!task || task.status !== "queued") return false;
    this.queue = this.queue.filter((qid) => qid !== id);
    this.tasks.delete(id);
    return true;
  }

  getTask(id: string): DownloadTask | undefined {
    const task = this.tasks.get(id);
    return task ? this.snapshot(task) : undefined;
  }

  getTasks(): DownloadTask[] {
    return Array.from(this.tasks.values()).map((t) => this.snapshot(t));
  }

  getQueue(): string[] {
    return [...this.queue];
  }

  onProgress(listener: ProgressListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  pause(id: string): boolean {
    const task = this.tasks.get(id);
    if (!task || task.status !== "downloading") return false;
    task.controller?.abort();
    task.status = "paused";
    task.updatedAt = Date.now();
    this.emit(task);
    return true;
  }

  resume(id: string): boolean {
    const task = this.tasks.get(id);
    if (!task || (task.status !== "paused" && task.status !== "failed")) return false;
    task.status = "queued";
    task.error = undefined;
    task.updatedAt = Date.now();
    if (!this.queue.includes(id)) this.queue.push(id);
    this.emit(task);
    this.pump();
    return true;
  }

  private pump(): void {
    while (this.active < this.maxConcurrent && this.queue.length > 0) {
      const id = this.queue.shift()!;
      const task = this.tasks.get(id);
      if (!task || task.status !== "queued") continue;
      void this.run(task);
    }
  }

  private async run(task: InternalTask): Promise<void> {
    this.active += 1;
    task.status = "downloading";
    task.updatedAt = Date.now();
    this.emit(task);

    const controller = new AbortController();
    task.controller = controller;

    try {
      const headers: Record<string, string> = {};
      if (task.downloadedBytes > 0) {
        headers.Range = `bytes=${task.downloadedBytes}-`;
      }

      const response = await this.fetcher(task.url, {
        headers,
        signal: controller.signal,
      });

      if (!response.ok && response.status !== 206) {
        throw new Error(`Download failed with status ${response.status}`);
      }

      if (response.status === 200 && task.downloadedBytes > 0) {
        // Server ignored Range header; restart from scratch.
        task.downloadedBytes = 0;
        task.chunks = [];
      }

      const contentLength = Number(response.headers.get("content-length") ?? 0);
      if (contentLength > 0) {
        task.totalBytes = task.downloadedBytes + contentLength;
      }

      const reader = response.body?.getReader();
      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            task.chunks.push(value);
            task.downloadedBytes += value.byteLength;
            task.updatedAt = Date.now();
            this.emit(task);
          }
        }
      }

      task.status = "completed";
      task.updatedAt = Date.now();
      this.emit(task);
    } catch (err) {
      if (controller.signal.aborted) {
        // Paused: keep partial progress for resume.
        task.status = "paused";
      } else {
        task.status = "failed";
        task.error = err instanceof Error ? err.message : String(err);
      }
      task.updatedAt = Date.now();
      this.emit(task);
    } finally {
      task.controller = undefined;
      this.active -= 1;
      this.pump();
    }
  }

  private emit(task: InternalTask): void {
    const progress: DownloadProgress = {
      id: task.id,
      downloadedBytes: task.downloadedBytes,
      totalBytes: task.totalBytes,
      percentage:
        task.totalBytes > 0
          ? Math.min(100, (task.downloadedBytes / task.totalBytes) * 100)
          : 0,
      status: task.status,
    };
    for (const listener of this.listeners) {
      listener(progress);
    }
  }

  private snapshot(task: InternalTask): DownloadTask {
    const { controller: _controller, chunks: _chunks, ...rest } = task;
    return { ...rest };
  }
}
