import { computed, Injectable, signal } from '@angular/core';
import { DownloadActivityItem } from '../models/download-activity.model';
import { SuwayomiDownloadStatus } from '../models/suwayomi-download-status.model';

const STORAGE_KEY = 'manga-reader.download-activity';
const RECENT_DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

@Injectable({
  providedIn: 'root'
})
export class DownloadActivityService {
  private readonly activitiesState = signal<DownloadActivityItem[]>(this.loadActivities());

  readonly activities = computed(() => this.activitiesState());
  readonly activeActivities = computed(() =>
    this.activitiesState().filter((item) =>
      ['queued', 'downloading', 'downloaded', 'updating-library', 'checking-library'].includes(item.status)
    )
  );

  addActivity(
    item: Omit<DownloadActivityItem, 'id' | 'createdAt'> & Partial<Pick<DownloadActivityItem, 'id' | 'createdAt'>>
  ): string {
    const normalizedChapterIds = [...new Set(item.chapterIds)].sort((left, right) => left - right);
    const createdAt = item.createdAt ?? new Date().toISOString();
    const duplicate = this.findRecentDuplicate(item.mangaTitle, normalizedChapterIds, createdAt);

    if (duplicate) {
      this.updateActivity(duplicate.id, {
        chapterCount: item.chapterCount,
        chapterIds: normalizedChapterIds,
        status: item.status,
        message: item.message,
        createdAt
      });
      return duplicate.id;
    }

    const nextItem: DownloadActivityItem = {
      id: item.id ?? this.buildActivityId(),
      mangaTitle: item.mangaTitle,
      chapterCount: item.chapterCount,
      chapterIds: normalizedChapterIds,
      createdAt,
      updatedAt: item.updatedAt ?? createdAt,
      status: item.status,
      message: item.message,
      chapterNames: item.chapterNames,
      chapterNumbers: item.chapterNumbers,
      libraryId: item.libraryId,
      komgaSeriesId: item.komgaSeriesId,
      lastKnownQueueState: item.lastKnownQueueState,
      scanRequestedAt: item.scanRequestedAt,
      verifiedAt: item.verifiedAt,
      errorMessage: item.errorMessage,
      bookCountBeforeDownload: item.bookCountBeforeDownload,
      bookCountAfterScan: item.bookCountAfterScan
    };

    this.activitiesState.update((current) => this.sortActivities([nextItem, ...current]));
    this.persistActivities();
    return nextItem.id;
  }

  updateActivity(id: string, patch: Partial<DownloadActivityItem>): void {
    this.activitiesState.update((current) =>
      this.sortActivities(
        current.map((item) =>
          item.id === id
            ? {
                ...item,
                ...patch,
                chapterIds: patch.chapterIds ? [...new Set(patch.chapterIds)].sort((left, right) => left - right) : item.chapterIds,
                updatedAt: patch.updatedAt ?? new Date().toISOString()
              }
            : item
        )
      )
    );
    this.persistActivities();
  }

  refreshFromDownloadQueue(downloadStatus: SuwayomiDownloadStatus): void {
    const queue = downloadStatus.queue ?? [];
    const queueStateByChapterId = new Map<number, string>();

    queue.forEach((item) => {
      const chapterId = Number(item.chapter?.id ?? 0);
      if (Number.isFinite(chapterId) && chapterId > 0) {
        queueStateByChapterId.set(chapterId, item.state || downloadStatus.state || 'DOWNLOADING');
      }
    });

    this.activitiesState.update((current) =>
      this.sortActivities(
        current.map((item) => {
          const trackedChapterIds = item.chapterIds ?? [];
          const trackedQueueStates = trackedChapterIds
            .map((chapterId) => queueStateByChapterId.get(chapterId))
            .filter((state): state is string => Boolean(state));

          if (trackedQueueStates.length > 0) {
            return {
              ...item,
              status: 'downloading',
              lastKnownQueueState: trackedQueueStates[0],
              updatedAt: new Date().toISOString(),
              message: 'Descargando capitulos...'
            };
          }

          if (['queued', 'downloading'].includes(item.status)) {
            return {
              ...item,
              status: 'downloaded',
              lastKnownQueueState: undefined,
              updatedAt: new Date().toISOString(),
              message: 'Descarga terminada. Preparando biblioteca...'
            };
          }

          return item;
        })
      )
    );

    this.persistActivities();
  }

  getActiveDownloadChapterIds(): number[] {
    return this.activitiesState()
      .filter((item) => ['queued', 'downloading'].includes(item.status))
      .flatMap((item) => item.chapterIds);
  }

  markDownloading(activityId: string): void {
    this.updateActivity(activityId, {
      status: 'downloading',
      message: 'Descargando capitulos...'
    });
  }

  markDownloaded(activityId: string): void {
    this.updateActivity(activityId, {
      status: 'downloaded',
      message: 'Descarga terminada. Preparando biblioteca...'
    });
  }

  markUpdatingLibrary(activityId: string, libraryId?: string): void {
    this.updateActivity(activityId, {
      status: 'updating-library',
      libraryId,
      scanRequestedAt: new Date().toISOString(),
      message: 'Actualizando biblioteca...'
    });
  }

  markCheckingLibrary(activityId: string): void {
    this.updateActivity(activityId, {
      status: 'checking-library',
      message: 'Comprobando biblioteca...'
    });
  }

  markAvailable(activityId: string, message = 'Ya aparece en tu biblioteca.'): void {
    this.updateActivity(activityId, {
      status: 'available',
      verifiedAt: new Date().toISOString(),
      message
    });
  }

  markManualRefreshNeeded(activityId: string, message: string): void {
    this.updateActivity(activityId, {
      status: 'manual-refresh-needed',
      message
    });
  }

  markError(activityId: string, message: string): void {
    this.updateActivity(activityId, {
      status: 'error',
      errorMessage: message,
      message
    });
  }

  clearActivity(id: string): void {
    this.activitiesState.update((current) => current.filter((item) => item.id !== id));
    this.persistActivities();
  }

  clearAll(): void {
    this.activitiesState.set([]);
    this.persistActivities();
  }

  getActivities(): DownloadActivityItem[] {
    return this.activitiesState();
  }

  hasActiveActivities(): boolean {
    return this.activeActivities().length > 0;
  }

  private loadActivities(): DownloadActivityItem[] {
    if (typeof window === 'undefined') {
      return [];
    }

    try {
      const rawValue = window.localStorage.getItem(STORAGE_KEY);
      if (!rawValue) {
        return [];
      }

      const parsed = JSON.parse(rawValue);
      if (!Array.isArray(parsed)) {
        return [];
      }

      return this.sortActivities(
        parsed.filter(this.isValidActivity).map((item) => ({
          ...item,
          chapterIds: [...new Set(item.chapterIds)].sort((left, right) => left - right)
        }))
      );
    } catch {
      window.localStorage.removeItem(STORAGE_KEY);
      return [];
    }
  }

  private persistActivities(): void {
    if (typeof window === 'undefined') {
      return;
    }

    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.activitiesState()));
  }

  private findRecentDuplicate(
    mangaTitle: string,
    chapterIds: number[],
    createdAt: string
  ): DownloadActivityItem | undefined {
    const targetTime = Date.parse(createdAt);
    const normalizedTitle = mangaTitle.trim().toLowerCase();

    return this.activitiesState().find((item) => {
      const itemTime = Date.parse(item.createdAt);
      return (
        item.mangaTitle.trim().toLowerCase() === normalizedTitle &&
        Math.abs(targetTime - itemTime) <= RECENT_DUPLICATE_WINDOW_MS &&
        this.sameChapterIds(item.chapterIds, chapterIds)
      );
    });
  }

  private sameChapterIds(left: number[], right: number[]): boolean {
    if (left.length !== right.length) {
      return false;
    }

    return left.every((value, index) => value === right[index]);
  }

  private buildActivityId(): string {
    return `activity-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  private sortActivities(activities: DownloadActivityItem[]): DownloadActivityItem[] {
    return [...activities].sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
  }

  private isValidActivity(value: unknown): value is DownloadActivityItem {
    if (!value || typeof value !== 'object') {
      return false;
    }

    const candidate = value as DownloadActivityItem;
    return (
      typeof candidate.id === 'string' &&
      typeof candidate.mangaTitle === 'string' &&
      typeof candidate.chapterCount === 'number' &&
      Array.isArray(candidate.chapterIds) &&
      typeof candidate.createdAt === 'string' &&
      typeof candidate.status === 'string'
    );
  }
}
