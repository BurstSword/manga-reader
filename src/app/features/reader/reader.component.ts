import { CommonModule } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  QueryList,
  ViewChild,
  ViewChildren,
  inject
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { EMPTY, forkJoin, of, switchMap } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { KomgaBook } from '../../core/models/komga-book.model';
import { KomgaPage } from '../../core/models/komga-page.model';
import { KomgaApiService } from '../../core/services/komga-api.service';
import { AppIconButtonComponent } from '../../shared/components/app-icon-button/app-icon-button.component';
import { AppIconComponent } from '../../shared/components/app-icon/app-icon.component';

type ReadingMode = 'page' | 'vertical' | 'spread';
type ChapterDirection = 'next' | 'previous';

@Component({
  selector: 'app-reader',
  standalone: true,
  imports: [CommonModule, AppIconComponent, AppIconButtonComponent],
  templateUrl: './reader.component.html',
  styleUrl: './reader.component.css'
})
export class ReaderComponent implements OnInit, OnDestroy {
  @ViewChild('pageViewport') private pageViewport?: ElementRef<HTMLElement>;
  @ViewChild('pageImage') private pageImage?: ElementRef<HTMLImageElement>;
  @ViewChildren('verticalPageItem') private verticalPageItems?: QueryList<ElementRef<HTMLElement>>;

  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(KomgaApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);
  private readonly readingModeStorageKey = 'manga-reader.reading-mode';
  private readonly spreadMinWidth = 760;
  private readonly topbarAutoHideDelayMs = 2100;
  private readonly verticalOverscrollThreshold = 112;
  private historyState =
    typeof window === 'undefined' ? ({} as { seriesId?: string }) : (window.history.state as { seriesId?: string });
  private currentPageObjectUrl: string | null = null;
  private secondaryPageObjectUrl: string | null = null;
  private readonly verticalPageObjectUrls = new Map<number, string>();
  private readonly verticalPageLoading = new Set<number>();
  private pageVisibilityObserver: IntersectionObserver | null = null;
  private persistProgressTimeout: ReturnType<typeof setTimeout> | null = null;
  private verticalRestoreTimeout: ReturnType<typeof setTimeout> | null = null;
  private readonly activePointers = new Map<number, { x: number; y: number }>();
  private pinchStartDistance = 0;
  private pinchStartScale = 1;
  private panStartX = 0;
  private panStartY = 0;
  private panOriginX = 0;
  private panOriginY = 0;
  private tapStartPoint: { x: number; y: number; time: number; pointerType: string } | null = null;
  private singleTapTimeout: ReturnType<typeof setTimeout> | null = null;
  private tapHintTimeout: ReturnType<typeof setTimeout> | null = null;
  private lastTapTimestamp = 0;
  private lastTapPoint: { x: number; y: number } | null = null;
  private hasShownTapHint = false;
  private suppressVerticalProgress = false;
  private destroyed = false;
  private renderedReadingMode: ReadingMode = 'page';
  private topbarHideTimeout: ReturnType<typeof setTimeout> | null = null;
  private lastScrollY = 0;
  private touchLastY: number | null = null;
  private verticalOverscrollDistance = 0;
  private verticalNextChapterRequested = false;

  protected loading = true;
  protected pageLoading = false;
  protected errorMessage = '';
  protected bookId = '';
  protected book: KomgaBook | null = null;
  protected booksInSeries: KomgaBook[] = [];
  protected currentBookIndex = -1;
  protected pages: KomgaPage[] = [];
  protected currentPageIndex = 0;
  protected currentPageUrl: string | null = null;
  protected currentSecondaryPageUrl: string | null = null;
  protected readingMode: ReadingMode = this.getStoredReadingMode();
  protected zoomScale = 1;
  protected translateX = 0;
  protected translateY = 0;
  protected isPanning = false;
  protected tapHintVisible = false;
  protected isTopbarVisible = true;

  protected get currentPageNumber(): number {
    return this.currentPageIndex + 1;
  }

  protected get totalPages(): number {
    return this.pages.length;
  }

  protected get pageCounterLabel(): string {
    if (!this.totalPages) {
      return '0/0';
    }

    if (this.isSpreadMode) {
      const start = this.currentSpreadStartIndex + 1;
      const end = this.currentSpreadEndIndex + 1;
      return start === end ? `${start}/${this.totalPages}` : `${start}-${end}/${this.totalPages}`;
    }

    return `${this.currentPageNumber}/${this.totalPages}`;
  }

  protected get canGoPrevious(): boolean {
    if (this.isVerticalMode) {
      return false;
    }

    if (this.isSpreadMode) {
      return this.currentSpreadStartIndex > 0 || this.hasPreviousChapter;
    }

    return this.currentPageIndex > 0 || this.hasPreviousChapter;
  }

  protected get canGoNext(): boolean {
    if (this.isVerticalMode) {
      return false;
    }

    if (this.isSpreadMode) {
      return this.currentSpreadEndIndex < this.pages.length - 1 || this.hasNextChapter;
    }

    return this.currentPageIndex < this.pages.length - 1 || this.hasNextChapter;
  }

  protected get backLink(): string[] {
    return this.historyState.seriesId ? ['/series', this.historyState.seriesId] : ['/library'];
  }

  protected get readerTitle(): string {
    return this.book?.name || this.book?.metadata?.title || 'Capitulo';
  }

  protected get isZoomed(): boolean {
    return this.zoomScale > 1.01;
  }

  protected get imageTransform(): string {
    return `translate3d(${this.translateX}px, ${this.translateY}px, 0) scale(${this.zoomScale})`;
  }

  protected get effectiveReadingMode(): ReadingMode {
    if (this.readingMode === 'spread' && !this.canRenderSpreadMode()) {
      return 'page';
    }

    return this.readingMode;
  }

  protected get isVerticalMode(): boolean {
    return this.effectiveReadingMode === 'vertical';
  }

  protected get isPageMode(): boolean {
    return this.effectiveReadingMode === 'page';
  }

  protected get isSpreadMode(): boolean {
    return this.effectiveReadingMode === 'spread';
  }

  protected get currentSpreadStartIndex(): number {
    return this.getSpreadStartIndex(this.currentPageIndex);
  }

  protected get currentSpreadEndIndex(): number {
    if (!this.pages.length) {
      return 0;
    }

    if (this.currentSpreadStartIndex === 0) {
      return 0;
    }

    return Math.min(this.currentSpreadStartIndex + 1, this.pages.length - 1);
  }

  protected get hasSpreadRightPage(): boolean {
    return this.currentSpreadStartIndex > 0 && this.currentSpreadStartIndex + 1 < this.pages.length;
  }

  protected get verticalOverscrollProgress(): number {
    return Math.min(1, this.verticalOverscrollDistance / this.verticalOverscrollThreshold);
  }

  protected get verticalEndHint(): string {
    if (!this.hasNextChapter) {
      return 'Ultimo capitulo disponible';
    }

    if (this.verticalNextChapterRequested) {
      return 'Abriendo siguiente capitulo...';
    }

    if (this.verticalOverscrollProgress >= 1) {
      return 'Un poco mas...';
    }

    return 'Sigue deslizando para el siguiente capitulo';
  }

  protected get modeIcon(): string {
    switch (this.readingMode) {
      case 'vertical':
        return 'list';
      case 'spread':
        return 'spread';
      default:
        return 'book';
    }
  }

  protected get modeLabel(): string {
    switch (this.readingMode) {
      case 'vertical':
        return 'Lectura vertical';
      case 'spread':
        return 'Doble pagina';
      default:
        return 'Pagina unica';
    }
  }

  protected get nextModeAriaLabel(): string {
    switch (this.getNextReadingMode(this.readingMode)) {
      case 'vertical':
        return 'Cambiar a lectura vertical';
      case 'spread':
        return 'Cambiar a doble pagina';
      default:
        return 'Cambiar a pagina unica';
    }
  }

  protected get hasNextChapter(): boolean {
    return this.currentBookIndex >= 0 && this.currentBookIndex < this.booksInSeries.length - 1;
  }

  protected get hasPreviousChapter(): boolean {
    return this.currentBookIndex > 0;
  }

  protected get nextChapter(): KomgaBook | null {
    return this.hasNextChapter ? this.booksInSeries[this.currentBookIndex + 1] : null;
  }

  protected get previousChapter(): KomgaBook | null {
    return this.hasPreviousChapter ? this.booksInSeries[this.currentBookIndex - 1] : null;
  }

  protected get previousStepLabel(): string {
    if (this.isSpreadMode && this.currentSpreadStartIndex > 0) {
      return 'Paginas anteriores';
    }

    if (!this.isSpreadMode && this.currentPageIndex > 0) {
      return 'Pagina anterior';
    }

    return this.hasPreviousChapter ? 'Capitulo anterior' : 'Pagina anterior';
  }

  protected get nextStepLabel(): string {
    if (this.isSpreadMode && this.currentSpreadEndIndex < this.pages.length - 1) {
      return 'Paginas siguientes';
    }

    if (!this.isSpreadMode && this.currentPageIndex < this.pages.length - 1) {
      return 'Pagina siguiente';
    }

    return this.hasNextChapter ? 'Siguiente capitulo' : 'Pagina siguiente';
  }

  ngOnInit(): void {
    this.route.paramMap
      .pipe(
        switchMap((params) => {
          this.bookId = params.get('bookId') ?? '';
          this.historyState =
            typeof window === 'undefined'
              ? ({} as { seriesId?: string })
              : (window.history.state as { seriesId?: string });
          this.loading = true;
          this.pageLoading = false;
          this.errorMessage = '';
          this.resetReaderAssets();

          return forkJoin({
            book: this.api.getBookById(this.bookId),
            pages: this.api.getBookPages(this.bookId)
          });
        }),
        switchMap(({ book, pages }) => {
          const seriesId = this.resolveSeriesId(book);
          return (seriesId
            ? this.api.getBooksBySeries(seriesId).pipe(catchError(() => of([])))
            : of([])).pipe(
            map((books) => ({
              book,
              pages,
              books
            }))
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: ({ book, pages, books }) => {
          this.book = book;
          this.pages = pages;
          this.booksInSeries = books;
          this.currentBookIndex = books.findIndex((candidate) => candidate.id === book.id);
          this.loading = false;

          if (!this.pages.length) {
            this.errorMessage = 'No hemos encontrado paginas para este capitulo.';
            return;
          }

          const savedPage = book.readProgress?.page ?? 1;
          const safePage = Math.min(Math.max(savedPage, 1), this.pages.length);
          this.currentPageIndex = this.normalizePageIndexForMode(safePage - 1);
          this.loadActiveReadingMode();
        },
        error: (error: Error) => {
          this.loading = false;
          this.errorMessage = error.message;
        }
      });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.persistCurrentProgress();
    this.disconnectVerticalObserver();
    this.clearVerticalRestoreTimeout();
    this.clearSingleTapTimeout();
    this.clearTapHintTimeout();
    this.clearPersistProgressTimeout();
    this.clearTopbarHideTimeout();
    this.revokeCurrentPage();
    this.revokeSecondaryPage();
    this.revokeVerticalPages();
  }

  @HostListener('window:keydown', ['$event'])
  protected handleKeyboardNavigation(event: KeyboardEvent): void {
    if (this.loading || this.pageLoading) {
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      this.goBack();
      return;
    }

    if (this.isVerticalMode) {
      return;
    }

    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      this.previousPage();
    }

    if (event.key === 'ArrowRight') {
      event.preventDefault();
      this.nextPage();
    }
  }

  @HostListener('window:resize')
  protected handleResize(): void {
    this.clampTranslate();

    if (this.loading || !this.pages.length || this.readingMode !== 'spread') {
      return;
    }

    if (this.renderedReadingMode !== this.effectiveReadingMode) {
      this.currentPageIndex = this.normalizePageIndexForMode(this.currentPageIndex);
      this.loadActiveReadingMode();
    }
  }

  @HostListener('window:scroll')
  protected handleWindowScroll(): void {
    if (!this.isVerticalMode || typeof window === 'undefined') {
      return;
    }

    const currentScrollY = Math.max(window.scrollY, 0);
    const scrollDelta = currentScrollY - this.lastScrollY;
    this.lastScrollY = currentScrollY;

    if (currentScrollY <= 24) {
      this.setTopbarVisible(true);
    } else if (scrollDelta > 12) {
      this.setTopbarVisible(false);
    } else if (scrollDelta < -10) {
      this.setTopbarVisible(true);
    }
  }

  @HostListener('window:wheel', ['$event'])
  protected handleWindowWheel(event: WheelEvent): void {
    if (!this.isVerticalMode || !this.hasNextChapter || this.verticalNextChapterRequested) {
      return;
    }

    if (!this.isNearReaderBottom()) {
      this.resetVerticalOverscroll();
      return;
    }

    if (event.deltaY > 0) {
      this.pushVerticalOverscroll(event.deltaY);
      return;
    }

    this.resetVerticalOverscroll();
  }

  @HostListener('window:touchstart', ['$event'])
  protected handleWindowTouchStart(event: TouchEvent): void {
    if (!this.isVerticalMode) {
      return;
    }

    this.touchLastY = event.touches[0]?.clientY ?? null;
  }

  @HostListener('window:touchmove', ['$event'])
  protected handleWindowTouchMove(event: TouchEvent): void {
    if (!this.isVerticalMode || !this.hasNextChapter || this.verticalNextChapterRequested) {
      return;
    }

    const currentY = event.touches[0]?.clientY;
    if (typeof currentY !== 'number') {
      return;
    }

    const previousY = this.touchLastY;
    this.touchLastY = currentY;

    if (previousY === null) {
      return;
    }

    if (!this.isNearReaderBottom()) {
      this.resetVerticalOverscroll();
      return;
    }

    const delta = previousY - currentY;
    if (delta > 0) {
      this.pushVerticalOverscroll(delta);
      return;
    }

    this.resetVerticalOverscroll();
  }

  @HostListener('window:touchend')
  protected handleWindowTouchEnd(): void {
    this.touchLastY = null;
  }

  protected changeReadingMode(mode: ReadingMode): void {
    if (this.readingMode === mode) {
      return;
    }

    this.readingMode = mode;

    if (typeof window !== 'undefined') {
      window.localStorage.setItem(this.readingModeStorageKey, mode);
    }

    this.clearPersistProgressTimeout();
    this.currentPageIndex = this.normalizePageIndexForMode(this.currentPageIndex);
    this.loadActiveReadingMode();
  }

  protected cycleReadingMode(): void {
    this.changeReadingMode(this.getNextReadingMode(this.readingMode));
  }

  protected previousPage(): void {
    if (this.isSpreadMode) {
      this.previousSpread();
      return;
    }

    if (this.currentPageIndex <= 0) {
      this.navigateToChapter('previous');
      return;
    }

    this.dismissTapHint();
    this.currentPageIndex -= 1;
    this.resetZoom();
    this.loadCurrentPage();
  }

  protected nextPage(): void {
    if (this.isSpreadMode) {
      this.nextSpread();
      return;
    }

    if (this.currentPageIndex >= this.pages.length - 1) {
      this.navigateToChapter('next');
      return;
    }

    this.dismissTapHint();
    this.currentPageIndex += 1;
    this.resetZoom();
    this.loadCurrentPage();
  }

  protected previousPageByTap(): void {
    if (this.pageLoading || this.loading || this.isVerticalMode) {
      return;
    }

    this.previousPage();
  }

  protected nextPageByTap(): void {
    if (this.pageLoading || this.loading || this.isVerticalMode) {
      return;
    }

    this.nextPage();
  }

  protected goBack(): void {
    this.persistCurrentProgress();
    void this.router.navigate(this.backLink);
  }

  protected goToNextChapter(): void {
    this.navigateToChapter('next');
  }

  protected goToPreviousChapter(): void {
    this.navigateToChapter('previous');
  }

  protected retryReader(): void {
    if (!this.bookId) {
      return;
    }

    this.errorMessage = '';
    this.loadActiveReadingMode();
  }

  protected openSeriesView(): void {
    void this.router.navigate(this.backLink);
  }

  protected revealReaderChrome(): void {
    this.revealTopbarTemporarily();
  }

  protected resetZoom(): void {
    this.zoomScale = 1;
    this.translateX = 0;
    this.translateY = 0;
    this.isPanning = false;
    this.activePointers.clear();
    this.tapStartPoint = null;
    this.clearSingleTapTimeout();
  }

  protected handleViewportPointerDown(event: PointerEvent): void {
    this.revealTopbarTemporarily();

    if (!this.currentPageUrl || this.loading || this.pageLoading || this.isVerticalMode || this.isSpreadMode) {
      return;
    }

    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    this.activePointers.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY
    });
    this.dismissTapHint();

    if (this.activePointers.size === 1) {
      this.tapStartPoint = {
        x: event.clientX,
        y: event.clientY,
        time: Date.now(),
        pointerType: event.pointerType
      };

      if (this.isZoomed) {
        this.isPanning = true;
        this.panStartX = event.clientX;
        this.panStartY = event.clientY;
        this.panOriginX = this.translateX;
        this.panOriginY = this.translateY;
      }
    } else if (this.activePointers.size === 2) {
      this.clearSingleTapTimeout();
      this.isPanning = false;
      this.pinchStartDistance = this.getPointerDistance();
      this.pinchStartScale = this.zoomScale;
    }

    if (event.pointerType !== 'mouse' || this.isZoomed) {
      event.preventDefault();
    }
  }

  protected handleViewportPointerMove(event: PointerEvent): void {
    if (!this.activePointers.has(event.pointerId) || this.isVerticalMode || this.isSpreadMode) {
      return;
    }

    this.activePointers.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY
    });

    if (this.activePointers.size >= 2) {
      const distance = this.getPointerDistance();
      if (!distance || !this.pinchStartDistance) {
        return;
      }

      this.zoomScale = this.clampZoom(this.pinchStartScale * (distance / this.pinchStartDistance));
      if (this.zoomScale <= 1) {
        this.translateX = 0;
        this.translateY = 0;
      }
      this.clampTranslate();
      this.tapStartPoint = null;
      event.preventDefault();
      return;
    }

    if (!this.isZoomed || !this.isPanning) {
      return;
    }

    this.translateX = this.panOriginX + (event.clientX - this.panStartX);
    this.translateY = this.panOriginY + (event.clientY - this.panStartY);
    this.clampTranslate();

    if (this.tapStartPoint && this.getPointDistance(this.tapStartPoint, { x: event.clientX, y: event.clientY }) > 10) {
      this.tapStartPoint = null;
    }

    event.preventDefault();
  }

  protected handleViewportPointerUp(event: PointerEvent): void {
    if (!this.activePointers.has(event.pointerId) || this.isVerticalMode || this.isSpreadMode) {
      return;
    }

    const tapPoint = this.tapStartPoint;
    const wasSinglePointer = this.activePointers.size === 1;
    this.activePointers.delete(event.pointerId);
    this.isPanning = false;

    if (!tapPoint || !wasSinglePointer || this.pageLoading || this.loading) {
      return;
    }

    const elapsed = Date.now() - tapPoint.time;
    const movedDistance = this.getPointDistance(tapPoint, { x: event.clientX, y: event.clientY });

    if (elapsed > 250 || movedDistance > 12) {
      return;
    }

    if (tapPoint.pointerType === 'touch') {
      const isDoubleTap =
        Date.now() - this.lastTapTimestamp < 280 &&
        this.lastTapPoint &&
        this.getPointDistance(this.lastTapPoint, { x: event.clientX, y: event.clientY }) < 24;

      if (isDoubleTap) {
        this.clearSingleTapTimeout();
        this.lastTapTimestamp = 0;
        this.lastTapPoint = null;
        this.toggleZoom(event.clientX, event.clientY);
        return;
      }

      this.lastTapTimestamp = Date.now();
      this.lastTapPoint = { x: event.clientX, y: event.clientY };
      this.clearSingleTapTimeout();
      this.singleTapTimeout = setTimeout(() => {
        if (!this.isZoomed) {
          this.handleTapNavigation(event.clientX);
        }
        this.singleTapTimeout = null;
      }, 220);
      return;
    }

    if (!this.isZoomed) {
      this.handleTapNavigation(event.clientX);
    }
  }

  protected handleViewportPointerCancel(event: PointerEvent): void {
    this.activePointers.delete(event.pointerId);
    this.isPanning = false;
    this.tapStartPoint = null;
    this.clearSingleTapTimeout();
  }

  protected handleImageDoubleClick(event: MouseEvent): void {
    if (this.loading || this.pageLoading || this.isVerticalMode || this.isSpreadMode) {
      return;
    }

    this.toggleZoom(event.clientX, event.clientY);
  }

  protected handleReaderMouseMove(): void {
    if (this.isVerticalMode) {
      return;
    }

    this.revealTopbarTemporarily();
  }

  protected verticalPageUrl(pageNumber: number): string | null {
    return this.verticalPageObjectUrls.get(pageNumber) ?? null;
  }

  protected isVerticalPageLoading(pageNumber: number): boolean {
    return this.verticalPageLoading.has(pageNumber);
  }

  private loadActiveReadingMode(): void {
    this.renderedReadingMode = this.effectiveReadingMode;
    this.setTopbarVisible(true);
    this.resetVerticalOverscroll();
    this.lastScrollY = typeof window === 'undefined' ? 0 : window.scrollY;

    if (this.isVerticalMode) {
      this.prepareVerticalMode();
      return;
    }

    this.disconnectVerticalObserver();
    this.clearVerticalRestoreTimeout();
    this.resetZoom();

    if (this.isSpreadMode) {
      this.loadCurrentSpread();
      return;
    }

    this.loadCurrentPage();
  }

  private loadCurrentPage(): void {
    const page = this.pages[this.currentPageIndex];
    if (!page) {
      return;
    }

    this.pageLoading = true;
    this.errorMessage = '';
    this.disconnectVerticalObserver();
    this.clearVerticalRestoreTimeout();
    this.resetZoom();
    this.revokeSecondaryPage();
    this.currentSecondaryPageUrl = null;

    this.api
      .getBookPageImage(this.bookId, page.number)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (blob) => {
          this.pageLoading = false;
          this.revokeCurrentPage();
          this.currentPageObjectUrl = URL.createObjectURL(blob);
          this.currentPageUrl = this.currentPageObjectUrl;
          this.persistCurrentProgress();
          this.maybeShowTapHint();
          this.scheduleTopbarHide();
        },
        error: (error: Error) => {
          this.pageLoading = false;
          this.errorMessage = error.message;
        }
      });
  }

  private loadCurrentSpread(): void {
    const spreadStartIndex = this.getSpreadStartIndex(this.currentPageIndex);
    const leftPage = this.pages[spreadStartIndex];
    const rightPage =
      spreadStartIndex > 0 && spreadStartIndex + 1 < this.pages.length
        ? this.pages[spreadStartIndex + 1]
        : null;

    if (!leftPage) {
      return;
    }

    this.currentPageIndex = spreadStartIndex;
    this.pageLoading = true;
    this.errorMessage = '';
    this.disconnectVerticalObserver();
    this.clearVerticalRestoreTimeout();
    this.resetZoom();

    forkJoin({
      left: this.api.getBookPageImage(this.bookId, leftPage.number),
      right: rightPage ? this.api.getBookPageImage(this.bookId, rightPage.number) : of(null)
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ left, right }) => {
          this.pageLoading = false;
          this.revokeCurrentPage();
          this.revokeSecondaryPage();
          this.currentPageObjectUrl = URL.createObjectURL(left);
          this.currentPageUrl = this.currentPageObjectUrl;
          this.currentSecondaryPageUrl = right ? URL.createObjectURL(right) : null;
          this.secondaryPageObjectUrl = this.currentSecondaryPageUrl;
          this.persistCurrentProgress();
          this.scheduleTopbarHide();
        },
        error: (error: Error) => {
          this.pageLoading = false;
          this.errorMessage = error.message;
        }
      });
  }

  private prepareVerticalMode(): void {
    this.revokeCurrentPage();
    this.revokeSecondaryPage();
    this.currentPageUrl = null;
    this.currentSecondaryPageUrl = null;
    this.pageLoading = false;
    this.errorMessage = '';
    this.resetZoom();
    this.disconnectVerticalObserver();
    this.clearVerticalRestoreTimeout();
    this.suppressVerticalProgress = true;

    this.preloadVerticalPagesAround(this.currentPageIndex);
    this.restoreVerticalPosition();
  }

  private ensureVerticalPageLoaded(pageIndex: number): void {
    const page = this.pages[pageIndex];
    if (!page || this.verticalPageObjectUrls.has(page.number) || this.verticalPageLoading.has(page.number)) {
      return;
    }

    this.verticalPageLoading.add(page.number);

    this.api
      .getBookPageImage(this.bookId, page.number)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError(() => {
          this.verticalPageLoading.delete(page.number);
          return EMPTY;
        })
      )
      .subscribe((blob) => {
        this.verticalPageLoading.delete(page.number);
        const objectUrl = URL.createObjectURL(blob);
        this.verticalPageObjectUrls.set(page.number, objectUrl);
      });
  }

  private setupVerticalObserver(): void {
    if (typeof window === 'undefined' || !this.isVerticalMode) {
      return;
    }

    this.disconnectVerticalObserver();

    this.pageVisibilityObserver = new IntersectionObserver(
      (entries) => {
        let nextVisiblePage = -1;
        let highestRatio = 0;

        entries.forEach((entry) => {
          const pageIndex = Number((entry.target as HTMLElement).dataset['pageIndex'] ?? '-1');
          if (!Number.isFinite(pageIndex) || pageIndex < 0) {
            return;
          }

          if (entry.isIntersecting && entry.intersectionRatio >= highestRatio) {
            nextVisiblePage = pageIndex;
            highestRatio = entry.intersectionRatio;
          }
        });

        if (nextVisiblePage >= 0) {
          this.handleVisiblePageChanged(nextVisiblePage);
        }
      },
      {
        root: null,
        threshold: [0.35, 0.6, 0.9],
        rootMargin: '0px 0px -20% 0px'
      }
    );

    this.verticalPageItems?.forEach((itemRef, index) => {
      itemRef.nativeElement.dataset['pageIndex'] = String(index);
      this.pageVisibilityObserver?.observe(itemRef.nativeElement);
    });
  }

  private handleVisiblePageChanged(pageIndex: number): void {
    this.preloadVerticalPagesAround(pageIndex);

    if (pageIndex === this.currentPageIndex) {
      return;
    }

    this.currentPageIndex = pageIndex;

    if (this.suppressVerticalProgress) {
      return;
    }

    this.scheduleProgressPersistence();
  }

  private scheduleProgressPersistence(): void {
    this.clearPersistProgressTimeout();
    this.persistProgressTimeout = setTimeout(() => {
      this.persistCurrentProgress();
      this.persistProgressTimeout = null;
    }, 450);
  }

  private persistCurrentProgress(): void {
    const progressIndex = this.getProgressPageIndex();
    const page = this.pages[progressIndex];
    if (!page || !this.bookId) {
      return;
    }

    this.api
      .markBookProgress(this.bookId, progressIndex + 1, this.getLastVisiblePageIndex() === this.pages.length - 1)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError(() => EMPTY)
      )
      .subscribe();
  }

  private navigateToChapter(direction: ChapterDirection): void {
    const targetBook = direction === 'next' ? this.nextChapter : this.previousChapter;
    if (!targetBook || this.verticalNextChapterRequested) {
      return;
    }

    this.verticalNextChapterRequested = true;
    this.setTopbarVisible(true);
    this.clearTopbarHideTimeout();
    this.persistCurrentProgress();

    void this.router.navigate(['/reader', targetBook.id], {
      state: this.historyState.seriesId ? { seriesId: this.historyState.seriesId } : undefined
    });
  }

  private resolveSeriesId(book: KomgaBook): string {
    return this.historyState.seriesId || book.seriesId || '';
  }

  private resetReaderAssets(): void {
    this.disconnectVerticalObserver();
    this.clearPersistProgressTimeout();
    this.clearVerticalRestoreTimeout();
    this.clearSingleTapTimeout();
    this.clearTapHintTimeout();
    this.revokeCurrentPage();
    this.revokeSecondaryPage();
    this.revokeVerticalPages();
    this.currentPageUrl = null;
    this.currentSecondaryPageUrl = null;
    this.book = null;
    this.booksInSeries = [];
    this.currentBookIndex = -1;
    this.pages = [];
    this.tapHintVisible = false;
    this.suppressVerticalProgress = false;
    this.verticalNextChapterRequested = false;
    this.verticalOverscrollDistance = 0;
    this.resetZoom();
  }

  private revokeCurrentPage(): void {
    if (this.currentPageObjectUrl) {
      URL.revokeObjectURL(this.currentPageObjectUrl);
      this.currentPageObjectUrl = null;
    }
  }

  private revokeSecondaryPage(): void {
    if (this.secondaryPageObjectUrl) {
      URL.revokeObjectURL(this.secondaryPageObjectUrl);
      this.secondaryPageObjectUrl = null;
    }
  }

  private revokeVerticalPages(): void {
    this.verticalPageObjectUrls.forEach((url) => URL.revokeObjectURL(url));
    this.verticalPageObjectUrls.clear();
    this.verticalPageLoading.clear();
  }

  private toggleZoom(clientX?: number, clientY?: number): void {
    this.dismissTapHint();

    if (this.isZoomed) {
      this.resetZoom();
      return;
    }

    this.zoomScale = 2;
    this.translateX = 0;
    this.translateY = 0;

    if (typeof clientX === 'number' && typeof clientY === 'number') {
      const viewport = this.pageViewport?.nativeElement;
      if (viewport) {
        const rect = viewport.getBoundingClientRect();
        const offsetX = clientX - (rect.left + rect.width / 2);
        const offsetY = clientY - (rect.top + rect.height / 2);
        this.translateX = -offsetX * 0.6;
        this.translateY = -offsetY * 0.6;
      }
    }

    this.clampTranslate();
  }

  private clampZoom(value: number): number {
    return Math.min(3, Math.max(1, value));
  }

  private clampTranslate(): void {
    if (!this.isZoomed) {
      this.translateX = 0;
      this.translateY = 0;
      return;
    }

    const viewport = this.pageViewport?.nativeElement;
    const image = this.pageImage?.nativeElement;
    if (!viewport || !image) {
      return;
    }

    const maxX = Math.max(0, (image.offsetWidth * this.zoomScale - viewport.clientWidth) / 2);
    const maxY = Math.max(0, (image.offsetHeight * this.zoomScale - viewport.clientHeight) / 2);

    this.translateX = Math.min(maxX, Math.max(-maxX, this.translateX));
    this.translateY = Math.min(maxY, Math.max(-maxY, this.translateY));
  }

  private getPointerDistance(): number {
    const [first, second] = [...this.activePointers.values()];
    if (!first || !second) {
      return 0;
    }

    return this.getPointDistance(first, second);
  }

  private getPointDistance(first: { x: number; y: number }, second: { x: number; y: number }): number {
    return Math.hypot(first.x - second.x, first.y - second.y);
  }

  private handleTapNavigation(clientX: number): void {
    if (this.isZoomed || this.isVerticalMode || this.isSpreadMode) {
      return;
    }

    const viewport = this.pageViewport?.nativeElement;
    if (!viewport) {
      return;
    }

    const rect = viewport.getBoundingClientRect();
    if (clientX < rect.left + rect.width / 2) {
      this.previousPageByTap();
      return;
    }

    this.nextPageByTap();
  }

  private getStoredReadingMode(): ReadingMode {
    if (typeof window === 'undefined') {
      return 'page';
    }

    const storedMode = window.localStorage.getItem(this.readingModeStorageKey);
    if (storedMode === 'page' || storedMode === 'vertical' || storedMode === 'spread') {
      return storedMode;
    }

    if (storedMode !== null) {
      window.localStorage.removeItem(this.readingModeStorageKey);
    }

    return window.matchMedia('(max-width: 859px)').matches ? 'vertical' : 'page';
  }

  private scrollToVerticalPage(pageIndex: number, smooth = false): void {
    const target = this.verticalPageItems?.get(pageIndex)?.nativeElement;
    if (!target) {
      return;
    }

    target.scrollIntoView({
      behavior: smooth ? 'smooth' : 'auto',
      block: 'start'
    });
  }

  private disconnectVerticalObserver(): void {
    this.pageVisibilityObserver?.disconnect();
    this.pageVisibilityObserver = null;
  }

  private clearPersistProgressTimeout(): void {
    if (this.persistProgressTimeout) {
      clearTimeout(this.persistProgressTimeout);
      this.persistProgressTimeout = null;
    }
  }

  private restoreVerticalPosition(attempt = 0): void {
    if (this.destroyed || !this.isVerticalMode) {
      return;
    }

    const tryRestore = (): void => {
      const target = this.verticalPageItems?.get(this.currentPageIndex)?.nativeElement;
      if (!target) {
        if (attempt >= 10) {
          this.suppressVerticalProgress = false;
          return;
        }

        this.verticalRestoreTimeout = setTimeout(() => this.restoreVerticalPosition(attempt + 1), 60);
        return;
      }

      this.setupVerticalObserver();
      this.scrollToVerticalPage(this.currentPageIndex, false);
      this.verticalRestoreTimeout = setTimeout(() => {
        if (this.destroyed || !this.isVerticalMode) {
          return;
        }

        this.scrollToVerticalPage(this.currentPageIndex, false);
        this.suppressVerticalProgress = false;
      }, 180);
    };

    if (typeof window === 'undefined') {
      tryRestore();
      return;
    }

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        tryRestore();
      });
    });
  }

  private preloadVerticalPagesAround(pageIndex: number): void {
    this.ensureVerticalPageLoaded(pageIndex - 1);
    this.ensureVerticalPageLoaded(pageIndex);
    this.ensureVerticalPageLoaded(pageIndex + 1);
  }

  private clearVerticalRestoreTimeout(): void {
    if (this.verticalRestoreTimeout) {
      clearTimeout(this.verticalRestoreTimeout);
      this.verticalRestoreTimeout = null;
    }
  }

  private clearSingleTapTimeout(): void {
    if (this.singleTapTimeout) {
      clearTimeout(this.singleTapTimeout);
      this.singleTapTimeout = null;
    }
  }

  private maybeShowTapHint(): void {
    if (this.hasShownTapHint || typeof window === 'undefined' || this.isVerticalMode || this.isSpreadMode) {
      return;
    }

    if (!window.matchMedia('(max-width: 859px)').matches) {
      return;
    }

    this.hasShownTapHint = true;
    this.tapHintVisible = true;
    this.clearTapHintTimeout();
    this.tapHintTimeout = setTimeout(() => {
      this.tapHintVisible = false;
      this.tapHintTimeout = null;
    }, 3200);
  }

  private dismissTapHint(): void {
    this.tapHintVisible = false;
    this.clearTapHintTimeout();
  }

  private clearTapHintTimeout(): void {
    if (this.tapHintTimeout) {
      clearTimeout(this.tapHintTimeout);
      this.tapHintTimeout = null;
    }
  }

  private getNextReadingMode(mode: ReadingMode): ReadingMode {
    switch (mode) {
      case 'vertical':
        return 'page';
      case 'page':
        return 'spread';
      default:
        return 'vertical';
    }
  }

  private normalizePageIndexForMode(pageIndex: number): number {
    if (this.effectiveReadingMode !== 'spread') {
      return pageIndex;
    }

    return this.getSpreadStartIndex(pageIndex);
  }

  private getSpreadStartIndex(pageIndex: number): number {
    if (pageIndex <= 0) {
      return 0;
    }

    return Math.floor((pageIndex - 1) / 2) * 2 + 1;
  }

  private getLastVisiblePageIndex(): number {
    return this.isSpreadMode ? this.currentSpreadEndIndex : this.currentPageIndex;
  }

  private getProgressPageIndex(): number {
    return this.isSpreadMode ? this.currentSpreadStartIndex : this.currentPageIndex;
  }

  private previousSpread(): void {
    const spreadStartIndex = this.currentSpreadStartIndex;
    if (spreadStartIndex <= 0) {
      this.navigateToChapter('previous');
      return;
    }

    this.dismissTapHint();
    this.currentPageIndex = spreadStartIndex <= 1 ? 0 : Math.max(1, spreadStartIndex - 2);
    this.loadCurrentSpread();
  }

  private nextSpread(): void {
    const spreadStartIndex = this.currentSpreadStartIndex;
    const nextSpreadStart = spreadStartIndex === 0 ? 1 : spreadStartIndex + 2;

    if (nextSpreadStart >= this.pages.length) {
      this.navigateToChapter('next');
      return;
    }

    this.dismissTapHint();
    this.currentPageIndex = nextSpreadStart;
    this.loadCurrentSpread();
  }

  private canRenderSpreadMode(): boolean {
    if (typeof window === 'undefined') {
      return true;
    }

    return window.innerWidth >= this.spreadMinWidth;
  }

  private scheduleTopbarHide(): void {
    this.clearTopbarHideTimeout();

    if (this.isVerticalMode || this.loading || this.pageLoading || typeof window === 'undefined') {
      return;
    }

    this.topbarHideTimeout = setTimeout(() => {
      this.isTopbarVisible = false;
      this.topbarHideTimeout = null;
    }, this.topbarAutoHideDelayMs);
  }

  private revealTopbarTemporarily(): void {
    this.setTopbarVisible(true);

    if (!this.isVerticalMode) {
      this.scheduleTopbarHide();
    }
  }

  private setTopbarVisible(visible: boolean): void {
    this.isTopbarVisible = visible;
  }

  private clearTopbarHideTimeout(): void {
    if (this.topbarHideTimeout) {
      clearTimeout(this.topbarHideTimeout);
      this.topbarHideTimeout = null;
    }
  }

  private isNearReaderBottom(): boolean {
    if (typeof window === 'undefined') {
      return false;
    }

    const doc = document.documentElement;
    return window.innerHeight + window.scrollY >= doc.scrollHeight - 28;
  }

  private pushVerticalOverscroll(amount: number): void {
    if (this.verticalNextChapterRequested) {
      return;
    }

    this.verticalOverscrollDistance = Math.min(
      this.verticalOverscrollThreshold,
      this.verticalOverscrollDistance + amount
    );

    if (this.verticalOverscrollDistance >= this.verticalOverscrollThreshold) {
      this.navigateToChapter('next');
    }
  }

  private resetVerticalOverscroll(): void {
    if (this.verticalNextChapterRequested) {
      return;
    }

    this.verticalOverscrollDistance = 0;
  }
}
