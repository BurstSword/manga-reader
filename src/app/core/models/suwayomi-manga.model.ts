export interface SuwayomiManga {
  id: number;
  title: string;
  url: string;
  thumbnailUrl?: string | null;
  sourceId: string;
  inLibrary: boolean;
  initialized: boolean;
}
