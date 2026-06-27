export interface SuwayomiDownloadQueueItem {
  state?: string;
  progress?: number;
  chapter?: {
    id: number;
    name?: string;
  };
  manga?: {
    id: number;
    title?: string;
  };
}

export interface SuwayomiDownloadStatus {
  state?: string;
  queue: SuwayomiDownloadQueueItem[];
}
