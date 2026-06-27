export interface KomgaBookMetadata {
  title?: string;
  titleSort?: string;
  number?: string;
  numberSort?: number;
  summary?: string;
  releaseDate?: string;
}

export interface KomgaBookReadProgress {
  page?: number;
  completed?: boolean;
  readDate?: string;
  createdDate?: string;
  lastModifiedDate?: string;
}

export interface KomgaBook {
  id: string;
  seriesId?: string;
  seriesTitle?: string;
  name: string;
  number?: string | number;
  createdDate?: string;
  lastModifiedDate?: string;
  fileLastModified?: string;
  media?: {
    pagesCount?: number;
    status?: string;
  };
  readProgress?: KomgaBookReadProgress;
  metadata?: KomgaBookMetadata;
}
