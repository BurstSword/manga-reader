import { CommonModule } from '@angular/common';
import { Component, DestroyRef, ElementRef, Input, OnDestroy, OnInit, ViewChild, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom, of } from 'rxjs';
import { catchError, finalize, map, switchMap } from 'rxjs/operators';
import { KomgaBook } from '../../core/models/komga-book.model';
import { SuwayomiChapter } from '../../core/models/suwayomi-chapter.model';
import { SuwayomiManga } from '../../core/models/suwayomi-manga.model';
import { SuwayomiSource } from '../../core/models/suwayomi-source.model';
import { DownloadActivityService } from '../../core/services/download-activity.service';
import { KomgaApiService } from '../../core/services/komga-api.service';
import { SuwayomiApiService } from '../../core/services/suwayomi-api.service';
import { AppDialogComponent } from '../../shared/components/app-dialog/app-dialog.component';
import { AppIconComponent } from '../../shared/components/app-icon/app-icon.component';
import { EmptyStateComponent } from '../../shared/components/empty-state/empty-state.component';
import { LoadingStateComponent } from '../../shared/components/loading-state/loading-state.component';

interface RawSearchMatch {
  manga: SuwayomiManga;
  source: SuwayomiSource;
  queryUsed: string;
}

interface MangaSearchCandidate {
  manga: SuwayomiManga;
  source: SuwayomiSource;
  queryUsed: string;
  chapters: SuwayomiChapter[];
  chapterCount: number;
  score: number;
  isPartial: boolean;
}

interface SearchResultWithChapters extends MangaSearchCandidate {
  sourceName: string;
  thumbnailObjectUrl?: string;
  isLoadingThumbnail?: boolean;
  thumbnailFailed?: boolean;
}

interface SearchStatusState {
  title: string;
  detail?: string;
  tone: 'info' | 'success' | 'error';
}

type DownloadActionKind = 'sample' | 'all' | 'pending' | 'range' | 'single';

interface PendingDownloadRequest {
  chapters: SuwayomiChapter[];
  actionLabel: string;
  actionKind: DownloadActionKind;
  closeRangeDialogOnSuccess?: boolean;
}

interface SeriesSearchRelation {
  komgaSeriesId: string;
  mangaId: number;
  mangaTitle: string;
  sourceId: string;
  updatedAt: string;
}

@Component({
  selector: 'app-search-download',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink, LoadingStateComponent, EmptyStateComponent, AppDialogComponent, AppIconComponent],
  templateUrl: './search-download.component.html',
  styleUrl: './search-download.component.css'
})
export class SearchDownloadComponent implements OnInit, OnDestroy {
  @Input() embedded = false;
  @Input() initialSeriesId = '';
  @Input() initialSeriesTitle = '';

  @ViewChild('chaptersPanel') private chaptersPanel?: ElementRef<HTMLElement>;
  @ViewChild('chaptersHeading') private chaptersHeading?: ElementRef<HTMLElement>;

  private readonly formBuilder = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly suwayomiApi = inject(SuwayomiApiService);
  private readonly komgaApi = inject(KomgaApiService);
  private readonly downloadActivityService = inject(DownloadActivityService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly preferredLanguages = ['en'];
  private readonly preferredSourceNames = ['weeb central', 'kagane'];
  private readonly maxSourcesToSearch = 8;
  private readonly maxSearchPagesPerSource = 3;
  private readonly maxCollectedRawResults = 24;
  private readonly maxRawResultsToEvaluate = 12;
  private readonly maxFinalResults = 10;
  private readonly primaryDownloadPreviewCount = 10;
  private readonly largeDownloadThreshold = 50;
  private readonly initialVisibleChapterCount = 50;
  private readonly visibleChapterStep = 50;
  private readonly sourceStorageKey = 'manga-reader.search-source-id';
  private readonly seriesRelationStorageKey = 'manga-reader.series-search-relations';
  private readonly suspiciousSeriesTerms = [
    'anthology',
    'gaiden',
    'spin off',
    'spinoff',
    'special',
    'one shot',
    'oneshot',
    'sequel',
    'prequel',
    'side story',
    'official anthology',
    'fanbook'
  ];
  private readonly thumbnailUrls = new Map<number, string>();
  private readonly sentDownloadChapterIds = new Set<number>();
  private readonly komgaChapterTitleKeys = new Set<string>();
  private readonly komgaChapterNumberKeys = new Set<string>();
  private pendingChapters: SuwayomiChapter[] = [];
  private pendingAutoSearchQuery = '';
  private shouldInitialAutoSearch = false;
  private currentSeriesId = '';
  private currentSeriesTitle = '';
  private hasHandledInitialAutoSearch = false;
  private compareAgainstKomgaLibrary = false;

  protected sourcesLoading = true;
  protected sources: SuwayomiSource[] = [];
  protected searchableSources: SuwayomiSource[] = [];
  protected sourcesError = '';
  protected searchLoading = false;
  protected searchPhase = '';
  protected searchError = '';
  protected hasSearched = false;
  protected onlyPartialResults = false;
  protected searchResults: SearchResultWithChapters[] = [];
  protected selectedResult: SearchResultWithChapters | null = null;
  protected chapterLoading = false;
  protected chapterError = '';
  protected downloadMessage = '';
  protected downloadHint = '';
  protected downloadError = '';
  protected rangeError = '';
  protected downloadingChapterId = 0;
  protected bulkDownloadLoading = false;
  protected viewingMangaId = 0;
  protected statusPanel: SearchStatusState | null = null;
  protected rangeDialogOpen = false;
  protected largeDownloadDialogOpen = false;
  protected pendingDownloadRequest: PendingDownloadRequest | null = null;
  protected visibleChapters: SuwayomiChapter[] = [];
  protected visibleChapterCount = 0;
  protected hasMoreVisibleChapters = false;
  protected visibleChaptersSummary = '';
  protected totalChapterCountValue = 0;
  protected downloadedChapterCountValue = 0;
  protected libraryChapterCountValue = 0;
  protected pendingChapterCountValue = 0;
  protected sentChapterCountValue = 0;
  protected launchedFromSeries = false;
  protected launchedSeriesTitle = '';
  protected strictSeriesSearchActive = false;
  protected strictSearchNoMatch = false;

  protected get embeddedMode(): boolean {
    return this.embedded;
  }

  protected readonly searchForm = this.formBuilder.nonNullable.group({
    searchTerm: ['', Validators.required]
  });
  protected readonly rangeForm = this.formBuilder.nonNullable.group({
    fromChapter: [''],
    toChapter: ['']
  });

  ngOnInit(): void {
    this.initializeLaunchContext();
    this.loadSources();
  }

  ngOnDestroy(): void {
    this.clearThumbnailObjectUrls();
  }

  protected submitSearch(): void {
    if (this.searchForm.invalid || this.searchLoading) {
      this.searchForm.markAllAsTouched();
      return;
    }

    this.hasHandledInitialAutoSearch = true;
    this.strictSearchNoMatch = false;
    void this.performSmartSearch(this.searchForm.getRawValue().searchTerm);
  }

  protected searchManuallyFromSeriesContext(): void {
    if (this.searchLoading) {
      return;
    }

    if (this.embeddedMode) {
      this.openManualSearchPage();
      return;
    }

    this.strictSeriesSearchActive = false;
    this.strictSearchNoMatch = false;
    this.hasHandledInitialAutoSearch = true;
    void this.performSmartSearch(this.searchForm.getRawValue().searchTerm);
  }

  protected leaveSeriesDownloadSearch(): void {
    if (this.currentSeriesId) {
      void this.router.navigate(['/series', this.currentSeriesId]);
      return;
    }

    void this.router.navigate(['/library']);
  }

  protected viewChapters(result: SearchResultWithChapters): void {
    this.chapterError = '';
    this.downloadMessage = '';
    this.downloadHint = '';
    this.downloadError = '';
    this.rangeError = '';
    this.viewingMangaId = result.manga.id;
    this.prepareLibraryComparison(result.manga.title);

    const cachedChapters = this.getSortedChapters(result.chapters);
    this.selectedResult = {
      ...result,
      chapters: cachedChapters
    };
    this.applySelectedChapterState(cachedChapters);

    if (cachedChapters.length) {
      this.chapterLoading = false;
      this.persistSeriesRelation(result.manga);
      this.setStatusPanel(
        'info',
        `Has seleccionado ${result.manga.title}`,
        `${cachedChapters.length} capitulos disponibles para descargar.`
      );
      this.resetRangeForm(cachedChapters);
      this.scrollToChaptersPanel(true);
      this.syncSelectedMangaInLibrary(result.manga.id);
      this.viewingMangaId = 0;
      return;
    }

    this.chapterLoading = true;
    this.setStatusPanel('info', `Cargando capitulos de ${result.manga.title}...`);
    this.scrollToChaptersPanel();

    this.suwayomiApi
      .addMangaToLibrary(result.manga.id)
      .pipe(
        switchMap((savedManga) =>
          this.suwayomiApi.fetchChapters(result.manga.id).pipe(
            map((chapters) => ({
              savedManga,
              chapters: this.getSortedChapters(chapters)
            }))
          )
        ),
        finalize(() => {
          this.chapterLoading = false;
          this.viewingMangaId = 0;
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: ({ savedManga, chapters }) => {
          this.persistSeriesRelation(savedManga);
          this.updateSelectedManga(savedManga, chapters);
          this.applySelectedChapterState(chapters);
          this.setStatusPanel(
            'info',
            `Has seleccionado ${savedManga.title}`,
            chapters.length
              ? `${chapters.length} capitulos disponibles para descargar.`
              : 'No hay capitulos disponibles para esta serie.'
          );
          this.resetRangeForm(chapters);
          this.scrollToChaptersPanel(true);
        },
        error: (error: Error) => {
          console.error('No se pudieron cargar los capitulos seleccionados', error);
          this.chapterError = 'No se pudieron cargar los capitulos.';
          this.setStatusPanel('error', 'No se pudieron cargar los capitulos.', 'Prueba con otra serie o vuelve a intentarlo.');
        }
      });
  }

  protected downloadChapter(chapter: SuwayomiChapter): void {
    this.sendChapterDownloads([chapter], 'Descargar capitulo', 'single');
  }

  protected downloadRemainingChapters(): void {
    if (!this.selectedResult || !this.pendingChapters.length) {
      return;
    }

    this.sendChapterDownloads(this.pendingChapters, 'Descargar pendientes', 'pending');
  }

  protected downloadFirstChapters(count: number): void {
    if (!this.selectedResult) {
      return;
    }

    this.sendChapterDownloads(this.getFirstPendingChapterCandidates(count), `Descargar primeros ${count}`, 'sample');
  }

  protected downloadAllChapters(): void {
    if (!this.selectedResult) {
      return;
    }

    this.sendChapterDownloads(this.selectedResult.chapters, 'Descargar todo', 'all');
  }

  protected downloadRange(): void {
    if (!this.selectedResult) {
      return;
    }

    this.rangeError = '';
    this.downloadError = '';

    const fromValue = this.parseChapterInput(this.rangeForm.getRawValue().fromChapter);
    const toValue = this.parseChapterInput(this.rangeForm.getRawValue().toChapter);

    if (fromValue === null || toValue === null) {
      this.rangeError = 'Introduce un rango valido.';
      this.setStatusPanel('error', 'Rango no valido.', 'Escribe desde que capitulo hasta cual quieres descargar.');
      return;
    }

    if (fromValue > toValue) {
      this.rangeError = 'El capitulo inicial no puede ser mayor que el final.';
      this.setStatusPanel('error', 'Rango no valido.', 'El capitulo inicial no puede ser mayor que el final.');
      return;
    }

    const rangeCandidates = this.getChaptersInRange(fromValue, toValue);

    if (!rangeCandidates.length) {
      this.rangeError = 'No hay capitulos disponibles en ese rango.';
      this.setStatusPanel('info', 'No hay capitulos disponibles en ese rango.', 'Prueba con otro tramo.');
      return;
    }

    this.sendChapterDownloads(rangeCandidates, `Descargar rango ${fromValue}-${toValue}`, 'range', true);
  }

  protected retrySources(): void {
    this.loadSources();
  }

  protected openRangeDialog(): void {
    this.rangeError = '';
    this.rangeDialogOpen = true;
  }

  protected closeRangeDialog(): void {
    if (this.bulkDownloadLoading) {
      return;
    }

    this.rangeDialogOpen = false;
  }

  protected closeLargeDownloadDialog(): void {
    if (this.bulkDownloadLoading) {
      return;
    }

    this.largeDownloadDialogOpen = false;
    this.pendingDownloadRequest = null;
  }

  protected confirmLargeDownload(): void {
    if (!this.pendingDownloadRequest) {
      return;
    }

    const request = this.pendingDownloadRequest;
    this.largeDownloadDialogOpen = false;
    this.pendingDownloadRequest = null;
    this.executeDownloadRequest(request.chapters, request.actionLabel, request.actionKind, request.closeRangeDialogOnSuccess);
  }

  protected hasUndownloadedChapters(): boolean {
    return this.pendingChapterCountValue > 0;
  }

  protected isNewSelectionForDownload(): boolean {
    return this.downloadedChapterCountValue === 0 && this.sentChapterCountValue === 0 && this.pendingChapterCountValue > 0;
  }

  protected canDownloadAllChapters(): boolean {
    return !this.bulkDownloadLoading && !this.chapterLoading && this.pendingChapterCountValue > 0;
  }

  protected totalChapterCount(): number {
    return this.totalChapterCountValue;
  }

  protected downloadedChapterCount(): number {
    return this.downloadedChapterCountValue;
  }

  protected pendingChapterCount(): number {
    return this.pendingChapterCountValue;
  }

  protected sentChapterCount(): number {
    return this.sentChapterCountValue;
  }

  protected libraryChapterCount(): number {
    return this.libraryChapterCountValue;
  }

  protected selectedAvailabilitySummary(): string {
    const parts = [`${this.totalChapterCountValue} capitulos disponibles`];

    if (this.libraryChapterCountValue) {
      parts.push(`${this.libraryChapterCountValue} ya en tu biblioteca`);
    }

    if (this.downloadedChapterCountValue) {
      parts.push(`${this.downloadedChapterCountValue} descargados`);
    }

    if (this.pendingChapterCountValue) {
      parts.push(`${this.pendingChapterCountValue} pendientes`);
    }

    return parts.join(' · ');
  }

  protected chapterStatusLabel(chapter: SuwayomiChapter): string {
    if (chapter.isDownloaded) {
      return 'Descargado';
    }

    if (this.isChapterAlreadyInLibrary(chapter)) {
      return 'En biblioteca';
    }

    if (this.sentDownloadChapterIds.has(chapter.id)) {
      return 'Enviado';
    }

    return 'Pendiente';
  }

  protected canDownloadChapter(chapter: SuwayomiChapter): boolean {
    return !chapter.isDownloaded && !this.isChapterAlreadyInLibrary(chapter) && !this.isChapterSent(chapter);
  }

  protected isChapterInLibrary(chapter: SuwayomiChapter): boolean {
    return this.isChapterAlreadyInLibrary(chapter);
  }

  protected chapterCountLabel(result: SearchResultWithChapters): string {
    return `${result.chapterCount} capitulos disponibles`;
  }

  protected resultPlaceholderLabel(result: SearchResultWithChapters): string {
    return this.getTitleInitials(result.manga.title);
  }

  protected selectedCoverUrl(): string | null {
    return this.selectedResult?.thumbnailObjectUrl ?? null;
  }

  protected partialBadgeLabel(result: SearchResultWithChapters): string {
    return result.chapterCount <= 25 ? 'Pocos capitulos' : 'Serie parcial';
  }

  protected partialWarningText(result: SearchResultWithChapters): string {
    if (!result.isPartial) {
      return '';
    }

    return 'Solo se muestran algunos capitulos.';
  }

  protected isResultLoading(result: SearchResultWithChapters): boolean {
    return this.viewingMangaId === result.manga.id && this.chapterLoading;
  }

  protected resultButtonLabel(result: SearchResultWithChapters): string {
    if (this.isResultLoading(result)) {
      return 'Cargando...';
    }

    if (this.embeddedMode && this.isSeriesDownloadContext) {
      return 'Usar esta version';
    }

    return 'Ver capitulos';
  }

  protected isChapterSent(chapter: SuwayomiChapter): boolean {
    return this.sentDownloadChapterIds.has(chapter.id);
  }

  protected isChapterPending(chapter: SuwayomiChapter): boolean {
    return !chapter.isDownloaded && !this.isChapterSent(chapter);
  }

  protected chapterButtonLabel(chapter: SuwayomiChapter): string {
    if (this.downloadingChapterId === chapter.id) {
      return 'Enviando...';
    }

    return 'Descargar';
  }

  protected canSubmitRange(): boolean {
    return !this.bulkDownloadLoading && !this.chapterLoading && this.pendingChapterCountValue > 0;
  }

  protected canDownloadFirstChapters(count: number): boolean {
    return !this.bulkDownloadLoading && !this.chapterLoading && this.pendingChapters.slice(0, count).length > 0;
  }

  protected shouldShowDownloadAllAction(): boolean {
    return this.canDownloadAllChapters();
  }

  protected shouldShowRangeAction(): boolean {
    return !this.chapterLoading && !this.bulkDownloadLoading && this.totalChapterCountValue > 0 && this.pendingChapterCountValue > 0;
  }

  protected showMoreChapters(): void {
    if (!this.selectedResult || !this.hasMoreVisibleChapters) {
      return;
    }

    this.visibleChapterCount = Math.min(
      this.selectedResult.chapters.length,
      this.visibleChapterCount + this.visibleChapterStep
    );
    this.updateVisibleChapters();
  }

  protected rangeSelectionSummary(): string {
    if (!this.selectedResult) {
      return 'Selecciona una serie para elegir el rango.';
    }

    const fromValue = this.parseChapterInput(this.rangeForm.getRawValue().fromChapter);
    const toValue = this.parseChapterInput(this.rangeForm.getRawValue().toChapter);

    if (fromValue === null || toValue === null) {
      return 'Indica desde que capitulo hasta cual quieres revisar.';
    }

    if (fromValue > toValue) {
      return 'El capitulo inicial no puede ser mayor que el final.';
    }

    const rangeCandidates = this.getRangeCandidates(fromValue, toValue);
    if (!rangeCandidates.length) {
      return 'No hay capitulos disponibles en ese rango.';
    }

    const pendingCandidates = this.getDownloadableChapters(rangeCandidates);
    if (!pendingCandidates.length) {
      return 'Ese rango ya esta descargado o enviado.';
    }

    return `${pendingCandidates.length} capitulos pendientes dentro del rango que has elegido.`;
  }

  protected pendingLargeDownloadCount(): number {
    return this.pendingDownloadRequest?.chapters.length ?? 0;
  }

  protected largeDownloadDialogTitle(): string {
    return this.pendingDownloadRequest?.actionKind === 'all' ? 'Descargar todo' : 'Descarga grande';
  }

  protected largeDownloadDialogDescription(): string {
    const chapterCount = this.pendingLargeDownloadCount();
    const actionKind = this.pendingDownloadRequest?.actionKind;

    if (chapterCount > 200) {
      if (actionKind === 'pending') {
        return `Son ${chapterCount} capitulos pendientes. La descarga puede tardar bastante y quiza no aparezcan todos en la biblioteca al instante.`;
      }

      return `Son ${chapterCount} capitulos. La descarga puede tardar bastante y quiza no aparezcan todos en la biblioteca al instante.`;
    }

    if (actionKind === 'pending') {
      return `Completaras ${chapterCount} capitulos pendientes. Puede tardar bastante y ocupar espacio.`;
    }

    return `Vas a enviar ${chapterCount} capitulos a descarga. Puede tardar bastante y ocupar espacio.`;
  }

  protected largeDownloadDialogButtonLabel(): string {
    switch (this.pendingDownloadRequest?.actionKind) {
      case 'all':
        return 'Descargar todo';
      case 'pending':
        return 'Descargar pendientes';
      case 'range':
        return 'Descargar rango';
      default:
        return 'Descargar capitulos';
    }
  }

  protected primaryDownloadActionLabel(): string {
    if (this.downloadMessage) {
      return 'Ver actividad';
    }

    if (!this.pendingChapterCount()) {
      return 'Ir a biblioteca';
    }

    return this.isNewSelectionForDownload() ? 'Descargar primeros 10' : 'Descargar pendientes';
  }

  protected primaryDownloadActionHint(): string {
    if (this.downloadMessage) {
      return 'Sigue el estado de esta descarga y comprueba cuando ya este lista.';
    }

    if (!this.pendingChapterCount()) {
      return 'Todo lo disponible ya esta listo. Puedes volver a tu biblioteca cuando quieras.';
    }

    if (this.isNewSelectionForDownload()) {
      return 'Perfecto para darle un tiento a la serie.';
    }

    return 'Completa los capitulos que todavia no tienes.';
  }

  protected primaryDownloadActionIcon(): string {
    if (this.downloadMessage) {
      return 'activity';
    }

    if (!this.pendingChapterCount()) {
      return 'library';
    }

    return 'download';
  }

  protected downloadAllActionDescription(): string {
    return 'Anade todos los capitulos disponibles a la cola.';
  }

  protected rangeActionDescription(): string {
    return 'Para descargar capitulos concretos.';
  }

  protected activityActionDescription(): string {
    return 'Sigue aqui el estado de tus descargas.';
  }

  protected get isSeriesDownloadContext(): boolean {
    return this.launchedFromSeries;
  }

  protected triggerPrimaryDownloadAction(): void {
    if (this.downloadMessage) {
      void this.router.navigate(['/activity']);
      return;
    }

    if (!this.pendingChapterCount()) {
      void this.router.navigate(['/library']);
      return;
    }

    if (this.isNewSelectionForDownload()) {
      this.downloadFirstChapters(this.primaryDownloadPreviewCount);
      return;
    }

    this.downloadRemainingChapters();
  }

  private async performSmartSearch(searchTerm: string): Promise<void> {
    const normalizedSearchTerm = searchTerm.trim();
    const queries = this.buildSearchQueries(normalizedSearchTerm);
    const sources = this.getPrioritizedSearchSources();
    const strictSeriesSearch = this.strictSeriesSearchActive && this.isSeriesDownloadContext;

    this.resetSearchState();
    this.hasSearched = true;
    this.strictSearchNoMatch = false;

    if (!normalizedSearchTerm) {
      this.searchError = 'Escribe el nombre de una serie para buscar.';
      this.setStatusPanel('error', 'Escribe el nombre de una serie para buscar.');
      return;
    }

    if (!sources.length) {
      this.searchError = 'No hay fuentes de busqueda disponibles.';
      this.setStatusPanel('error', 'No hay fuentes de busqueda disponibles.');
      return;
    }

    this.searchLoading = true;

    try {
      this.searchPhase = strictSeriesSearch ? 'Buscando coincidencia exacta...' : 'Consultando varias opciones...';
      this.setStatusPanel('info', strictSeriesSearch ? `Buscando capitulos para ${this.currentSeriesTitle || normalizedSearchTerm}` : 'Buscando manga...');
      const rawResults = await this.collectRawResults(queries, sources);

      if (!rawResults.length) {
        this.searchResults = [];
        this.onlyPartialResults = false;
        if (strictSeriesSearch) {
          this.strictSearchNoMatch = true;
          this.setStatusPanel(
            'info',
            'No hemos encontrado una coincidencia exacta para esta serie.',
            'Puedes hacer una busqueda manual por si aparece con otro nombre.'
          );
        } else {
          this.setStatusPanel('info', 'No hemos encontrado resultados para esa busqueda.', 'Prueba con otro nombre.');
        }
        return;
      }

      const rawCandidates = this.prepareRawCandidates(rawResults, normalizedSearchTerm);

      this.searchPhase = 'Comprobando capitulos disponibles...';
      this.setStatusPanel('info', strictSeriesSearch ? 'Comprobando coincidencias exactas...' : 'Comprobando capitulos disponibles...');
      const evaluatedCandidates = await this.evaluateCandidates(rawCandidates, normalizedSearchTerm);

      if (!evaluatedCandidates.length) {
        this.searchResults = [];
        this.onlyPartialResults = false;
        if (strictSeriesSearch) {
          this.strictSearchNoMatch = true;
          this.setStatusPanel(
            'info',
            'No hemos encontrado una coincidencia exacta para esta serie.',
            'Puedes hacer una busqueda manual por si aparece con otro nombre.'
          );
        } else {
          this.setStatusPanel('info', 'No hemos encontrado resultados con capitulos disponibles.', 'Prueba con otro nombre.');
        }
        return;
      }

      this.searchPhase = 'Ordenando resultados...';
      this.setStatusPanel('info', strictSeriesSearch ? 'Revisando coincidencias exactas...' : 'Ordenando resultados...');
      const rankedCandidates = this.rankCandidates(evaluatedCandidates);
      const visibleCandidates = strictSeriesSearch
        ? this.filterStrictSeriesMatches(rankedCandidates, this.currentSeriesTitle || normalizedSearchTerm)
        : rankedCandidates;

      if (strictSeriesSearch && !visibleCandidates.length) {
        this.searchResults = [];
        this.onlyPartialResults = false;
        this.strictSearchNoMatch = true;
        this.setStatusPanel(
          'info',
          'No hemos encontrado una coincidencia exacta para esta serie.',
          'Puedes hacer una busqueda manual por si aparece con otro nombre.'
        );
        return;
      }

      this.onlyPartialResults = visibleCandidates.every((candidate) => candidate.isPartial);
      this.searchResults = visibleCandidates.slice(0, this.maxFinalResults).map((candidate) => ({
        ...candidate,
        sourceName: candidate.source.displayName || candidate.source.name,
        isLoadingThumbnail: Boolean(candidate.manga.thumbnailUrl),
        thumbnailFailed: false
      }));

      this.loadResultThumbnails();
      if (strictSeriesSearch && this.searchResults.length === 1) {
        this.setStatusPanel('info', 'Preparando descarga...', 'Hemos encontrado una coincidencia exacta para esta serie.');
        this.viewChapters(this.searchResults[0]);
        return;
      }

      this.setStatusPanel(
        'info',
        strictSeriesSearch
          ? 'Elige la fuente que quieres usar.'
          : `Resultados listos: ${this.searchResults.length}`,
        strictSeriesSearch
          ? 'Solo mostramos coincidencias exactas para esta serie.'
          : this.onlyPartialResults
            ? 'Hemos encontrado resultados, pero parecen incompletos.'
            : 'Elige una serie para ver sus capitulos.'
      );
    } catch (error) {
      console.error('No se pudo completar la busqueda', error);
      this.searchError = 'El buscador no esta disponible ahora mismo.';
      this.setStatusPanel('error', 'El buscador no esta disponible ahora mismo.', 'Prueba de nuevo en unos segundos.');
    } finally {
      this.searchLoading = false;
      this.searchPhase = '';
    }
  }

  private async collectRawResults(queries: string[], sources: SuwayomiSource[]): Promise<RawSearchMatch[]> {
    const uniqueMatches = new Map<string, RawSearchMatch>();

    sourceLoop: for (const source of sources) {
      for (const query of queries) {
        let page = 1;
        let hasNextPage = true;

        while (hasNextPage && page <= this.maxSearchPagesPerSource) {
          try {
            const searchPage = await firstValueFrom(this.suwayomiApi.searchManga(source.id, query, page));
            searchPage.mangas.forEach((manga) => {
              const match: RawSearchMatch = {
                manga,
                source,
                queryUsed: query
              };
              const key = this.getRawResultIdentityKey(match);
              if (!uniqueMatches.has(key)) {
                uniqueMatches.set(key, match);
              }
            });

            hasNextPage = searchPage.hasNextPage;
            page += 1;

            if (uniqueMatches.size >= this.maxCollectedRawResults) {
              break sourceLoop;
            }
          } catch {
            hasNextPage = false;
          }
        }
      }
    }

    return [...uniqueMatches.values()];
  }

  private prepareRawCandidates(results: RawSearchMatch[], searchTerm: string): RawSearchMatch[] {
    const uniqueResults = new Map<string, RawSearchMatch>();

    results.forEach((result) => {
      const key = this.getRawResultIdentityKey(result);
      if (!uniqueResults.has(key)) {
        uniqueResults.set(key, result);
      }
    });

    return [...uniqueResults.values()]
      .sort((left, right) => this.scoreRawResult(right, searchTerm) - this.scoreRawResult(left, searchTerm))
      .slice(0, this.maxRawResultsToEvaluate);
  }

  private async evaluateCandidates(
    candidates: RawSearchMatch[],
    searchTerm: string
  ): Promise<MangaSearchCandidate[]> {
    const evaluated: MangaSearchCandidate[] = [];

    for (const candidate of candidates) {
      const chapters = await firstValueFrom(
        this.suwayomiApi.fetchChapters(candidate.manga.id).pipe(
          catchError(() => of([] as SuwayomiChapter[]))
        )
      );

      const sortedChapters = this.getSortedChapters(chapters);
      const chapterCount = sortedChapters.length;

      if (!chapterCount) {
        continue;
      }

      const nextCandidate: MangaSearchCandidate = {
        manga: candidate.manga,
        source: candidate.source,
        queryUsed: candidate.queryUsed,
        chapters: sortedChapters,
        chapterCount,
        score: 0,
        isPartial: false
      };

      nextCandidate.isPartial = this.isProbablyPartialResult(nextCandidate, searchTerm);
      nextCandidate.score = this.scoreCandidate(nextCandidate, searchTerm);
      evaluated.push(nextCandidate);
    }

    return evaluated;
  }

  private rankCandidates(candidates: MangaSearchCandidate[]): SearchResultWithChapters[] {
    const deduplicated = this.deduplicateResults(candidates);

    return deduplicated
      .sort((left, right) => right.score - left.score || right.chapterCount - left.chapterCount)
      .map((candidate) => ({
        ...candidate,
        sourceName: candidate.source.displayName || candidate.source.name
      }));
  }

  private buildSearchQueries(searchTerm: string): string[] {
    const trimmed = searchTerm.trim().replace(/\s+/g, ' ');
    const lower = trimmed.toLowerCase();
    const noSpaces = trimmed.replace(/\s+/g, '');

    return Array.from(new Set([trimmed, lower, noSpaces].map((query) => query.trim()).filter(Boolean)));
  }

  private loadSources(): void {
    this.sourcesLoading = true;
    this.sourcesError = '';

    this.suwayomiApi
      .getSources()
      .pipe(
        finalize(() => {
          this.sourcesLoading = false;
          void this.handleInitialSearchLaunch();
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (sources) => {
          this.sources = sources;

          const filteredSources = this.getSearchableSources(sources);
          this.searchableSources = filteredSources;

          if (!sources.length) {
            this.sourcesError = 'No hay fuentes de busqueda disponibles.';
            this.setStatusPanel('error', 'No hay fuentes de busqueda disponibles.', 'Prueba de nuevo un poco mas tarde.');
            return;
          }

          if (!filteredSources.length) {
            this.sourcesError = 'No hay fuentes de busqueda disponibles.';
            this.setStatusPanel('error', 'No hay fuentes de busqueda disponibles.', 'Prueba de nuevo un poco mas tarde.');
            return;
          }
          this.resolveSelectedSearchSource(filteredSources);
        },
        error: (error: Error) => {
          console.error('No se pudieron cargar las fuentes de busqueda', error);
          this.sourcesError = this.getSourceErrorMessage(error);
          this.setStatusPanel('error', 'No se pudo preparar el buscador.', this.sourcesError);
        }
      });
  }

  private sendChapterDownloads(
    chapters: SuwayomiChapter[],
    actionLabel: string,
    actionKind: DownloadActionKind,
    closeRangeDialogOnSuccess = false
  ): void {
    const downloadableChapters = this.getDownloadableChapters(chapters);
    const chapterIds = downloadableChapters
      .map((chapter) => this.getChapterId(chapter))
      .filter((chapterId): chapterId is number => chapterId !== null);

    if (!chapterIds.length) {
      this.handleNoDownloadableChapters(
        'No hay capitulos pendientes para descargar.',
        'Todo lo de esta seleccion ya esta descargado o enviado.'
      );
      return;
    }

    if (
      chapterIds.length > this.largeDownloadThreshold
    ) {
      this.pendingDownloadRequest = {
        chapters: downloadableChapters,
        actionLabel,
        actionKind,
        closeRangeDialogOnSuccess
      };
      this.largeDownloadDialogOpen = true;
      return;
    }

    this.executeDownloadRequest(downloadableChapters, actionLabel, actionKind, closeRangeDialogOnSuccess);
  }

  private executeDownloadRequest(
    chapters: SuwayomiChapter[],
    actionLabel: string,
    actionKind: DownloadActionKind,
    closeRangeDialogOnSuccess = false
  ): void {
    const chapterIds = chapters
      .map((chapter) => this.getChapterId(chapter))
      .filter((chapterId): chapterId is number => chapterId !== null);

    this.bulkDownloadLoading = true;
    this.downloadMessage = '';
    this.downloadHint = '';
    this.downloadError = '';
    this.rangeError = '';
    this.downloadingChapterId = chapterIds.length === 1 ? chapterIds[0] : 0;
    this.setStatusPanel('info', 'Enviando descarga...', `${actionLabel}: ${chapterIds.length} capitulos.`);
    this.suwayomiApi
      .queueChapterDownloads(chapterIds)
      .pipe(
        switchMap(() => this.suwayomiApi.startDownloader()),
        finalize(() => {
          this.bulkDownloadLoading = false;
          this.downloadingChapterId = 0;
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: () => {
          chapterIds.forEach((chapterId) => this.sentDownloadChapterIds.add(chapterId));
          this.applySelectedChapterState(this.selectedResult?.chapters ?? [], true);
          this.registerDownloadActivity(chapters, chapterIds);
          this.downloadMessage = 'Descarga enviada.';
          this.downloadHint = this.getDownloadSuccessHint(actionKind);
          if (closeRangeDialogOnSuccess) {
            this.rangeDialogOpen = false;
          }
          this.setStatusPanel('success', 'Descarga enviada', 'Puede tardar unos segundos en aparecer en tu biblioteca.');
          this.scrollToChaptersPanel();
        },
        error: (error: Error) => {
          console.error('No se pudo enviar la descarga', error);
          const isTimeout = /tardando mas de lo normal/i.test(error.message);
          const activityId = isTimeout ? this.registerDownloadActivity(chapters, chapterIds) : null;

          if (activityId) {
            this.downloadActivityService.markManualRefreshNeeded(
              activityId,
              'La descarga esta tardando mas de lo normal. Revisa Actividad en un momento.'
            );
          }

          this.downloadError = isTimeout
            ? 'La descarga esta tardando mas de lo normal. Revisa Actividad en un momento.'
            : 'No se pudo enviar la descarga.';
          this.setStatusPanel(
            'error',
            this.downloadError,
            isTimeout ? 'Puedes revisar Actividad o intentarlo de nuevo mas tarde.' : 'Prueba de nuevo en unos segundos.'
          );
        }
      });
  }

  private handleNoDownloadableChapters(title: string, detail: string): void {
    this.downloadError = title;
    this.rangeError = '';
    this.setStatusPanel('info', title, detail);
  }

  private getDownloadSuccessHint(actionKind: DownloadActionKind): string {
    if (actionKind === 'sample') {
      return 'Puedes empezar por los primeros capitulos cuando aparezcan en tu biblioteca.';
    }

    return 'Puede tardar un poco en aparecer. Te dejamos el seguimiento en Actividad.';
  }

  private parseChapterInput(value: string): number | null {
    const normalized = value.trim().replace(',', '.');
    if (!normalized) {
      return null;
    }

    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private resetRangeForm(chapters: SuwayomiChapter[]): void {
    const pendingChapters = this.getDownloadableChapters(chapters);
    const firstPending = pendingChapters[0];
    const lastPending = pendingChapters[pendingChapters.length - 1];

    this.rangeForm.setValue({
      fromChapter: firstPending ? String(this.getChapterNumber(firstPending, 0)) : '',
      toChapter: lastPending ? String(this.getChapterNumber(lastPending, pendingChapters.length - 1)) : ''
    });
  }

  private registerDownloadActivity(chapters: SuwayomiChapter[], chapterIds: number[]): string | null {
    const mangaTitle = this.selectedResult?.manga.title?.trim() || 'Manga';

    if (!chapterIds.length) {
      return null;
    }

    return this.downloadActivityService.addActivity({
      mangaTitle,
      chapterCount: chapterIds.length,
      chapterIds,
      chapterNames: chapters.map((chapter) => chapter.name || '').filter(Boolean),
      chapterNumbers: chapters
        .map((chapter, index) => this.getChapterNumber(chapter, index))
        .filter((value) => Number.isFinite(value) && value > 0),
      status: 'queued',
      message:
        chapterIds.length === 1
          ? 'Descarga enviada. Puede tardar unos minutos en aparecer.'
          : `Descarga enviada. ${chapterIds.length} capitulos pueden tardar unos minutos en aparecer.`
    });
  }

  private isLocalOrFakeSource(source: SuwayomiSource): boolean {
    const id = String(source.id ?? '');
    const name = `${source.name ?? ''} ${source.displayName ?? ''}`.toLowerCase();
    const lang = `${source.lang ?? ''}`.toLowerCase();

    return id === '0' || name.includes('local source') || lang.includes('localsource');
  }

  private getSearchableSources(sources: SuwayomiSource[]): SuwayomiSource[] {
    const withId = sources.filter((source) => !!source.id);
    const nonLocal = withId.filter((source) => !this.isLocalOrFakeSource(source));
    const installed = nonLocal.filter((source) => source.extension?.isInstalled === true);
    const base = installed.length > 0 ? installed : nonLocal;

    return [...base]
      .sort((left, right) => {
        const languageDifference = this.languageRank(left.lang) - this.languageRank(right.lang);
        if (languageDifference !== 0) {
          return languageDifference;
        }

        const sourceDifference = this.sourceNameRank(left) - this.sourceNameRank(right);
        if (sourceDifference !== 0) {
          return sourceDifference;
        }

        return (left.displayName || left.name).localeCompare(right.displayName || right.name);
      })
      .slice(0, this.maxSourcesToSearch);
  }

  private getPrioritizedSearchSources(): SuwayomiSource[] {
    const sources = this.searchableSources.length ? this.searchableSources : this.getSearchableSources(this.sources);
    const selectedSource = this.resolveSelectedSearchSource(sources);

    if (!selectedSource) {
      return sources;
    }

    return [
      selectedSource,
      ...sources.filter((source) => source.id !== selectedSource.id)
    ];
  }

  private resolveSelectedSearchSource(sources: SuwayomiSource[]): SuwayomiSource | null {
    if (!sources.length || typeof window === 'undefined') {
      return sources[0] ?? null;
    }

    const storedSourceId = window.localStorage.getItem(this.sourceStorageKey)?.trim();
    if (storedSourceId) {
      const storedSource = sources.find((source) => source.id === storedSourceId);
      if (storedSource) {
        return storedSource;
      }

      window.localStorage.removeItem(this.sourceStorageKey);
    }

    const defaultSource = this.pickDefaultSource(sources);
    if (defaultSource) {
      window.localStorage.setItem(this.sourceStorageKey, defaultSource.id);
    }

    return defaultSource;
  }

  private pickDefaultSource(sources: SuwayomiSource[]): SuwayomiSource | null {
    const priorityMatchers = [
      { text: 'mangadex', lang: 'es' },
      { text: 'mangadex', lang: 'es-419' },
      { text: 'mangadex', lang: 'en' },
      { text: 'manganato', lang: 'en' },
      { text: 'mangakakalot', lang: 'en' }
    ];

    for (const matcher of priorityMatchers) {
      const match = sources.find((source) => {
        const sourceName = `${source.name ?? ''} ${source.displayName ?? ''}`.toLowerCase();
        return sourceName.includes(matcher.text) && (source.lang ?? '').toLowerCase() === matcher.lang;
      });

      if (match) {
        return match;
      }
    }

    return sources[0] ?? null;
  }

  private getSourceErrorMessage(error: Error): string {
    const message = error.message.toLowerCase();

    if (message.includes('credentials') || message.includes('401') || message.includes('403') || message.includes('rejected')) {
      return 'No se pudo acceder al buscador.';
    }

    if (message.includes('not reachable') || message.includes('could not reach') || message.includes('network') || message.includes('500')) {
      return 'El buscador no esta disponible ahora mismo.';
    }

    return 'No se pudo preparar la busqueda.';
  }

  private getMangaResultKey(manga: SuwayomiManga): string {
    const normalizedTitle = this.normalizeComparableText(manga.title);
    const normalizedUrl = this.normalizeComparableText(manga.url);

    if (normalizedTitle) {
      return normalizedTitle;
    }

    return `${manga.sourceId}:${normalizedUrl}`;
  }

  private deduplicateResults(candidates: MangaSearchCandidate[]): MangaSearchCandidate[] {
    const deduplicated = new Map<string, MangaSearchCandidate>();

    candidates.forEach((candidate) => {
      const key = this.getMangaResultKey(candidate.manga);
      const current = deduplicated.get(key);

      if (!current) {
        deduplicated.set(key, candidate);
        return;
      }

      if (candidate.chapterCount > current.chapterCount) {
        deduplicated.set(key, candidate);
        return;
      }

      if (candidate.chapterCount === current.chapterCount && candidate.score > current.score) {
        deduplicated.set(key, candidate);
      }
    });

    return [...deduplicated.values()];
  }

  private isProbablyPartialResult(candidate: MangaSearchCandidate, searchTerm: string): boolean {
    const normalizedTitle = this.normalizeComparableText(candidate.manga.title);
    const normalizedSearchTerm = this.normalizeComparableText(searchTerm);
    const minChapterNumber = candidate.chapters.reduce(
      (lowest, chapter) =>
        chapter.chapterNumber > 0 ? Math.min(lowest, chapter.chapterNumber) : lowest,
      Number.POSITIVE_INFINITY
    );

    if (this.looksLikeSingleChapterResult(candidate.manga.title)) {
      return true;
    }

    if (candidate.chapterCount <= 25 && normalizedTitle.includes(normalizedSearchTerm)) {
      return true;
    }

    if (candidate.chapterCount <= 25 && Number.isFinite(minChapterNumber) && minChapterNumber > 5) {
      return true;
    }

    return false;
  }

  private scoreCandidate(candidate: MangaSearchCandidate, searchTerm: string): number {
    const normalizedTitle = this.normalizeComparableText(candidate.manga.title);
    const normalizedSearchTerm = this.normalizeComparableText(searchTerm);
    let score = 0;

    if (normalizedTitle === normalizedSearchTerm) {
      score += 100;
    } else if (normalizedTitle.includes(normalizedSearchTerm)) {
      score += 60;
    } else if (normalizedSearchTerm.includes(normalizedTitle)) {
      score += 40;
    }

    if (this.sourceNameRank(candidate.source) < this.preferredSourceNames.length) {
      score += 20;
    }

    score += Math.max(0, 20 - this.languageRank(candidate.source.lang) * 4);
    score += Math.min(50, candidate.chapterCount);

    if (candidate.isPartial) {
      score -= 50;
    }

    if (this.looksLikeSingleChapterResult(candidate.manga.title)) {
      score -= 80;
    }

    return score;
  }

  private getRawResultIdentityKey(result: RawSearchMatch): string {
    const normalizedUrl = this.normalizeComparableText(result.manga.url);
    const normalizedTitle = this.normalizeComparableText(result.manga.title);
    return normalizedUrl
      ? `${result.manga.sourceId}:${normalizedUrl}`
      : `${result.manga.sourceId}:${normalizedTitle}`;
  }

  private scoreRawResult(result: RawSearchMatch, searchTerm: string): number {
    const normalizedTitle = this.normalizeComparableText(result.manga.title);
    const normalizedSearchTerm = this.normalizeComparableText(searchTerm);
    let score = 0;

    if (normalizedTitle === normalizedSearchTerm) {
      score += 100;
    } else if (normalizedTitle.includes(normalizedSearchTerm)) {
      score += 65;
    }

    if (this.normalizeComparableText(result.queryUsed) === normalizedSearchTerm) {
      score += 20;
    }

    score += Math.max(0, 20 - this.languageRank(result.source.lang) * 4);

    if (this.sourceNameRank(result.source) < this.preferredSourceNames.length) {
      score += 15;
    }

    if (this.looksLikeSingleChapterResult(result.manga.title)) {
      score -= 60;
    }

    return score;
  }

  private sourceNameRank(source: SuwayomiSource): number {
    const sourceName = `${source.name ?? ''} ${source.displayName ?? ''}`.toLowerCase();
    const index = this.preferredSourceNames.findIndex((name) => sourceName.includes(name));
    return index === -1 ? this.preferredSourceNames.length : index;
  }

  private languageRank(language: string): number {
    const index = this.preferredLanguages.indexOf((language || '').toLowerCase());
    return index === -1 ? this.preferredLanguages.length : index;
  }

  private looksLikeSingleChapterResult(title: string): boolean {
    const normalizedTitle = this.normalizeComparableText(title);
    return (
      normalizedTitle.includes('chapter') ||
      normalizedTitle.includes('capitulo') ||
      /ch\s*\d+/i.test(title) ||
      /cap\.?\s*\d+/i.test(title)
    );
  }

  private getSortedChapters(chapters: SuwayomiChapter[]): SuwayomiChapter[] {
    return [...chapters]
      .map((chapter, index) => ({ chapter, index }))
      .sort((left, right) => {
        const leftOrder = this.getChapterNumber(left.chapter, left.index);
        const rightOrder = this.getChapterNumber(right.chapter, right.index);
        return leftOrder - rightOrder || left.chapter.sourceOrder - right.chapter.sourceOrder || left.index - right.index;
      })
      .map(({ chapter }) => chapter);
  }

  private getChapterNumber(chapter: SuwayomiChapter, index: number): number {
    const rawChapterNumber = Number(chapter.chapterNumber);
    if (Number.isFinite(rawChapterNumber) && rawChapterNumber > 0) {
      return rawChapterNumber;
    }

    const extractedNumber = Number(`${chapter.name ?? ''}`.replace(',', '.').match(/(\d+(?:\.\d+)?)/)?.[1] ?? '');
    if (Number.isFinite(extractedNumber) && extractedNumber > 0) {
      return extractedNumber;
    }

    const sourceOrder = Number(chapter.sourceOrder);
    if (Number.isFinite(sourceOrder) && sourceOrder > 0) {
      return sourceOrder;
    }

    return index + 1;
  }

  private getChapterId(chapter: SuwayomiChapter): number | null {
    const chapterId = Number(chapter.id);
    return Number.isFinite(chapterId) && chapterId > 0 ? chapterId : null;
  }

  private getFirstPendingChapterCandidates(count: number): SuwayomiChapter[] {
    return this.pendingChapters.slice(0, count);
  }

  private getChaptersInRange(fromValue: number, toValue: number): SuwayomiChapter[] {
    return (this.selectedResult?.chapters ?? []).filter((chapter, index) => {
      const chapterNumber = this.getChapterNumber(chapter, index);
      return chapterNumber >= fromValue && chapterNumber <= toValue;
    });
  }

  private getRangeCandidates(fromValue: number, toValue: number): SuwayomiChapter[] {
    return this.getChaptersInRange(fromValue, toValue);
  }

  private getDownloadableChapters(chapters: SuwayomiChapter[]): SuwayomiChapter[] {
    const seenChapterIds = new Set<number>();

    return chapters.filter((chapter) => {
      if (!chapter) {
        return false;
      }

      const chapterId = this.getChapterId(chapter);
      if (
        chapterId === null ||
        chapter.isDownloaded ||
        this.isChapterAlreadyInLibrary(chapter) ||
        this.isChapterSent(chapter) ||
        seenChapterIds.has(chapterId)
      ) {
        return false;
      }

      seenChapterIds.add(chapterId);
      return true;
    });
  }

  private filterStrictSeriesMatches(
    candidates: SearchResultWithChapters[],
    libraryTitle: string
  ): SearchResultWithChapters[] {
    const normalizedLibraryTitle = this.normalizeMangaTitle(libraryTitle);
    const exactMatches = candidates.filter((candidate) =>
      this.isStrictSeriesMatch(candidate.manga.title, libraryTitle)
    );

    return exactMatches;
  }

  private normalizeComparableText(value: string): string {
    return value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private normalizeMangaTitle(value: string): string {
    return value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[-_]+/g, ' ')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private getSafeBaseTitle(value: string): string {
    return this.normalizeMangaTitle(
      value
        .replace(/\s*\([^)]*\)\s*$/g, ' ')
        .replace(/\s*\[[^\]]*\]\s*$/g, ' ')
    );
  }

  private isStrictSeriesMatch(resultTitle: string, libraryTitle: string): boolean {
    const normalizedResultTitle = this.normalizeMangaTitle(resultTitle);
    const normalizedLibraryTitle = this.normalizeMangaTitle(libraryTitle);

    if (!normalizedResultTitle || !normalizedLibraryTitle) {
      return false;
    }

    if (normalizedResultTitle === normalizedLibraryTitle) {
      return true;
    }

    const baseResultTitle = this.getSafeBaseTitle(resultTitle);
    const baseLibraryTitle = this.getSafeBaseTitle(libraryTitle);
    if (baseResultTitle && baseLibraryTitle && baseResultTitle === baseLibraryTitle) {
      return true;
    }

    const unexpectedTerm = this.suspiciousSeriesTerms.find((term) =>
      normalizedResultTitle.includes(term) && !normalizedLibraryTitle.includes(term)
    );

    if (unexpectedTerm) {
      return false;
    }
    return false;
  }

  private loadResultThumbnails(): void {
    this.searchResults.forEach((result) => {
      if (!result.manga.thumbnailUrl) {
        this.updateResult(result.manga.id, {
          isLoadingThumbnail: false,
          thumbnailFailed: true
        });
        return;
      }

      this.suwayomiApi
        .getThumbnailBlob(result.manga.thumbnailUrl)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (blob) => {
            const objectUrl = URL.createObjectURL(blob);
            this.thumbnailUrls.set(result.manga.id, objectUrl);
            this.updateResult(result.manga.id, {
              thumbnailObjectUrl: objectUrl,
              isLoadingThumbnail: false,
              thumbnailFailed: false
            });
          },
          error: () => {
            this.updateResult(result.manga.id, {
              isLoadingThumbnail: false,
              thumbnailFailed: true
            });
          }
        });
    });
  }

  private updateResult(mangaId: number, patch: Partial<SearchResultWithChapters>): void {
    this.searchResults = this.searchResults.map((result) =>
      result.manga.id === mangaId
        ? {
            ...result,
            ...patch
          }
        : result
    );

    if (this.selectedResult?.manga.id === mangaId) {
      this.selectedResult = {
        ...this.selectedResult,
        ...patch
      };

      if (patch.chapters) {
        this.applySelectedChapterState(patch.chapters, true);
      }
    }
  }

  private updateSelectedManga(savedManga: SuwayomiManga, chapters: SuwayomiChapter[]): void {
    this.selectedResult = this.selectedResult
      ? {
          ...this.selectedResult,
          manga: savedManga,
          chapters
        }
      : null;

    this.searchResults = this.searchResults.map((current) =>
      current.manga.id === savedManga.id
        ? {
            ...current,
            manga: savedManga,
            chapters
          }
        : current
    );
  }

  private syncSelectedMangaInLibrary(mangaId: number): void {
    this.suwayomiApi
      .addMangaToLibrary(mangaId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (savedManga) => {
          if (!this.selectedResult || this.selectedResult.manga.id !== savedManga.id) {
            return;
          }

          this.updateSelectedManga(savedManga, this.selectedResult.chapters);
        },
        error: () => {}
      });
  }

  private applySelectedChapterState(chapters: SuwayomiChapter[], preserveVisibleCount = false): void {
    const sortedChapters = this.getSortedChapters(chapters);

    if (this.selectedResult) {
      this.selectedResult = {
        ...this.selectedResult,
        chapters: sortedChapters
      };
    }

    this.pendingChapters = this.getDownloadableChapters(sortedChapters);
    this.totalChapterCountValue = sortedChapters.length;
    this.downloadedChapterCountValue = sortedChapters.filter((chapter) => chapter.isDownloaded).length;
    this.libraryChapterCountValue = sortedChapters.filter(
      (chapter) => !chapter.isDownloaded && this.isChapterAlreadyInLibrary(chapter)
    ).length;
    this.sentChapterCountValue = sortedChapters.filter((chapter) => this.isChapterSent(chapter)).length;
    this.pendingChapterCountValue = this.pendingChapters.length;

    if (preserveVisibleCount) {
      this.visibleChapterCount = Math.min(
        sortedChapters.length,
        Math.max(this.visibleChapterCount || this.initialVisibleChapterCount, this.initialVisibleChapterCount)
      );
    } else {
      this.visibleChapterCount = Math.min(sortedChapters.length, this.initialVisibleChapterCount);
    }

    this.updateVisibleChapters();
  }

  private updateVisibleChapters(): void {
    const allChapters = this.selectedResult?.chapters ?? [];
    this.visibleChapters = allChapters.slice(0, this.visibleChapterCount);
    this.hasMoreVisibleChapters = this.visibleChapterCount < allChapters.length;
    this.visibleChaptersSummary = allChapters.length > this.visibleChapters.length
      ? `Mostrando ${this.visibleChapters.length} de ${allChapters.length} capitulos`
      : `${allChapters.length} capitulos disponibles`;
  }

  private getTitleInitials(title: string): string {
    const words = title
      .split(/\s+/)
      .map((word) => word.trim())
      .filter(Boolean)
      .slice(0, 2);

    if (!words.length) {
      return 'SIN PORTADA';
    }

    return words.map((word) => word.charAt(0).toUpperCase()).join('');
  }

  private clearThumbnailObjectUrls(): void {
    this.thumbnailUrls.forEach((url) => URL.revokeObjectURL(url));
    this.thumbnailUrls.clear();
  }

  private resetSearchState(): void {
    this.clearThumbnailObjectUrls();
    this.sentDownloadChapterIds.clear();
    this.pendingChapters = [];
    this.compareAgainstKomgaLibrary = false;
    this.searchError = '';
    this.searchResults = [];
    this.selectedResult = null;
    this.onlyPartialResults = false;
    this.chapterLoading = false;
    this.chapterError = '';
    this.downloadMessage = '';
    this.downloadHint = '';
    this.downloadError = '';
    this.rangeError = '';
    this.downloadingChapterId = 0;
    this.bulkDownloadLoading = false;
    this.viewingMangaId = 0;
    this.statusPanel = null;
    this.rangeDialogOpen = false;
    this.largeDownloadDialogOpen = false;
    this.pendingDownloadRequest = null;
    this.visibleChapters = [];
    this.visibleChapterCount = 0;
    this.hasMoreVisibleChapters = false;
    this.visibleChaptersSummary = '';
    this.totalChapterCountValue = 0;
    this.downloadedChapterCountValue = 0;
    this.libraryChapterCountValue = 0;
    this.pendingChapterCountValue = 0;
    this.sentChapterCountValue = 0;
    this.rangeForm.reset({
      fromChapter: '',
      toChapter: ''
    });
  }

  private setStatusPanel(tone: SearchStatusState['tone'], title: string, detail?: string): void {
    this.statusPanel = {
      tone,
      title,
      detail
    };
  }

  private initializeLaunchContext(): void {
    if (this.embeddedMode && this.initialSeriesTitle.trim()) {
      const searchQuery = this.initialSeriesTitle.trim();
      const fromSeriesId = this.initialSeriesId.trim();
      const fromSeriesTitle = this.initialSeriesTitle.trim();

      this.searchForm.patchValue({
        searchTerm: searchQuery
      });

      this.currentSeriesId = fromSeriesId;
      this.currentSeriesTitle = fromSeriesTitle;
      this.launchedFromSeries = true;
      this.launchedSeriesTitle = fromSeriesTitle;
      this.pendingAutoSearchQuery = searchQuery;
      this.shouldInitialAutoSearch = true;
      this.strictSeriesSearchActive = true;

      if (fromSeriesId) {
        this.loadKomgaSeriesBooks(fromSeriesId);
      }

      this.setStatusPanel('info', 'Buscando capitulos...', `Estamos revisando ${fromSeriesTitle}.`);
      return;
    }

    const queryParams = this.route.snapshot.queryParamMap;
    const navigationState = this.router.getCurrentNavigation()?.extras.state as
      | { fromSeriesId?: string; fromSeriesTitle?: string }
      | undefined;

    const searchQuery = queryParams.get('q')?.trim() ?? '';
    const fromSeriesId = queryParams.get('fromSeriesId')?.trim() || navigationState?.fromSeriesId?.trim() || '';
    const fromSeriesTitle = navigationState?.fromSeriesTitle?.trim() || searchQuery;
    const autoSearch = queryParams.get('autoSearch');
    const manualSearch = queryParams.get('manualSearch');
    const shouldAutoSearch = autoSearch === 'true' || autoSearch === '1';
    const manualSeriesSearch = manualSearch === 'true' || manualSearch === '1';

    if (searchQuery) {
      this.searchForm.patchValue({
        searchTerm: searchQuery
      });
    }

    this.currentSeriesId = fromSeriesId;
    this.currentSeriesTitle = fromSeriesTitle;
    this.launchedFromSeries = Boolean(fromSeriesId);
    this.launchedSeriesTitle = fromSeriesTitle || searchQuery;
    this.pendingAutoSearchQuery = shouldAutoSearch ? searchQuery : '';
    this.shouldInitialAutoSearch = shouldAutoSearch;
    this.strictSeriesSearchActive = this.launchedFromSeries && !manualSeriesSearch;

    if (fromSeriesId) {
      this.loadKomgaSeriesBooks(fromSeriesId);
    }

    if (this.launchedFromSeries && fromSeriesTitle) {
      this.setStatusPanel('info', 'Descargar capitulos', `Buscando capitulos para ${fromSeriesTitle}.`);
    }
  }

  private openManualSearchPage(): void {
    const searchTitle = this.searchForm.getRawValue().searchTerm.trim() || this.currentSeriesTitle || this.initialSeriesTitle.trim();
    void this.router.navigate(['/search-download'], {
      queryParams: {
        q: searchTitle,
        autoSearch: 'true',
        manualSearch: 'true',
        fromSeriesId: this.currentSeriesId || this.initialSeriesId.trim()
      },
      state: {
        fromSeriesId: this.currentSeriesId || this.initialSeriesId.trim(),
        fromSeriesTitle: this.currentSeriesTitle || this.initialSeriesTitle.trim()
      }
    });
  }

  private async handleInitialSearchLaunch(): Promise<void> {
    const searchQuery = this.pendingAutoSearchQuery.trim();
    const sourcesReady = !this.sourcesLoading && this.searchableSources.length > 0;

    if (this.hasHandledInitialAutoSearch) {
      return;
    }

    if (!this.shouldInitialAutoSearch || !searchQuery || !sourcesReady) {
      return;
    }

    const relationOpened = await this.tryOpenStoredSeriesRelation();
    if (relationOpened) {
      this.hasHandledInitialAutoSearch = true;
      return;
    }

    await this.performSmartSearch(searchQuery);
    this.hasHandledInitialAutoSearch = true;
  }

  private async tryOpenStoredSeriesRelation(): Promise<boolean> {
    if (!this.currentSeriesId) {
      return false;
    }

    const relation = this.getStoredSeriesRelation(this.currentSeriesId);
    if (!relation) {
      return false;
    }

    if (!this.isStrictSeriesMatch(relation.mangaTitle, this.currentSeriesTitle || this.pendingAutoSearchQuery)) {
      this.removeStoredSeriesRelation(this.currentSeriesId);
      return false;
    }

    this.searchLoading = true;
    this.chapterLoading = true;
    this.hasSearched = true;
    this.searchError = '';
    this.setStatusPanel('info', 'Abriendo capitulos guardados...', `Recuperando la ultima serie que usaste para descargar.`);

    try {
      const savedManga = await firstValueFrom(this.suwayomiApi.addMangaToLibrary(relation.mangaId));
      const chapters = await firstValueFrom(this.suwayomiApi.fetchChapters(relation.mangaId));
      const sortedChapters = this.getSortedChapters(chapters);

      if (!sortedChapters.length) {
        this.removeStoredSeriesRelation(this.currentSeriesId);
        return false;
      }

      const source = this.sources.find((candidate) => candidate.id === savedManga.sourceId)
        ?? this.searchableSources.find((candidate) => candidate.id === savedManga.sourceId)
        ?? {
          id: savedManga.sourceId,
          name: 'Fuente guardada',
          displayName: 'Fuente guardada',
          lang: '',
          isNsfw: false,
          supportsLatest: false
        };

      const selectedResult: SearchResultWithChapters = {
        manga: savedManga,
        source,
        queryUsed: this.pendingAutoSearchQuery || this.currentSeriesTitle,
        chapters: sortedChapters,
        chapterCount: sortedChapters.length,
        score: 0,
        isPartial: false,
        sourceName: source.displayName || source.name,
        isLoadingThumbnail: Boolean(savedManga.thumbnailUrl),
        thumbnailFailed: false
      };

      this.searchResults = [selectedResult];
      this.selectedResult = selectedResult;
      this.prepareLibraryComparison(savedManga.title, true);
      this.persistSeriesRelation(savedManga);
      this.applySelectedChapterState(sortedChapters);
      this.resetRangeForm(sortedChapters);
      this.loadResultThumbnails();
      this.setStatusPanel(
        'info',
        `Capitulos listos para ${savedManga.title}`,
        `${sortedChapters.length} capitulos disponibles para descargar.`
      );
      this.scrollToChaptersPanel(true);
      return true;
    } catch (error) {
      console.error('No se pudo abrir la relacion guardada de esta serie', error);
      this.removeStoredSeriesRelation(this.currentSeriesId);
      return false;
    } finally {
      this.searchLoading = false;
      this.chapterLoading = false;
      this.searchPhase = '';
      this.viewingMangaId = 0;
    }
  }

  private loadKomgaSeriesBooks(seriesId: string): void {
    this.komgaApi
      .getBooksBySeries(seriesId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (books) => {
          this.storeKomgaSeriesBooks(books);
        },
        error: (error: Error) => {
          console.error('No se pudieron cargar los capitulos de la serie para compararlos', error);
          this.storeKomgaSeriesBooks([]);
        }
      });
  }

  private storeKomgaSeriesBooks(books: KomgaBook[]): void {
    this.komgaChapterTitleKeys.clear();
    this.komgaChapterNumberKeys.clear();

    books.forEach((book, index) => {
      const normalizedTitle = this.normalizeComparableText(book.name || book.metadata?.title || '');
      if (normalizedTitle) {
        this.komgaChapterTitleKeys.add(normalizedTitle);
      }

      this.getKomgaChapterNumberKeys(book, index).forEach((key) => this.komgaChapterNumberKeys.add(key));
    });

    if (this.selectedResult) {
      this.prepareLibraryComparison(this.selectedResult.manga.title, this.compareAgainstKomgaLibrary);
      this.applySelectedChapterState(this.selectedResult.chapters, true);
    }
  }

  private prepareLibraryComparison(mangaTitle: string, forceEnable = false): void {
    this.compareAgainstKomgaLibrary =
      forceEnable ||
      (Boolean(this.currentSeriesId) &&
        this.komgaChapterTitleKeys.size > 0 &&
        this.isLikelySameSeriesTitle(this.currentSeriesTitle, mangaTitle));
  }

  private isChapterAlreadyInLibrary(chapter: SuwayomiChapter): boolean {
    if (!this.compareAgainstKomgaLibrary) {
      return false;
    }

    const chapterTitle = this.normalizeComparableText(chapter.name || '');
    if (chapterTitle && this.komgaChapterTitleKeys.has(chapterTitle)) {
      return true;
    }

    return this.getSuwayomiChapterNumberKeys(chapter).some((key) => this.komgaChapterNumberKeys.has(key));
  }

  private getSuwayomiChapterNumberKeys(chapter: SuwayomiChapter): string[] {
    const keys = new Set<string>();
    const chapterNumber = Number(chapter.chapterNumber);
    const extractedNumber = Number(`${chapter.name ?? ''}`.replace(',', '.').match(/(\d+(?:\.\d+)?)/)?.[1] ?? '');

    if (Number.isFinite(chapterNumber) && chapterNumber > 0) {
      keys.add(this.normalizeChapterNumber(chapterNumber));
    }

    if (Number.isFinite(extractedNumber) && extractedNumber > 0) {
      keys.add(this.normalizeChapterNumber(extractedNumber));
    }

    return [...keys];
  }

  private getKomgaChapterNumberKeys(book: KomgaBook, index: number): string[] {
    const keys = new Set<string>();
    const directValues = [book.number, book.metadata?.number, book.metadata?.numberSort];

    directValues.forEach((value) => {
      const numericValue = Number(value);
      if (Number.isFinite(numericValue) && numericValue > 0) {
        keys.add(this.normalizeChapterNumber(numericValue));
      }
    });

    const extractedNumber = Number(`${book.name || book.metadata?.title || ''}`.replace(',', '.').match(/(\d+(?:\.\d+)?)/)?.[1] ?? '');
    if (Number.isFinite(extractedNumber) && extractedNumber > 0) {
      keys.add(this.normalizeChapterNumber(extractedNumber));
    }

    const fallbackNumber = Number(index + 1);
    if (!keys.size && Number.isFinite(fallbackNumber) && fallbackNumber > 0) {
      keys.add(this.normalizeChapterNumber(fallbackNumber));
    }

    return [...keys];
  }

  private normalizeChapterNumber(value: number): string {
    return value.toFixed(3).replace(/\.?0+$/, '');
  }

  private isLikelySameSeriesTitle(left: string, right: string): boolean {
    const normalizedLeft = this.normalizeComparableText(left);
    const normalizedRight = this.normalizeComparableText(right);

    if (!normalizedLeft || !normalizedRight) {
      return false;
    }

    return normalizedLeft.includes(normalizedRight) || normalizedRight.includes(normalizedLeft);
  }

  private persistSeriesRelation(manga: SuwayomiManga): void {
    if (!this.currentSeriesId || typeof window === 'undefined') {
      return;
    }

    const relations = this.readSeriesRelations().filter((relation) => relation.komgaSeriesId !== this.currentSeriesId);
    relations.unshift({
      komgaSeriesId: this.currentSeriesId,
      mangaId: manga.id,
      mangaTitle: manga.title,
      sourceId: manga.sourceId,
      updatedAt: new Date().toISOString()
    });

    window.localStorage.setItem(this.seriesRelationStorageKey, JSON.stringify(relations.slice(0, 40)));
  }

  private getStoredSeriesRelation(seriesId: string): SeriesSearchRelation | null {
    return this.readSeriesRelations().find((relation) => relation.komgaSeriesId === seriesId) ?? null;
  }

  private removeStoredSeriesRelation(seriesId: string): void {
    if (!seriesId || typeof window === 'undefined') {
      return;
    }

    const nextRelations = this.readSeriesRelations().filter((relation) => relation.komgaSeriesId !== seriesId);
    window.localStorage.setItem(this.seriesRelationStorageKey, JSON.stringify(nextRelations));
  }

  private readSeriesRelations(): SeriesSearchRelation[] {
    if (typeof window === 'undefined') {
      return [];
    }

    try {
      const rawValue = window.localStorage.getItem(this.seriesRelationStorageKey);
      if (!rawValue) {
        return [];
      }

      const parsedValue = JSON.parse(rawValue);
      return Array.isArray(parsedValue)
        ? parsedValue.filter((relation): relation is SeriesSearchRelation =>
            Boolean(relation?.komgaSeriesId) && Number.isFinite(Number(relation?.mangaId))
          )
        : [];
    } catch {
      window.localStorage.removeItem(this.seriesRelationStorageKey);
      return [];
    }
  }

  private scrollToChaptersPanel(focusHeading = false): void {
    if (typeof window === 'undefined') {
      return;
    }

    requestAnimationFrame(() => {
      this.chaptersPanel?.nativeElement.scrollIntoView({
        behavior: 'smooth',
        block: 'start'
      });

      if (focusHeading) {
        this.chaptersHeading?.nativeElement.focus();
      }
    });
  }
}
