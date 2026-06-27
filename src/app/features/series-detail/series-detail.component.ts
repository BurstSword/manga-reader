import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forkJoin, of, switchMap } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { KomgaBook } from '../../core/models/komga-book.model';
import { KomgaSeries } from '../../core/models/komga-series.model';
import { KomgaApiService } from '../../core/services/komga-api.service';
import { SearchDownloadComponent } from '../search-download/search-download.component';
import { AppDialogComponent } from '../../shared/components/app-dialog/app-dialog.component';
import { AppIconComponent } from '../../shared/components/app-icon/app-icon.component';
import { EmptyStateComponent } from '../../shared/components/empty-state/empty-state.component';
import { LoadingStateComponent } from '../../shared/components/loading-state/loading-state.component';

@Component({
  selector: 'app-series-detail',
  standalone: true,
  imports: [CommonModule, RouterLink, LoadingStateComponent, EmptyStateComponent, AppIconComponent, AppDialogComponent, SearchDownloadComponent],
  templateUrl: './series-detail.component.html',
  styleUrl: './series-detail.component.css'
})
export class SeriesDetailComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(KomgaApiService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private coverObjectUrl: string | null = null;

  protected loading = true;
  protected errorMessage = '';
  protected series: KomgaSeries | null = null;
  protected books: KomgaBook[] = [];
  protected sortedBooks: KomgaBook[] = [];
  protected coverUrl: string | null = null;
  protected readonly chapterJumpOpen = signal(false);
  protected readonly chapterJumpQuery = signal('');
  protected readonly downloadSheetOpen = signal(false);

  protected get primaryBook(): KomgaBook | null {
    return (
      this.sortedBooks.find((book) => book.readProgress?.page && !book.readProgress.completed) ||
      this.sortedBooks.find((book) => !book.readProgress?.completed) ||
      this.sortedBooks[0] ||
      null
    );
  }

  protected get primaryActionLabel(): string {
    return this.primaryBook?.readProgress?.page ? 'Continuar' : 'Empezar';
  }

  protected get seriesSummary(): string {
    return this.series?.metadata.summary || 'Todavia no hay una sinopsis disponible para esta serie.';
  }

  protected get downloadSearchTitle(): string {
    return this.getSeriesSearchTitle();
  }

  protected get filteredJumpBooks(): KomgaBook[] {
    const query = this.normalizeSearch(this.chapterJumpQuery());
    if (!query) {
      return this.sortedBooks;
    }

    return this.sortedBooks.filter((book, index) => {
      const title = this.normalizeSearch(this.chapterDisplayTitle(book, index));
      const rawTitle = this.normalizeSearch(this.getRawChapterTitle(book));
      const number = this.normalizeSearch(this.chapterIndexLabel(book, index));
      return title.includes(query) || rawTitle.includes(query) || number.includes(query);
    });
  }

  ngOnInit(): void {
    this.route.paramMap
      .pipe(
        switchMap((params) => {
          const seriesId = params.get('seriesId') ?? '';
          this.loading = true;
          this.errorMessage = '';

          return forkJoin({
            series: this.api.getSeriesById(seriesId),
            books: this.api.getBooksBySeries(seriesId),
            cover: this.api.getSeriesThumbnail(seriesId).pipe(
              catchError(() => of(null))
            )
          });
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: ({ series, books, cover }) => {
          this.loading = false;
          this.series = series;
          this.books = books;
          this.sortedBooks = [...books].sort((left, right) => this.compareBooks(left, right));
          if (cover) {
            this.setCover(cover);
          }
        },
        error: (error: Error) => {
          this.loading = false;
          this.errorMessage = error.message;
        }
      });
  }

  ngOnDestroy(): void {
    this.revokeCover();
  }

  protected bookActionLabel(book: KomgaBook): string {
    return book.readProgress?.page ? 'Continuar' : 'Leer';
  }

  protected chapterIndexLabel(book: KomgaBook, index: number): string {
    const rawNumber = book.number ?? book.metadata?.number;
    let value = '';

    if (rawNumber !== undefined && rawNumber !== null && `${rawNumber}`.trim()) {
      value = `${rawNumber}`;
    } else {
      value = `${index + 1}`;
    }

    const numericValue = Number.parseFloat(value);
    if (Number.isFinite(numericValue)) {
      return Math.floor(numericValue) === numericValue
        ? `${numericValue}`.padStart(3, '0')
        : value;
    }

    return value;
  }

  protected chapterMetaLabel(book: KomgaBook): string {
    if (book.readProgress?.completed) {
      return 'Leido';
    }

    if (book.readProgress?.page) {
      if (book.media?.pagesCount) {
        return `En progreso - pag. ${book.readProgress.page}/${book.media.pagesCount}`;
      }

      return `En progreso - pag. ${book.readProgress.page}`;
    }

    if (book.media?.pagesCount) {
      return `${book.media.pagesCount} paginas`;
    }

    return 'Listo para leer';
  }

  protected chapterRowClass(book: KomgaBook): string {
    if (book.readProgress?.completed) {
      return 'is-read';
    }

    if (book.readProgress?.page) {
      return 'is-progress';
    }

    return 'is-pending';
  }

  protected chapterActionIcon(book: KomgaBook): string {
    if (book.readProgress?.completed) {
      return 'check';
    }

    if (book.readProgress?.page) {
      return 'continue';
    }

    return 'next';
  }

  protected chapterActionAriaLabel(book: KomgaBook): string {
    const index = this.sortedBooks.findIndex((candidate) => candidate.id === book.id);
    return `${this.bookActionLabel(book)} ${this.chapterDisplayTitle(book, index)}`;
  }

  protected chapterDisplayTitle(book: KomgaBook, index: number): string {
    const rawTitle = this.getRawChapterTitle(book);
    const cleanedTitle = this.cleanChapterTitle(rawTitle);

    if (!cleanedTitle || this.isGenericChapterTitle(cleanedTitle, book, index)) {
      return this.buildFallbackChapterTitle(book, index);
    }

    return cleanedTitle;
  }

  protected openChapterJump(): void {
    this.chapterJumpQuery.set('');
    this.chapterJumpOpen.set(true);
  }

  protected closeChapterJump(): void {
    this.chapterJumpOpen.set(false);
  }

  protected updateChapterJumpQuery(value: string): void {
    this.chapterJumpQuery.set(value);
  }

  protected openBook(book: KomgaBook): void {
    this.chapterJumpOpen.set(false);
    void this.router.navigate(['/reader', book.id], {
      state: this.series ? { seriesId: this.series.id } : undefined
    });
  }

  protected openDownloadChapters(): void {
    if (!this.downloadSearchTitle) {
      return;
    }
    this.downloadSheetOpen.set(true);
  }

  protected closeDownloadSheet(): void {
    this.downloadSheetOpen.set(false);
  }

  private setCover(blob: Blob): void {
    this.revokeCover();
    this.coverObjectUrl = URL.createObjectURL(blob);
    this.coverUrl = this.coverObjectUrl;
  }

  private revokeCover(): void {
    if (this.coverObjectUrl) {
      URL.revokeObjectURL(this.coverObjectUrl);
      this.coverObjectUrl = null;
    }
  }

  private compareBooks(left: KomgaBook, right: KomgaBook): number {
    const leftSort = left.metadata?.numberSort;
    const rightSort = right.metadata?.numberSort;

    if (typeof leftSort === 'number' && typeof rightSort === 'number' && leftSort !== rightSort) {
      return leftSort - rightSort;
    }

    const leftNumber = this.parseBookNumber(left);
    const rightNumber = this.parseBookNumber(right);
    if (leftNumber !== rightNumber) {
      return leftNumber - rightNumber;
    }

    return (left.name || '').localeCompare(right.name || '', undefined, {
      numeric: true,
      sensitivity: 'base'
    });
  }

  private parseBookNumber(book: KomgaBook): number {
    const raw = book.number ?? book.metadata?.number;
    const value = Number.parseFloat(String(raw ?? ''));
    return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
  }

  private normalizeSearch(value: string): string {
    return value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private getRawChapterTitle(book: KomgaBook): string {
    return (book.name || book.metadata?.title || '').trim();
  }

  private cleanChapterTitle(value: string): string {
    return value
      .replace(/[_]+/g, ' ')
      .replace(/\s+-\s+/g, ' - ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private isGenericChapterTitle(title: string, book: KomgaBook, index: number): boolean {
    const normalizedTitle = this.normalizeSearch(title);
    const fallbackTitle = this.normalizeSearch(this.buildFallbackChapterTitle(book, index));

    if (!normalizedTitle) {
      return true;
    }

    if (normalizedTitle === fallbackTitle) {
      return true;
    }

    const numericToken = this.getChapterNumberToken(book, index);
    const genericPatterns = [
      /^chapter\s+\d+([.,]\d+)?$/,
      /^capitulo\s+\d+([.,]\d+)?$/,
      /^official chapter\s+\d+([.,]\d+)?$/,
      /^episode\s+\d+([.,]\d+)?$/,
      /^extra\s+\d+([.,]\d+)?$/
    ];

    if (genericPatterns.some((pattern) => pattern.test(normalizedTitle))) {
      return true;
    }

    if (!numericToken) {
      return false;
    }

    const collapsed = normalizedTitle.replace(/\s+/g, '');
    return [
      `chapter${numericToken}`,
      `capitulo${numericToken}`,
      `officialchapter${numericToken}`,
      `episode${numericToken}`,
      `extra${numericToken}`
    ].includes(collapsed);
  }

  private buildFallbackChapterTitle(book: KomgaBook, index: number): string {
    const rawNumber = book.number ?? book.metadata?.number;
    const hasExplicitNumber = rawNumber !== undefined && rawNumber !== null && `${rawNumber}`.trim() !== '';
    const chapterNumber = hasExplicitNumber ? `${rawNumber}`.trim() : `${index + 1}`;

    return `Capítulo ${chapterNumber}`;
  }

  private getChapterNumberToken(book: KomgaBook, index: number): string {
    const rawNumber = book.number ?? book.metadata?.number;
    const hasExplicitNumber = rawNumber !== undefined && rawNumber !== null && `${rawNumber}`.trim() !== '';
    const value = hasExplicitNumber ? `${rawNumber}`.trim() : `${index + 1}`;

    return value
      .toLowerCase()
      .replace(',', '.')
      .replace(/\s+/g, '');
  }

  private getSeriesSearchTitle(): string {
    const candidates = [
      this.series?.name,
      this.series?.metadata?.title,
      this.series?.metadata?.titleSort
    ];

    return candidates
      .map((value) => value?.trim() ?? '')
      .find(Boolean) ?? '';
  }
}
