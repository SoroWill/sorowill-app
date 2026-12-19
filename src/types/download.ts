export type DownloadStatus =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'failed';

export interface DownloadProgress {
  /** Bytes downloaded so far. */
  downloadedBytes: number;
  /** Total bytes expected, if known. */
  totalBytes?: number;
  /** Percentage complete (0-100), if totalBytes is known. */
  percentage?: number;
  /** Current transfer speed in bytes per second. */
  speedBytesPerSecond?: number;
  /** Estimated seconds remaining, if known. */
  etaSeconds?: number;
}

export interface DownloadItem {
  id: string;
  url: string;
  filename: string;
  status: DownloadStatus;
  progress: DownloadProgress;
  /** Byte offset to resume from when the download is interrupted. */
  resumeOffset: number;
  /** Whether the server supports resuming via HTTP Range requests. */
  resumable: boolean;
  /** Error message when status is 'failed'. */
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface DownloadManagerOptions {
  /** Maximum number of concurrent downloads. Defaults to 1. */
  maxConcurrent?: number;
  /** Called whenever an item's progress or status changes. */
  onUpdate?: (item: DownloadItem) => void;
  /** Called when a download completes successfully. */
  onComplete?: (item: DownloadItem) => void;
  /** Called when a download fails. */
  onError?: (item: DownloadItem, error: Error) => void;
}

export interface DownloadManager {
  /** Add a download to the queue. Returns the created item. */
  enqueue(url: string, filename: string): DownloadItem;
  /** Remove a download from the queue (cancels if active). */
  dequeue(id: string): boolean;
  /** Pause an active download, preserving resume offset. */
  pause(id: string): boolean;
  /** Resume a paused or failed download from its resume offset. */
  resume(id: string): boolean;
  /** Get a snapshot of all downloads in queue order. */
  getItems(): DownloadItem[];
  /** Get a single download by id. */
  getItem(id: string): DownloadItem | undefined;
  /** Clear completed downloads from the queue. */
  clearCompleted(): void;
}
