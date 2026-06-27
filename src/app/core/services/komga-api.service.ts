import { HttpClient, HttpErrorResponse, HttpHeaders, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { defer, firstValueFrom, from, Observable, of, throwError } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import { KomgaBook } from '../models/komga-book.model';
import { KomgaLibrary } from '../models/komga-library.model';
import { KomgaPageResponse } from '../models/komga-page-response.model';
import { KomgaPage } from '../models/komga-page.model';
import { KomgaSeries } from '../models/komga-series.model';
import { AuthService } from './auth.service';

type KomgaCollectionResponse<T> = T[] | (Partial<KomgaPageResponse<T>> & { items?: T[] });

interface RequestContext {
  baseUrl: string;
  headers: HttpHeaders;
}

interface PaginationDebugOptions {
  allPagesMessage?: string;
  metadata?: Record<string, unknown>;
  pageLoadedMessage?: string;
}

@Injectable({
  providedIn: 'root'
})
export class KomgaApiService {
  private readonly http = inject(HttpClient);
  private readonly authService = inject(AuthService);

  getLibraries(): Observable<KomgaLibrary[]> {
    return this.requestWithAuth(({ baseUrl, headers }) =>
      this.http
        .get<KomgaCollectionResponse<KomgaLibrary>>(this.buildUrl(baseUrl, '/api/v1/libraries'), {
          headers
        })
        .pipe(
          map((response) => this.extractCollection(response)),
          map((libraries) =>
            libraries.sort((left, right) =>
              (left.displayOrder ?? 0) - (right.displayOrder ?? 0) || left.name.localeCompare(right.name)
            )
          ),
          catchError((error) => this.handleError(error, 'No se pudo cargar la biblioteca.'))
        )
    );
  }

  getMainLibrary(): Observable<KomgaLibrary | null> {
    return this.getLibraries().pipe(
      map((libraries) => {
        const namedLibrary = libraries.find((library) => library.name.trim().toLowerCase() === 'manga');
        return namedLibrary ?? libraries[0] ?? null;
      }),
      catchError((error) => this.handleError(error, 'No se pudo comprobar la biblioteca principal.'))
    );
  }

  getSeries(): Observable<KomgaSeries[]> {
    return this.requestWithAuth(({ baseUrl, headers }) =>
      this.getAllPages<KomgaSeries>(
        (page, size) =>
          this.http.get<KomgaCollectionResponse<KomgaSeries>>(this.buildUrl(baseUrl, '/api/v1/series'), {
            headers,
            params: new HttpParams()
              .set('size', String(size))
              .set('page', String(page))
              .set('sort', 'metadata.titleSort,asc')
          }),
        {
          size: 120,
          allPagesMessage: 'Komga all series loaded'
        }
      )
        .pipe(
          map((seriesList) => seriesList.map((series) => this.decorateSeries(series))),
          catchError((error) => this.handleError(error, 'No se pudieron cargar las series.'))
        )
    );
  }

  findSeriesByTitle(title: string): Observable<KomgaSeries[]> {
    const normalizedTarget = this.normalizeTitle(title);

    return this.getSeries().pipe(
      map((seriesList) =>
        seriesList.filter((series) => {
          const normalizedSeriesTitle = this.normalizeTitle(series.name || series.metadata?.title || '');
          return (
            normalizedSeriesTitle.includes(normalizedTarget) ||
            normalizedTarget.includes(normalizedSeriesTitle)
          );
        })
      ),
      catchError((error) => this.handleError(error, 'No se pudo comprobar la biblioteca.'))
    );
  }

  getSeriesById(seriesId: string): Observable<KomgaSeries> {
    return this.requestWithAuth(({ baseUrl, headers }) =>
      this.http
        .get<KomgaSeries>(this.buildUrl(baseUrl, `/api/v1/series/${seriesId}`), {
          headers
        })
        .pipe(
          map((series) => this.decorateSeries(series)),
          catchError((error) => this.handleError(error, 'No se pudo abrir la serie seleccionada.'))
        )
    );
  }

  getBooksBySeries(seriesId: string): Observable<KomgaBook[]> {
    return this.requestWithAuth(({ baseUrl, headers }) =>
      this.getAllPages<KomgaBook>(
        (page, size) =>
          this.http.get<KomgaCollectionResponse<KomgaBook>>(
            this.buildUrl(baseUrl, `/api/v1/series/${seriesId}/books`),
            {
              headers,
              params: new HttpParams()
                .set('size', String(size))
                .set('page', String(page))
                .set('sort', 'metadata.numberSort,asc')
            }
          ),
        {
          size: 300,
          pageLoadedMessage: 'Komga books page loaded',
          allPagesMessage: 'Komga all books loaded',
          metadata: {
            seriesId
          }
        }
      )
        .pipe(
          map((books) => books.map((book) => this.decorateBook(book))),
          map((books) => this.sortBooksForReading(books)),
          catchError((error) => this.handleError(error, 'No se pudieron cargar los capitulos de esta serie.'))
        )
    );
  }

  getBookPages(bookId: string): Observable<KomgaPage[]> {
    return this.requestWithAuth(({ baseUrl, headers }) =>
      this.http
        .get<KomgaCollectionResponse<KomgaPage>>(this.buildUrl(baseUrl, `/api/v1/books/${bookId}/pages`), {
          headers
        })
        .pipe(
          map((response) => this.extractCollection(response)),
          map((pages) => pages.map((page, index) => this.decoratePage(baseUrl, bookId, page, index))),
          catchError((error) => this.handleError(error, 'No se pudieron cargar las paginas de este capitulo.'))
        )
    );
  }

  getBookById(bookId: string): Observable<KomgaBook> {
    return this.requestWithAuth(({ baseUrl, headers }) =>
      this.http
        .get<KomgaBook>(this.buildUrl(baseUrl, `/api/v1/books/${bookId}`), {
          headers
        })
        .pipe(
          map((book) => this.decorateBook(book)),
          catchError((error) => this.handleError(error, 'No se pudo abrir el capitulo seleccionado.'))
        )
    );
  }

  getOnDeckBooks(): Observable<KomgaBook[]> {
    return this.requestWithAuth(({ baseUrl, headers }) =>
      this.getAllPages<KomgaBook>(
        (page, size) =>
          this.http.get<KomgaCollectionResponse<KomgaBook>>(this.buildUrl(baseUrl, '/api/v1/books/ondeck'), {
            headers,
            params: new HttpParams()
              .set('size', String(size))
              .set('page', String(page))
          }),
        {
          size: 50,
          allPagesMessage: 'Komga all on deck books loaded'
        }
      )
        .pipe(
          map((books) => books.map((book) => this.decorateBook(book))),
          catchError((error) => this.handleError(error, 'No se pudieron cargar las lecturas recientes.'))
        )
    );
  }

  getInProgressBooks(): Observable<KomgaBook[]> {
    return this.requestWithAuth(({ baseUrl, headers }) =>
      this.getAllPages<KomgaBook>(
        (page, size) =>
          this.http.get<KomgaCollectionResponse<KomgaBook>>(this.buildUrl(baseUrl, '/api/v1/books'), {
            headers,
            params: new HttpParams()
              .set('read_status', 'IN_PROGRESS')
              .set('size', String(size))
              .set('page', String(page))
          }),
        {
          size: 50,
          allPagesMessage: 'Komga all in progress books loaded'
        }
      )
        .pipe(
          map((books) => books.map((book) => this.decorateBook(book))),
          catchError((error) => this.handleError(error, 'No se pudieron cargar tus lecturas en curso.'))
        )
    );
  }

  markBookProgress(bookId: string, page: number, completed: boolean): Observable<void> {
    return this.requestWithAuth(({ baseUrl, headers }) =>
      this.http
        .patch<void>(
          this.buildUrl(baseUrl, `/api/v1/books/${bookId}/read-progress`),
          {
            page,
            completed
          },
          {
            headers: headers.set('Content-Type', 'application/json')
          }
        )
        .pipe(catchError((error) => this.handleError(error, 'No se pudo guardar el progreso de lectura.')))
    );
  }

  scanLibrary(libraryId: string, deep = false): Observable<void> {
    const params = deep ? new HttpParams().set('deep', 'true') : undefined;

    return this.requestWithAuth(({ baseUrl, headers }) =>
      this.http
        .post<void>(
          this.buildUrl(baseUrl, `/api/v1/libraries/${libraryId}/scan`),
          {},
          { headers, params }
        )
        .pipe(catchError((error) => this.handleError(error, 'No se pudo actualizar la biblioteca.')))
    );
  }

  verifyDownloadedChaptersInLibrary(
    mangaTitle: string,
    expectedChapterNames: string[],
    expectedChapterNumbers: number[],
    komgaSeriesId?: string,
    bookCountBeforeDownload?: number
  ): Observable<{
    found: boolean;
    komgaSeriesId?: string;
    bookCountAfterScan?: number;
  }> {
    const normalizedExpectedNames = expectedChapterNames
      .map((name) => this.normalizeTitle(name))
      .filter(Boolean);
    const normalizedExpectedNumbers = expectedChapterNumbers
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0);

    const candidateSeries$ = komgaSeriesId
      ? this.getSeriesById(komgaSeriesId).pipe(
          map((series) => [series]),
          catchError(() => this.findSeriesByTitle(mangaTitle))
        )
      : this.findSeriesByTitle(mangaTitle);

    return candidateSeries$.pipe(
      map((seriesCandidates) => seriesCandidates.slice(0, 5)),
      switchMap((seriesCandidates) => {
        if (!seriesCandidates.length) {
          return of({
            found: false
          });
        }

        return from(
          Promise.all(
            seriesCandidates.map(async (series) => ({
              seriesId: series.id,
              books: await firstValueFrom(this.getBooksBySeries(series.id))
            }))
          )
        ).pipe(
          map((results) => {
            for (const result of results) {
              const books = result.books ?? [];
              const normalizedBookNames = books.map((book) =>
                this.normalizeTitle(book.name || book.metadata?.title || '')
              );
              const normalizedBookNumbers = books
                .map((book) => Number(book.number ?? book.metadata?.number ?? 0))
                .filter((value) => Number.isFinite(value) && value > 0);

              const matchedNameCount = normalizedExpectedNames.filter((expectedName) =>
                normalizedBookNames.some(
                  (bookName) => bookName.includes(expectedName) || expectedName.includes(bookName)
                )
              ).length;
              const matchedNumberCount = normalizedExpectedNumbers.filter((expectedNumber) =>
                normalizedBookNumbers.includes(expectedNumber)
              ).length;
              const countIncreased =
                typeof bookCountBeforeDownload === 'number' && books.length > bookCountBeforeDownload;

              const enoughEvidence =
                countIncreased ||
                matchedNameCount >= Math.min(2, Math.max(1, normalizedExpectedNames.length)) ||
                matchedNumberCount >= Math.min(2, Math.max(1, normalizedExpectedNumbers.length));

              if (enoughEvidence) {
                return {
                  found: true,
                  komgaSeriesId: result.seriesId,
                  bookCountAfterScan: books.length
                };
              }
            }

            return {
              found: false
            };
          })
        );
      }),
      catchError((error) =>
        this.handleError(error, 'No se pudo comprobar si los capitulos ya estan en la biblioteca.')
      )
    );
  }

  getSeriesThumbnail(seriesId: string): Observable<Blob> {
    return this.requestWithAuth(({ baseUrl }) =>
      this.http
        .get(this.buildUrl(baseUrl, `/api/v1/series/${seriesId}/thumbnail`), {
          headers: this.getImageHeaders(),
          responseType: 'blob'
        })
        .pipe(catchError((error) => this.handleError(error, 'No se pudo cargar la portada de la serie.')))
    );
  }

  getBookPageImage(bookId: string, pageNumber: number): Observable<Blob> {
    return this.requestWithAuth(({ baseUrl }) =>
      this.http
        .get(this.buildUrl(baseUrl, `/api/v1/books/${bookId}/pages/${pageNumber}`), {
          headers: this.getImageHeaders(),
          responseType: 'blob'
        })
        .pipe(catchError((error) => this.handleError(error, 'No se pudo cargar la pagina seleccionada.')))
    );
  }

  private requestWithAuth<T>(factory: (context: RequestContext) => Observable<T>): Observable<T> {
    return defer(() => {
      const baseUrl = this.authService.getBaseUrl();
      const headers = this.authService.getAuthHeaders();

      if (!baseUrl || !headers.has('Authorization')) {
        return throwError(() => new Error('Inicia sesion para acceder a tu biblioteca.'));
      }

      return factory({ baseUrl, headers });
    });
  }

  private buildUrl(baseUrl: string, path: string): string {
    return `${baseUrl}${path}`;
  }

  private getAllPages<T>(
    fetchPage: (page: number, size: number) => Observable<KomgaCollectionResponse<T>>,
    options: {
      size?: number;
      debug?: PaginationDebugOptions;
      allPagesMessage?: string;
      metadata?: Record<string, unknown>;
      pageLoadedMessage?: string;
    } = {}
  ): Observable<T[]> {
    return defer(() => from(this.collectAllPages(fetchPage, options)));
  }

  private getImageHeaders(): HttpHeaders {
    const authHeaders = this.authService.getAuthHeaders();
    const authorization = authHeaders.get('Authorization');

    let headers = new HttpHeaders({
      Accept: 'image/jpeg,image/png,image/webp,image/*,*/*'
    });

    if (authorization) {
      headers = headers.set('Authorization', authorization);
    }

    return headers;
  }

  private extractCollection<T>(response: KomgaCollectionResponse<T>): T[] {
    if (Array.isArray(response)) {
      return response;
    }

    if (Array.isArray(response.content)) {
      return response.content;
    }

    if (Array.isArray(response.items)) {
      return response.items;
    }

    return [];
  }

  private async collectAllPages<T>(
    fetchPage: (page: number, size: number) => Observable<KomgaCollectionResponse<T>>,
    options: {
      size?: number;
      debug?: PaginationDebugOptions;
      allPagesMessage?: string;
      metadata?: Record<string, unknown>;
      pageLoadedMessage?: string;
    }
  ): Promise<T[]> {
    const size = options.size ?? 300;
    const metadata = options.metadata ?? options.debug?.metadata ?? {};
    const pageLoadedMessage = options.pageLoadedMessage ?? options.debug?.pageLoadedMessage ?? 'Komga page loaded';
    const allPagesMessage = options.allPagesMessage ?? options.debug?.allPagesMessage ?? 'Komga all pages loaded';
    const items: T[] = [];
    let currentPage = 0;

    while (true) {
      const response = await firstValueFrom(fetchPage(currentPage, size));
      const pageItems = this.extractCollection(response);
      const totalPages = !Array.isArray(response) ? response.totalPages : undefined;
      const totalElements = !Array.isArray(response) ? response.totalElements : undefined;
      const last = !Array.isArray(response) ? response.last : undefined;
      const responseSize = !Array.isArray(response) ? response.size : undefined;
      const responseNumber = !Array.isArray(response) ? response.number : undefined;

      items.push(...pageItems);

      const effectivePage = Number.isFinite(responseNumber) ? Number(responseNumber) : currentPage;
      const effectiveSize = Number.isFinite(responseSize) && Number(responseSize) > 0 ? Number(responseSize) : size;
      const isLastPage =
        Array.isArray(response) ||
        last === true ||
        (typeof totalPages === 'number' && effectivePage + 1 >= totalPages) ||
        pageItems.length < effectiveSize;

      if (isLastPage) {
        break;
      }

      currentPage = effectivePage + 1;
    }

    return items;
  }

  private decorateSeries(series: KomgaSeries): KomgaSeries {
    return {
      ...series,
      name: series.name || series.metadata?.title || 'Serie sin titulo'
    };
  }

  private decorateBook(book: KomgaBook): KomgaBook {
    return {
      ...book,
      name: book.name || book.metadata?.title || `Capitulo ${book.number ?? '?'}`,
      seriesTitle: book.seriesTitle
    };
  }

  private sortBooksForReading(books: KomgaBook[]): KomgaBook[] {
    return [...books]
      .map((book, index) => ({ book, index }))
      .sort((left, right) => {
        const leftSortNumber = this.getBookSortNumber(left.book);
        const rightSortNumber = this.getBookSortNumber(right.book);

        if (leftSortNumber !== null && rightSortNumber !== null && leftSortNumber !== rightSortNumber) {
          return leftSortNumber - rightSortNumber;
        }

        if (leftSortNumber !== null && rightSortNumber === null) {
          return -1;
        }

        if (leftSortNumber === null && rightSortNumber !== null) {
          return 1;
        }

        const leftDate = Date.parse(
          left.book.metadata?.releaseDate ?? left.book.createdDate ?? left.book.lastModifiedDate ?? ''
        );
        const rightDate = Date.parse(
          right.book.metadata?.releaseDate ?? right.book.createdDate ?? right.book.lastModifiedDate ?? ''
        );

        if (!Number.isNaN(leftDate) && !Number.isNaN(rightDate) && leftDate !== rightDate) {
          return leftDate - rightDate;
        }

        const leftTitle = left.book.metadata?.titleSort || left.book.metadata?.title || left.book.name || '';
        const rightTitle = right.book.metadata?.titleSort || right.book.metadata?.title || right.book.name || '';
        const titleComparison = leftTitle.localeCompare(rightTitle, undefined, {
          numeric: true,
          sensitivity: 'base'
        });

        if (titleComparison !== 0) {
          return titleComparison;
        }

        return left.index - right.index;
      })
      .map(({ book }) => book);
  }

  private getBookSortNumber(book: KomgaBook): number | null {
    const rawValues = [book.metadata?.numberSort, book.metadata?.number, book.number];

    for (const rawValue of rawValues) {
      const parsedValue = Number(rawValue);
      if (Number.isFinite(parsedValue)) {
        return parsedValue;
      }
    }

    return null;
  }

  private decoratePage(baseUrl: string, bookId: string, page: KomgaPage, index: number): KomgaPage {
    const pageNumber = page.number ?? index + 1;

    return {
      ...page,
      number: pageNumber,
      url: this.buildUrl(baseUrl, `/api/v1/books/${bookId}/pages/${pageNumber}`)
    };
  }

  private normalizeTitle(value: string): string {
    return value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private handleError(error: unknown, fallbackMessage: string): Observable<never> {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return throwError(
          () => new Error('No se pudo conectar con la biblioteca. Intentalo de nuevo en un momento.')
        );
      }

      if (error.status === 401) {
        return throwError(() => new Error('No hemos podido acceder a la biblioteca con tu sesion actual.'));
      }

      if (error.status === 403) {
        return throwError(() => new Error('Tu cuenta no tiene permiso para acceder a este contenido.'));
      }

      if (error.status === 404) {
        return throwError(() => new Error('No hemos encontrado el contenido que estabas buscando en la biblioteca.'));
      }
    }

    return throwError(() => new Error(fallbackMessage));
  }
}
