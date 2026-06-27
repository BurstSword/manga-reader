import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { EMPTY, catchError } from 'rxjs';
import { KomgaBook } from '../../core/models/komga-book.model';
import { KomgaSeries } from '../../core/models/komga-series.model';
import { ConnectionStatusService } from '../../core/services/connection-status.service';
import { KomgaApiService } from '../../core/services/komga-api.service';
import { AppIconComponent } from '../../shared/components/app-icon/app-icon.component';
import { EmptyStateComponent } from '../../shared/components/empty-state/empty-state.component';
import { MangaCardComponent } from '../../shared/components/manga-card/manga-card.component';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [CommonModule, RouterLink, EmptyStateComponent, MangaCardComponent, AppIconComponent],
  templateUrl: './home.component.html',
  styleUrl: './home.component.css'
})
export class HomeComponent implements OnInit, OnDestroy {
  private readonly komgaApi = inject(KomgaApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly connectionStatus = inject(ConnectionStatusService);
  private readonly objectUrls = new Map<string, string>();
  private featuredSeriesLoadTimer: number | null = null;

  protected readonly isOnline = this.connectionStatus.isOnline;
  protected readonly coverUrls = signal<Record<string, string>>({});
  protected readonly shelfSkeletons = Array.from({ length: 6 }, (_, index) => index);
  protected onDeckBooks: KomgaBook[] = [];
  protected featuredSeries: KomgaSeries[] = [];
  protected onDeckLoading = true;
  protected shelfLoading = true;
  protected onDeckError = '';

  protected get primaryContinueBook(): KomgaBook | null {
    return this.onDeckBooks[0] ?? null;
  }

  protected get additionalContinueBooks(): KomgaBook[] {
    return this.onDeckBooks.slice(1, 5);
  }

  protected get hasReadingInProgress(): boolean {
    return this.onDeckBooks.length > 0;
  }

  protected get recentReadingBooks(): KomgaBook[] {
    return this.additionalContinueBooks;
  }

  ngOnInit(): void {
    this.loadOnDeckBooks();
    this.scheduleFeaturedSeriesLoad();
  }

  ngOnDestroy(): void {
    if (this.featuredSeriesLoadTimer !== null) {
      window.clearTimeout(this.featuredSeriesLoadTimer);
    }

    this.objectUrls.forEach((url) => URL.revokeObjectURL(url));
  }

  protected loadOnDeckBooks(): void {
    this.onDeckLoading = true;
    this.onDeckError = '';

    this.komgaApi
      .getInProgressBooks()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (books) => {
          this.onDeckBooks = books;
          this.onDeckLoading = false;
          this.loadSeriesCovers(books.map((book) => book.seriesId).filter((seriesId): seriesId is string => !!seriesId));
        },
        error: (error: Error) => {
          this.onDeckBooks = [];
          this.onDeckError = error.message;
          this.onDeckLoading = false;
        }
      });
  }

  protected continueCoverUrl(book: KomgaBook): string | null {
    return book.seriesId ? this.coverUrls()[book.seriesId] ?? null : null;
  }

  protected coverUrlFor(seriesId: string): string | null {
    return this.coverUrls()[seriesId] ?? null;
  }

  protected continueMeta(book: KomgaBook): string {
    const parts: string[] = [];

    if (book.number || book.metadata?.number) {
      parts.push(`Capitulo ${book.number || book.metadata?.number}`);
    }

    if (book.readProgress?.page) {
      parts.push(`Pagina ${book.readProgress.page}`);
    }

    return parts.join(' - ');
  }

  private loadFeaturedSeries(): void {
    this.shelfLoading = true;

    this.komgaApi
      .getSeries()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (series) => {
          this.featuredSeries = [...series]
            .sort((left, right) => this.dateScore(right) - this.dateScore(left))
            .slice(0, 6);
          this.shelfLoading = false;
          this.loadSeriesCovers(this.featuredSeries.map((item) => item.id));
        },
        error: () => {
          this.featuredSeries = [];
          this.shelfLoading = false;
        }
      });
  }

  private scheduleFeaturedSeriesLoad(): void {
    if (typeof window === 'undefined') {
      this.loadFeaturedSeries();
      return;
    }

    this.featuredSeriesLoadTimer = window.setTimeout(() => {
      this.featuredSeriesLoadTimer = null;
      this.loadFeaturedSeries();
    }, 250);
  }

  private loadSeriesCovers(seriesIds: string[]): void {
    Array.from(new Set(seriesIds)).forEach((seriesId) => {
      if (!seriesId || this.objectUrls.has(seriesId)) {
        return;
      }

      this.komgaApi
        .getSeriesThumbnail(seriesId)
        .pipe(
          takeUntilDestroyed(this.destroyRef),
          catchError(() => EMPTY)
        )
        .subscribe((blob) => {
          const objectUrl = URL.createObjectURL(blob);
          this.objectUrls.set(seriesId, objectUrl);
          this.coverUrls.update((current) => ({
            ...current,
            [seriesId]: objectUrl
          }));
        });
    });
  }

  private dateScore(series: KomgaSeries): number {
    const value = series.lastModifiedDate || series.createdDate || '';
    const timestamp = Date.parse(value);
    return Number.isNaN(timestamp) ? 0 : timestamp;
  }
}
