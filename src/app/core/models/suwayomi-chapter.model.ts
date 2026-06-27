export interface SuwayomiChapter {
  id: number;
  name: string;
  chapterNumber: number;
  mangaId: number;
  isDownloaded: boolean;
  isRead: boolean;
  lastPageRead: number;
  pageCount: number;
  scanlator?: string | null;
  sourceOrder: number;
  uploadDate?: string;
}
