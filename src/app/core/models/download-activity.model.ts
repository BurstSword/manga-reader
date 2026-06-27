export type DownloadActivityStatus =
  | 'queued'
  | 'downloading'
  | 'downloaded'
  | 'updating-library'
  | 'checking-library'
  | 'available'
  | 'manual-refresh-needed'
  | 'error';

export interface DownloadActivityItem {
  id: string;
  mangaTitle: string;
  chapterCount: number;
  chapterIds: number[];
  chapterNames?: string[];
  chapterNumbers?: number[];
  createdAt: string;
  updatedAt?: string;
  status: DownloadActivityStatus;
  message?: string;
  libraryId?: string;
  komgaSeriesId?: string;
  lastKnownQueueState?: string;
  scanRequestedAt?: string;
  verifiedAt?: string;
  errorMessage?: string;
  bookCountBeforeDownload?: number;
  bookCountAfterScan?: number;
}
