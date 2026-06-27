import { SuwayomiManga } from './suwayomi-manga.model';

export interface SuwayomiSourceSearchPage {
  mangas: SuwayomiManga[];
  hasNextPage: boolean;
}
