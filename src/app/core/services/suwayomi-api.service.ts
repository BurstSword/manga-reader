import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { concatMap, from, last, map, Observable, of, throwError, TimeoutError, timeout } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { SuwayomiChapter } from '../models/suwayomi-chapter.model';
import { SuwayomiDownloadStatus } from '../models/suwayomi-download-status.model';
import { SuwayomiManga } from '../models/suwayomi-manga.model';
import { SuwayomiSource } from '../models/suwayomi-source.model';
import { SuwayomiSourceSearchPage } from '../models/suwayomi-source-search-page.model';
import { AppConfigService } from './app-config.service';

interface GraphqlEnvelope<T> {
  data?: T;
  errors?: Array<{ message?: string }>;
}

interface GraphqlRequestOptions {
  timeoutMs?: number;
}

type MaybeCollection<T> = T[] | { nodes?: T[]; items?: T[]; mangas?: T[]; chapters?: T[] };

const TEST_CONNECTION_QUERY = `
  query TestConnection {
    __typename
  }
`;

const GET_SOURCES_QUERY = `
  query GetSources {
    sources(first: 200) {
      nodes {
        id
        name
        displayName
        lang
        isNsfw
        supportsLatest
        extension {
          name
          isInstalled
        }
      }
    }
  }
`;

const SEARCH_MANGA_QUERY = `
  mutation SearchSource($source: LongString!, $query: String!, $page: Int!) {
    fetchSourceManga(
      input: {
        source: $source
        query: $query
        page: $page
        type: SEARCH
        filters: []
      }
    ) {
      hasNextPage
      mangas {
        id
        title
        url
        thumbnailUrl
        sourceId
        inLibrary
        initialized
      }
    }
  }
`;

const GET_MANGA_DETAILS_QUERY = `
  query GetMangaDetails($mangaId: Int!) {
    manga(id: $mangaId) {
      id
      title
      url
      thumbnailUrl
      sourceId
      inLibrary
      initialized
    }
  }
`;

const ADD_MANGA_TO_LIBRARY_MUTATION = `
  mutation AddMangaToLibrary($id: Int!) {
    updateManga(
      input: {
        id: $id
        patch: {
          inLibrary: true
        }
      }
    ) {
      manga {
        id
        title
        url
        thumbnailUrl
        sourceId
        inLibrary
        initialized
      }
    }
  }
`;

const FETCH_CHAPTERS_MUTATION = `
  mutation FetchChapters($mangaId: Int!) {
    fetchChapters(
      input: {
        mangaId: $mangaId
      }
    ) {
      chapters {
        id
        name
        chapterNumber
        mangaId
        isDownloaded
        isRead
        lastPageRead
        pageCount
        scanlator
        sourceOrder
        uploadDate
      }
    }
  }
`;

const DOWNLOAD_CHAPTER_MUTATION = `
  mutation DownloadChapter($id: Int!) {
    enqueueChapterDownload(
      input: {
        id: $id
      }
    ) {
      downloadStatus {
        state
        queue {
          state
          progress
          chapter {
            id
            name
          }
          manga {
            id
            title
          }
        }
      }
    }
  }
`;

const DOWNLOAD_CHAPTERS_MUTATION = `
  mutation DownloadChapters($ids: [Int!]!) {
    enqueueChapterDownloads(
      input: {
        ids: $ids
      }
    ) {
      downloadStatus {
        state
        queue {
          state
          progress
          chapter {
            id
            name
          }
          manga {
            id
            title
          }
        }
      }
    }
  }
`;

const START_DOWNLOADER_MUTATION = `
  mutation StartDownloader {
    startDownloader(input: {}) {
      downloadStatus {
        state
      }
    }
  }
`;

const GET_DOWNLOAD_STATUS_QUERY = `
  query GetDownloadStatus {
    downloadStatus {
      state
      queue {
        state
        progress
        chapter {
          id
          name
        }
        manga {
          id
          title
        }
      }
    }
  }
`;

@Injectable({
  providedIn: 'root'
})
export class SuwayomiApiService {
  private readonly http = inject(HttpClient);
  private readonly appConfig = inject(AppConfigService);
  private readonly defaultGraphqlTimeoutMs = 45_000;
  private readonly downloadGraphqlTimeoutMs = 120_000;
  private readonly downloadChunkSize = 50;

  graphql<T>(query: string, variables?: Record<string, unknown>, options?: GraphqlRequestOptions): Observable<T> {
    return this.http
      .post<GraphqlEnvelope<T>>(
        `${this.appConfig.getSuwayomiBaseUrl()}/api/graphql`,
        {
          query,
          variables: variables ?? {}
        },
        {
          headers: this.getHeaders()
        }
      )
      .pipe(
        timeout({
          first: options?.timeoutMs ?? this.defaultGraphqlTimeoutMs
        }),
        map((response) => {
          if (response.errors?.length) {
            const message = response.errors.map((error) => error.message).filter(Boolean).join(' | ');
            console.error('La peticion del buscador devolvio errores', message || response.errors.length);
            throw new Error(message || 'No se pudo completar la busqueda ahora mismo.');
          }

          if (!response.data) {
            throw new Error('No se pudo completar la busqueda ahora mismo.');
          }

          return response.data;
        }),
        catchError((error) => this.handleError(error, 'No se pudo completar la busqueda ahora mismo.'))
      );
  }

  testConnection(): Observable<boolean> {
    return this.graphql<Record<string, unknown>>(TEST_CONNECTION_QUERY).pipe(
      map(() => true),
      catchError(() => of(false))
    );
  }

  getSources(): Observable<SuwayomiSource[]> {
    return this.graphql<{ sources?: { nodes?: SuwayomiSource[] } }>(GET_SOURCES_QUERY).pipe(
      map((response) => response.sources?.nodes ?? []),
      map((sources) => sources.map((source) => this.decorateSource(source))),
      catchError((error) => this.handleError(error, 'No se pudo cargar la lista de fuentes.'))
    );
  }

  searchManga(sourceId: string, searchTerm: string, page = 1): Observable<SuwayomiSourceSearchPage> {
    if (!sourceId?.trim() || sourceId === '0') {
      return throwError(() => new Error('No se pudo preparar esta busqueda.'));
    }

    return this.graphql<{
      fetchSourceManga?: { mangas?: SuwayomiManga[]; hasNextPage?: boolean };
    }>(SEARCH_MANGA_QUERY, {
      source: sourceId,
      query: searchTerm,
      page
    }).pipe(
      map((response) => ({
        mangas: (response.fetchSourceManga?.mangas ?? []).map((manga) => this.decorateManga(manga)),
        hasNextPage: Boolean(response.fetchSourceManga?.hasNextPage)
      })),
      catchError((error) => this.handleError(error, 'No se pudo buscar en Suwayomi.'))
    );
  }

  fetchManga(mangaId: number): Observable<SuwayomiManga> {
    return this.graphql<{ manga?: SuwayomiManga }>(GET_MANGA_DETAILS_QUERY, {
      mangaId
    }).pipe(
      map((response) => {
        if (!response.manga) {
          throw new Error('Suwayomi did not return manga details.');
        }

        return this.decorateManga(response.manga);
      }),
      catchError((error) => this.handleError(error, 'No se pudo cargar el detalle del manga.'))
    );
  }

  getMangaDetails(mangaId: number): Observable<SuwayomiManga> {
    return this.fetchManga(mangaId);
  }

  addMangaToLibrary(mangaId: number): Observable<SuwayomiManga> {
    return this.graphql<{ updateManga?: { manga?: SuwayomiManga } }>(ADD_MANGA_TO_LIBRARY_MUTATION, {
      id: mangaId
    }).pipe(
      map((response) => {
        const manga = response.updateManga?.manga;
        if (!manga) {
          throw new Error('Suwayomi did not return the updated manga.');
        }

        return this.decorateManga(manga);
      }),
      catchError((error) => this.handleError(error, 'No se pudo añadir el manga a la biblioteca.'))
    );
  }

  fetchChapters(mangaId: number): Observable<SuwayomiChapter[]> {
    return this.graphql<{
      fetchChapters?: { chapters?: SuwayomiChapter[] };
    }>(FETCH_CHAPTERS_MUTATION, {
      mangaId
    }).pipe(
      map((response) => response.fetchChapters?.chapters ?? []),
      map((chapters) => chapters.map((chapter) => this.decorateChapter(chapter))),
      catchError((error) => this.handleError(error, 'No se pudieron cargar los capítulos.'))
    );
  }

  downloadChapter(chapterId: number): Observable<boolean> {
    if (!Number.isFinite(chapterId) || chapterId <= 0) {
      return throwError(() => new Error('No valid chapter to download.'));
    }

    return this.graphql<{ enqueueChapterDownload?: { downloadStatus?: { state?: string } } }>(
      DOWNLOAD_CHAPTER_MUTATION,
      {
        id: chapterId
      },
      {
        timeoutMs: this.downloadGraphqlTimeoutMs
      }
    ).pipe(
      map(() => true),
      catchError((error) => this.handleDownloadError(error, 'No se pudo enviar la descarga.'))
    );
  }

  downloadChapters(chapterIds: number[]): Observable<boolean> {
    const validChapterIds = chapterIds
      .map((chapterId) => Number(chapterId))
      .filter((chapterId) => Number.isFinite(chapterId) && chapterId > 0);

    if (!validChapterIds.length || validChapterIds.length !== chapterIds.length) {
      return throwError(() => new Error('No valid chapters to download.'));
    }

    return this.graphql<{ enqueueChapterDownloads?: { downloadStatus?: { state?: string } } }>(
      DOWNLOAD_CHAPTERS_MUTATION,
      {
        ids: validChapterIds
      },
      {
        timeoutMs: this.downloadGraphqlTimeoutMs
      }
    ).pipe(
      map(() => true),
      catchError((error) => this.handleDownloadError(error, 'No se pudo enviar la descarga.'))
    );
  }

  queueChapterDownloads(chapterIds: number[]): Observable<boolean> {
    const validChapterIds = chapterIds
      .map((chapterId) => Number(chapterId))
      .filter((chapterId) => Number.isFinite(chapterId) && chapterId > 0);

    if (!validChapterIds.length || validChapterIds.length !== chapterIds.length) {
      return throwError(() => new Error('No valid chapters to download.'));
    }

    const chunks = this.chunkNumbers(validChapterIds, this.downloadChunkSize);

    return from(chunks).pipe(
      concatMap((chunk) => (chunk.length === 1 ? this.downloadChapter(chunk[0]) : this.downloadChapters(chunk))),
      last(undefined, true),
      catchError((error) => this.handleDownloadError(error, 'No se pudo enviar la descarga.'))
    );
  }

  startDownloader(): Observable<boolean> {
    return this.graphql<{ startDownloader?: { downloadStatus?: { state?: string } } }>(
      START_DOWNLOADER_MUTATION,
      undefined,
      {
        timeoutMs: this.downloadGraphqlTimeoutMs
      }
    ).pipe(
      map(() => true),
      catchError((error) => this.handleDownloadError(error, 'No se pudo iniciar el descargador.'))
    );
  }

  getDownloadStatus(): Observable<SuwayomiDownloadStatus> {
    return this.graphql<{ downloadStatus?: SuwayomiDownloadStatus }>(GET_DOWNLOAD_STATUS_QUERY).pipe(
      map((response) => ({
        state: response.downloadStatus?.state,
        queue: response.downloadStatus?.queue ?? []
      })),
      catchError((error) => this.handleError(error, 'No se pudo comprobar el estado de la descarga.'))
    );
  }

  getThumbnailBlob(thumbnailUrl: string): Observable<Blob> {
    const assetUrl = this.buildSuwayomiAssetUrl(thumbnailUrl);
    const headers = assetUrl.startsWith(this.appConfig.getSuwayomiBaseUrl()) ? this.getHeaders() : new HttpHeaders();

    return this.http
      .get(assetUrl, {
        headers,
        responseType: 'blob'
      })
      .pipe(
        catchError((error) => this.handleError(error, 'No se pudo cargar la portada del manga.'))
      );
  }

  debugFieldNames(): Observable<unknown> {
    return this.graphql<unknown>(`
      query DebugFieldNames {
        __type(name: "Query") {
          fields {
            name
          }
        }
      }
    `);
  }

  debugMutationFields(): Observable<unknown> {
    return this.graphql<unknown>(`
      query DebugMutationFields {
        __type(name: "Mutation") {
          fields {
            name
          }
        }
      }
    `);
  }

  private buildSuwayomiAssetUrl(url: string): string {
    const baseUrl = this.appConfig.getSuwayomiBaseUrl().replace(/\/+$/, '');
    const trimmedUrl = url.trim();

    if (!trimmedUrl) {
      return trimmedUrl;
    }

    if (trimmedUrl.startsWith(baseUrl)) {
      return trimmedUrl;
    }

    if (trimmedUrl.startsWith('http://localhost:4567/') || trimmedUrl.startsWith('http://127.0.0.1:4567/')) {
      const parsed = new URL(trimmedUrl);
      return `${baseUrl}${parsed.pathname}${parsed.search}`;
    }

    if (trimmedUrl.startsWith('/api/')) {
      return `${baseUrl}${trimmedUrl}`;
    }

    if (/^https?:\/\//i.test(trimmedUrl)) {
      return trimmedUrl;
    }

    if (trimmedUrl.startsWith('/')) {
      return `${baseUrl}${trimmedUrl}`;
    }

    return `${baseUrl}/${trimmedUrl.replace(/^\.?\//, '')}`;
  }

  private getHeaders(): HttpHeaders {
    const username = this.appConfig.getSuwayomiUsername();
    const password = this.appConfig.getSuwayomiPassword();
    let headers = new HttpHeaders({
      Accept: 'application/json',
      'Content-Type': 'application/json'
    });

    if (username || password) {
      headers = headers.set('Authorization', `Basic ${this.toBase64(`${username}:${password}`)}`);
    }

    return headers;
  }

  private extractGraphCollection<T>(value: MaybeCollection<T> | undefined): T[] {
    if (!value) {
      return [];
    }

    if (Array.isArray(value)) {
      return value;
    }

    if (Array.isArray(value.nodes)) {
      return value.nodes;
    }

    if (Array.isArray(value.items)) {
      return value.items;
    }

    if (Array.isArray(value.mangas)) {
      return value.mangas;
    }

    if (Array.isArray(value.chapters)) {
      return value.chapters;
    }

    return [];
  }

  private decorateSource(source: SuwayomiSource): SuwayomiSource {
    return {
      ...source,
      name: source.name || 'Fuente sin nombre',
      displayName: source.displayName || source.name || 'Fuente sin nombre',
      lang: source.lang || '',
      isNsfw: Boolean(source.isNsfw),
      supportsLatest: Boolean(source.supportsLatest)
    };
  }

  private decorateManga(manga: SuwayomiManga): SuwayomiManga {
    return {
      ...manga,
      title: manga.title || 'Manga sin titulo',
      url: manga.url || '',
      sourceId: manga.sourceId || '',
      inLibrary: Boolean(manga.inLibrary),
      initialized: Boolean(manga.initialized)
    };
  }

  private decorateChapter(chapter: SuwayomiChapter): SuwayomiChapter {
    return {
      ...chapter,
      name: chapter.name || `Capitulo ${chapter.chapterNumber ?? '?'}`,
      chapterNumber: chapter.chapterNumber ?? 0,
      mangaId: chapter.mangaId ?? 0,
      isDownloaded: Boolean(chapter.isDownloaded),
      isRead: Boolean(chapter.isRead),
      lastPageRead: chapter.lastPageRead ?? 0,
      pageCount: chapter.pageCount ?? 0,
      sourceOrder: chapter.sourceOrder ?? 0
    };
  }

  private toBase64(value: string): string {
    const bytes = new TextEncoder().encode(value);
    const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
    return btoa(binary);
  }

  private chunkNumbers(values: number[], chunkSize: number): number[][] {
    const chunks: number[][] = [];

    for (let index = 0; index < values.length; index += chunkSize) {
      chunks.push(values.slice(index, index + chunkSize));
    }

    return chunks;
  }

  private handleDownloadError(error: unknown, fallbackMessage: string): Observable<never> {
    if (error instanceof TimeoutError) {
      return throwError(() => new Error('La descarga esta tardando mas de lo normal. Revisa Actividad en un momento.'));
    }

    if (error instanceof Error && /timed out waiting/i.test(error.message)) {
      return throwError(() => new Error('La descarga esta tardando mas de lo normal. Revisa Actividad en un momento.'));
    }

    return this.handleError(error, fallbackMessage);
  }

  private handleError(error: unknown, fallbackMessage: string): Observable<never> {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return throwError(
          () => new Error('El buscador no esta disponible ahora mismo.')
        );
      }

      if (error.status === 401 || error.status === 403) {
        return throwError(() => new Error('No hemos podido acceder al buscador ahora mismo.'));
      }

      if (error.status >= 500) {
        return throwError(() => new Error('El buscador no esta disponible ahora mismo.'));
      }
    }

    if (error instanceof Error) {
      const message = error.message?.trim();
      if (
        message &&
        !/graphql|suwayomi|endpoint|token|credentials|localhost|source id|empty graphql response/i.test(message)
      ) {
        return throwError(() => new Error(message));
      }
    }

    return throwError(() => new Error(fallbackMessage));
  }
}
