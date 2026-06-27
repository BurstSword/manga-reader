import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { catchError, firstValueFrom, interval, Observable, of, startWith, switchMap } from 'rxjs';
import { DownloadActivityItem, DownloadActivityStatus } from '../../core/models/download-activity.model';
import { KomgaLibrary } from '../../core/models/komga-library.model';
import { DownloadActivityService } from '../../core/services/download-activity.service';
import { KomgaApiService } from '../../core/services/komga-api.service';
import { SuwayomiApiService } from '../../core/services/suwayomi-api.service';
import { AppDialogComponent } from '../../shared/components/app-dialog/app-dialog.component';
import { AppIconComponent } from '../../shared/components/app-icon/app-icon.component';
import { EmptyStateComponent } from '../../shared/components/empty-state/empty-state.component';

type QueueActivityItem = {
  mangaTitle: string;
  chapterName: string;
  state: string;
  progress?: number;
};

const ACTIVE_STATUSES: DownloadActivityStatus[] = [
  'queued',
  'downloading',
  'downloaded',
  'updating-library',
  'checking-library'
];

@Component({
  selector: 'app-activity',
  standalone: true,
  imports: [CommonModule, AppDialogComponent, AppIconComponent, EmptyStateComponent],
  templateUrl: './activity.component.html',
  styleUrl: './activity.component.css'
})
export class ActivityComponent implements OnInit {
  private readonly downloadActivityService = inject(DownloadActivityService);
  private readonly suwayomiApi = inject(SuwayomiApiService);
  private readonly komgaApi = inject(KomgaApiService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  private readonly processingActivities = new Set<string>();
  private readonly downloadPollIntervalMs = 3000;
  private readonly libraryCheckIntervalMs = 5000;
  private readonly libraryCheckMaxAttempts = 12;

  protected readonly activities = this.downloadActivityService.activities;
  protected readonly queueItems = signal<QueueActivityItem[]>([]);
  protected readonly clearHistoryDialogOpen = signal(false);
  protected readonly isRefreshing = signal(false);
  protected readonly activeItems = computed(() =>
    this.activities().filter((item) => ACTIVE_STATUSES.includes(item.status))
  );
  protected readonly recentItems = computed(() =>
    this.activities().filter((item) => !ACTIVE_STATUSES.includes(item.status))
  );
  protected readonly hasItems = computed(() => this.activities().length > 0);
  protected readonly queueSummary = computed(() => {
    const items = this.queueItems();

    return {
      count: items.length,
      preview: items
        .slice(0, 2)
        .map((item) => item.mangaTitle)
        .filter(Boolean)
    };
  });

  ngOnInit(): void {
    interval(this.downloadPollIntervalMs)
      .pipe(
        startWith(0),
        switchMap(() => {
          if (!this.shouldPollDownloadQueue()) {
            return of({
              state: 'IDLE',
              queue: []
            });
          }

          return this.suwayomiApi.getDownloadStatus().pipe(
            catchError((error) => {
              console.error('No se pudo actualizar Actividad', error);
              return of({
                state: 'UNKNOWN',
                queue: []
              });
            })
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((downloadStatus) => {
        const queueItems = (downloadStatus.queue ?? []).map((item) => ({
          mangaTitle: item.manga?.title || 'Manga sin titulo',
          chapterName: item.chapter?.name || 'Capitulo sin titulo',
          state: item.state || downloadStatus.state || 'DOWNLOADING',
          progress: item.progress
        }));

        this.queueItems.set(queueItems);
        this.downloadActivityService.refreshFromDownloadQueue(downloadStatus);
        void this.progressActivities();
      });
  }

  protected queueSummaryText(): string {
    const summary = this.queueSummary();

    if (!summary.count) {
      return '';
    }

    if (summary.preview.length === 1) {
      return `${summary.preview[0]} sigue en marcha`;
    }

    if (summary.preview.length >= 2) {
      return `${summary.preview[0]} y ${summary.preview.length - 1} mas siguen en marcha`;
    }

    return `${summary.count} descargas siguen en marcha`;
  }

  protected chapterCountLabel(item: DownloadActivityItem): string {
    return `${item.chapterCount} ${item.chapterCount === 1 ? 'capitulo' : 'capitulos'}`;
  }

  protected statusLabel(item: DownloadActivityItem): string {
    switch (item.status) {
      case 'queued':
      case 'downloading':
        return 'Descargando';
      case 'downloaded':
        return 'Descarga enviada';
      case 'updating-library':
      case 'checking-library':
        return 'Comprobando biblioteca';
      case 'available':
        return 'Disponible en biblioteca';
      case 'manual-refresh-needed':
        return 'Necesita revision';
      case 'error':
        return 'No se pudo completar';
      default:
        return 'Actividad reciente';
    }
  }

  protected statusMessage(item: DownloadActivityItem): string {
    if (item.message) {
      return item.message;
    }

    switch (item.status) {
      case 'queued':
      case 'downloading':
        return 'La descarga sigue en marcha. Vuelve a comprobar en un momento.';
      case 'downloaded':
        return 'La descarga ya se ha enviado. Estamos comprobando si ya aparece en tu biblioteca.';
      case 'updating-library':
      case 'checking-library':
        return 'Estamos revisando tu biblioteca para dejar la serie lista en cuanto aparezca.';
      case 'available':
        return 'Ya puedes abrir la serie y seguir leyendo.';
      case 'manual-refresh-needed':
        return 'Todavia no la hemos visto en tu biblioteca. Prueba a comprobar de nuevo en un momento.';
      case 'error':
        return 'No hemos podido comprobarlo todavia. Intentalo de nuevo en un momento.';
      default:
        return 'Sigue el estado de esta descarga desde aqui.';
    }
  }

  protected statusClass(item: DownloadActivityItem): string {
    switch (item.status) {
      case 'queued':
      case 'downloading':
      case 'downloaded':
        return 'activity-status--pending';
      case 'updating-library':
      case 'checking-library':
        return 'activity-status--checking';
      case 'available':
        return 'activity-status--available';
      case 'manual-refresh-needed':
        return 'activity-status--warning';
      case 'error':
        return 'activity-status--error';
      default:
        return '';
    }
  }

  protected primaryActionLabel(item: DownloadActivityItem): string {
    switch (item.status) {
      case 'available':
        return 'Ir a biblioteca';
      case 'manual-refresh-needed':
        return 'Comprobar de nuevo';
      case 'error':
        return 'Reintentar';
      case 'queued':
      case 'downloading':
      case 'downloaded':
      case 'updating-library':
      case 'checking-library':
        return 'Comprobar de nuevo';
      default:
        return '';
    }
  }

  protected primaryActionIcon(item: DownloadActivityItem): string {
    switch (item.status) {
      case 'available':
        return 'library';
      case 'manual-refresh-needed':
      case 'error':
      case 'queued':
      case 'downloading':
      case 'downloaded':
      case 'updating-library':
      case 'checking-library':
        return 'refresh';
      default:
        return 'check';
    }
  }

  protected isProcessing(item: DownloadActivityItem): boolean {
    return this.processingActivities.has(item.id);
  }

  protected isPrimaryActionAvailable(item: DownloadActivityItem): boolean {
    return Boolean(this.primaryActionLabel(item));
  }

  protected openClearHistoryDialog(): void {
    this.clearHistoryDialogOpen.set(true);
  }

  protected closeClearHistoryDialog(): void {
    this.clearHistoryDialogOpen.set(false);
  }

  protected confirmClearHistory(): void {
    this.downloadActivityService.clearAll();
    this.clearHistoryDialogOpen.set(false);
  }

  protected clearActivity(id: string): void {
    this.downloadActivityService.clearActivity(id);
  }

  protected async refreshAll(): Promise<void> {
    if (this.isRefreshing()) {
      return;
    }

    this.isRefreshing.set(true);

    try {
      await this.refreshDownloadQueue();
      await this.progressActivities();
    } finally {
      this.isRefreshing.set(false);
    }
  }

  protected async handlePrimaryAction(item: DownloadActivityItem): Promise<void> {
    if (this.processingActivities.has(item.id)) {
      return;
    }

    if (item.status === 'available') {
      await this.router.navigate(['/library']);
      return;
    }

    this.processingActivities.add(item.id);

    try {
      switch (item.status) {
        case 'queued':
        case 'downloading':
          await this.refreshDownloadQueue();
          break;
        case 'downloaded':
        case 'updating-library':
        case 'checking-library':
          await this.processLibraryProgress(item);
          break;
        case 'manual-refresh-needed':
          await this.processLibraryProgress(item, true);
          break;
        case 'error':
          await this.retryActivity(item);
          break;
        default:
          break;
      }
    } finally {
      this.processingActivities.delete(item.id);
    }
  }

  protected relativeTime(createdAt: string): string {
    const timestamp = Date.parse(createdAt);

    if (Number.isNaN(timestamp)) {
      return 'Hace un momento';
    }

    const deltaMs = Date.now() - timestamp;
    const deltaMinutes = Math.max(1, Math.round(deltaMs / 60000));

    if (deltaMinutes < 60) {
      return `Hace ${deltaMinutes} min`;
    }

    const deltaHours = Math.round(deltaMinutes / 60);

    if (deltaHours < 24) {
      return `Hace ${deltaHours} h`;
    }

    const deltaDays = Math.round(deltaHours / 24);
    return `Hace ${deltaDays} d`;
  }

  private async retryActivity(item: DownloadActivityItem): Promise<void> {
    if (item.libraryId) {
      await this.processLibraryProgress(item, true);
      return;
    }

    await this.refreshDownloadQueue();

    if (item.status === 'downloaded') {
      await this.processLibraryProgress(item);
      return;
    }

    this.downloadActivityService.markManualRefreshNeeded(
      item.id,
      'Todavia no hay nada nuevo que revisar. Vuelve a comprobar en unos segundos.'
    );
  }

  private async refreshDownloadQueue(): Promise<void> {
    try {
      const downloadStatus = await firstValueFrom(this.suwayomiApi.getDownloadStatus());

      this.queueItems.set(
        (downloadStatus.queue ?? []).map((item) => ({
          mangaTitle: item.manga?.title || 'Manga sin titulo',
          chapterName: item.chapter?.name || 'Capitulo sin titulo',
          state: item.state || downloadStatus.state || 'DOWNLOADING',
          progress: item.progress
        }))
      );

      this.downloadActivityService.refreshFromDownloadQueue(downloadStatus);
    } catch (error) {
      console.error('No se pudo comprobar la cola de descargas', error);
    }
  }

  private shouldPollDownloadQueue(): boolean {
    return this.downloadActivityService.hasActiveActivities() || this.queueItems().length > 0;
  }

  private async progressActivities(): Promise<void> {
    const pendingItems = this.downloadActivityService
      .getActivities()
      .filter((item) => ['downloaded', 'updating-library', 'checking-library'].includes(item.status));

    for (const item of pendingItems) {
      if (this.processingActivities.has(item.id)) {
        continue;
      }

      this.processingActivities.add(item.id);

      try {
        await this.processLibraryProgress(item);
      } finally {
        this.processingActivities.delete(item.id);
      }
    }
  }

  private async processLibraryProgress(item: DownloadActivityItem, forceScan = false): Promise<void> {
    try {
      const mainLibrary = await this.firstValueOrNull(this.komgaApi.getMainLibrary());

      if (!mainLibrary) {
        this.downloadActivityService.markError(item.id, 'No hemos encontrado la biblioteca para comprobar esta descarga.');
        return;
      }

      const nextLibraryId = item.libraryId || mainLibrary.id;

      if (forceScan || item.status === 'downloaded') {
        this.downloadActivityService.markUpdatingLibrary(item.id, nextLibraryId);
        await firstValueFrom(this.komgaApi.scanLibrary(nextLibraryId));
      } else {
        this.downloadActivityService.markCheckingLibrary(item.id);
      }

      await this.verifyLibraryAvailability(
        {
          ...item,
          libraryId: nextLibraryId
        },
        mainLibrary
      );
    } catch (error) {
      console.error('No se pudo avanzar el estado de la descarga', error);
      this.downloadActivityService.markError(
        item.id,
        'No hemos podido comprobar tu biblioteca. Intentalo de nuevo en un momento.'
      );
    }
  }

  private async verifyLibraryAvailability(item: DownloadActivityItem, mainLibrary?: KomgaLibrary): Promise<void> {
    const library = mainLibrary ?? (await this.firstValueOrNull(this.komgaApi.getMainLibrary()));

    if (!library) {
      this.downloadActivityService.markError(item.id, 'No hemos encontrado la biblioteca para comprobar esta descarga.');
      return;
    }

    this.downloadActivityService.markCheckingLibrary(item.id);

    for (let attempt = 0; attempt < this.libraryCheckMaxAttempts; attempt += 1) {
      try {
        const result = await firstValueFrom(
          this.komgaApi.verifyDownloadedChaptersInLibrary(
            item.mangaTitle,
            item.chapterNames ?? [],
            item.chapterNumbers ?? [],
            item.komgaSeriesId,
            item.bookCountBeforeDownload
          )
        );

        if (result.found) {
          this.downloadActivityService.updateActivity(item.id, {
            komgaSeriesId: result.komgaSeriesId ?? item.komgaSeriesId,
            bookCountAfterScan: result.bookCountAfterScan
          });
          this.downloadActivityService.markAvailable(item.id);
          return;
        }
      } catch (error) {
        console.error('No se pudo comprobar la biblioteca tras la descarga', error);
      }

      if (attempt < this.libraryCheckMaxAttempts - 1) {
        await this.wait(this.libraryCheckIntervalMs);
      }
    }

    this.downloadActivityService.markManualRefreshNeeded(
      item.id,
      'La descarga ya esta enviada, pero todavia no aparece en tu biblioteca. Prueba a comprobar de nuevo.'
    );
  }

  private async firstValueOrNull<T>(observable: Observable<T>): Promise<T | null> {
    try {
      return await firstValueFrom(observable);
    } catch {
      return null;
    }
  }

  private async wait(durationMs: number): Promise<void> {
    await new Promise((resolve) => {
      window.setTimeout(resolve, durationMs);
    });
  }
}
