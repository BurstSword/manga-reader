export interface SuwayomiSource {
  id: string;
  name: string;
  displayName: string;
  lang: string;
  isNsfw: boolean;
  supportsLatest: boolean;
  extension?: {
    name: string;
    isInstalled: boolean;
  };
}
