export interface KomgaSeriesMetadata {
  title?: string;
  titleSort?: string;
  summary?: string;
  status?: string;
  readingDirection?: string;
  language?: string;
  genres?: string[];
  tags?: string[];
  ageRating?: number;
  publisher?: string;
  totalBookCount?: number;
  complete?: boolean;
  releaseDate?: string;
}

export interface KomgaSeriesBooksMetadata {
  unreadCount?: number;
  inProgressCount?: number;
  readCount?: number;
}

export interface KomgaSeries {
  id: string;
  libraryId?: string;
  name: string;
  booksCount?: number;
  booksMetadata?: KomgaSeriesBooksMetadata;
  metadata: KomgaSeriesMetadata;
  createdDate?: string;
  lastModifiedDate?: string;
}
