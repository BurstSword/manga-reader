import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { EMPTY, catchError, finalize, forkJoin, of } from 'rxjs';
import { KomgaLibrary } from '../../core/models/komga-library.model';
import { KomgaSeries } from '../../core/models/komga-series.model';
import { KomgaApiService } from '../../core/services/komga-api.service';
import { AppIconComponent } from '../../shared/components/app-icon/app-icon.component';
import { EmptyStateComponent } from '../../shared/components/empty-state/empty-state.component';
import { MangaCardComponent } from '../../shared/components/manga-card/manga-card.component';

@Component({
  selector: 'app-library',
  standalone: true,
  imports: [CommonModule, FormsModule, EmptyStateComponent, MangaCardComponent, AppIconComponent],
  templateUrl: './library.component.html',
  styleUrl: './library.component.css'
})
export class LibraryComponent implements OnInit, OnDestroy {
  private readonly api = inject(KomgaApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly objectUrls = new Map<string, string>();

  protected libraries: KomgaLibrary[] = [];
  protected series: KomgaSeries[] = [];
  protected loading = true;
  protected errorMessage = '';
  protected searchQuery = '';
  protected readonly coverUrls = signal<Record<string, string>>({});

  protected get hasActiveSearch(): boolean {
    return this.searchQuery.trim().length > 0;
  }

  protected get resultLabel(): string {
    const count = this.filteredSeries.length;
    return count === 1 ? '1 serie' : `${count} series`;
  }

  protected get filteredSeries(): KomgaSeries[] {
    const query = this.searchQuery.trim().toLowerCase();
    if (!query) {
      return this.series;
    }

    return this.series.filter((item) => item.name.toLowerCase().includes(query));
  }

  ngOnInit(): void {
    this.loadLibrary();
  }

  ngOnDestroy(): void {
    this.objectUrls.forEach((url) => URL.revokeObjectURL(url));
  }

  protected loadLibrary(): void {
    this.loading = true;
    this.errorMessage = '';

    forkJoin({
      libraries: this.api.getLibraries().pipe(catchError(() => of([]))),
      series: this.api.getSeries()
    })
      .pipe(
        finalize(() => (this.loading = false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: ({ libraries, series }) => {
          this.libraries = libraries;
          this.series = series;
          this.searchQuery = '';
          this.loadSeriesCovers(series);
        },
        error: (error: Error) => {
          this.errorMessage = error.message;
        }
      });
  }

  protected coverUrlFor(seriesId: string): string | null {
    return this.coverUrls()[seriesId] ?? null;
  }

  private loadSeriesCovers(seriesList: KomgaSeries[]): void {
    seriesList.forEach((series) => {
      if (this.objectUrls.has(series.id)) {
        return;
      }

      this.api
        .getSeriesThumbnail(series.id)
        .pipe(
          takeUntilDestroyed(this.destroyRef),
          catchError(() => EMPTY)
        )
        .subscribe((blob) => {
          const objectUrl = URL.createObjectURL(blob);
          this.objectUrls.set(series.id, objectUrl);
          this.coverUrls.update((current) => ({
            ...current,
            [series.id]: objectUrl
          }));
        });
    });
  }
}
