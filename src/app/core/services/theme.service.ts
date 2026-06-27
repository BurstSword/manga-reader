import { DOCUMENT } from '@angular/common';
import { inject, Injectable, signal } from '@angular/core';

export type ThemePreference = 'system' | 'dark' | 'light';
export type EffectiveTheme = 'dark' | 'light';

@Injectable({
  providedIn: 'root'
})
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly storageKey = 'manga-reader.theme';
  private readonly preferenceSignal = signal<ThemePreference>('system');
  private readonly effectiveThemeSignal = signal<EffectiveTheme>('dark');
  private mediaQueryList: MediaQueryList | null = null;
  private readonly mediaQueryListener = () => {
    if (this.preferenceSignal() === 'system') {
      this.applyTheme();
    }
  };

  readonly preference = this.preferenceSignal.asReadonly();
  readonly effectiveTheme = this.effectiveThemeSignal.asReadonly();

  init(): void {
    this.setupSystemThemeListener();
    this.preferenceSignal.set(this.readStoredPreference());
    this.applyTheme();
  }

  getThemePreference(): ThemePreference {
    return this.preferenceSignal();
  }

  setThemePreference(preference: ThemePreference): void {
    this.preferenceSignal.set(preference);
    this.storePreference(preference);
    this.applyTheme();
  }

  getEffectiveTheme(): EffectiveTheme {
    return this.effectiveThemeSignal();
  }

  applyTheme(): void {
    const preference = this.preferenceSignal();
    const effectiveTheme = this.resolveEffectiveTheme(preference);
    const root = this.document.documentElement;

    this.effectiveThemeSignal.set(effectiveTheme);
    root.setAttribute('data-theme', effectiveTheme);
    root.setAttribute('data-theme-preference', preference);
    root.style.colorScheme = effectiveTheme;

    this.updateThemeColorMeta(effectiveTheme);
  }

  private resolveEffectiveTheme(preference: ThemePreference): EffectiveTheme {
    if (preference === 'dark' || preference === 'light') {
      return preference;
    }

    return this.prefersDarkMode() ? 'dark' : 'light';
  }

  private readStoredPreference(): ThemePreference {
    if (typeof window === 'undefined') {
      return 'system';
    }

    const storedPreference = window.localStorage.getItem(this.storageKey);
    if (storedPreference === 'dark' || storedPreference === 'light' || storedPreference === 'system') {
      return storedPreference;
    }

    if (storedPreference !== null) {
      window.localStorage.removeItem(this.storageKey);
    }

    return 'system';
  }

  private storePreference(preference: ThemePreference): void {
    if (typeof window === 'undefined') {
      return;
    }

    window.localStorage.setItem(this.storageKey, preference);
  }

  private setupSystemThemeListener(): void {
    if (typeof window === 'undefined' || !window.matchMedia) {
      return;
    }

    const nextMediaQueryList = window.matchMedia('(prefers-color-scheme: dark)');
    if (this.mediaQueryList === nextMediaQueryList) {
      return;
    }

    if (this.mediaQueryList) {
      this.mediaQueryList.removeEventListener?.('change', this.mediaQueryListener);
      this.mediaQueryList.removeListener?.(this.mediaQueryListener);
    }

    this.mediaQueryList = nextMediaQueryList;
    this.mediaQueryList.addEventListener?.('change', this.mediaQueryListener);
    this.mediaQueryList.addListener?.(this.mediaQueryListener);
  }

  private prefersDarkMode(): boolean {
    return this.mediaQueryList?.matches ?? false;
  }

  private updateThemeColorMeta(theme: EffectiveTheme): void {
    const themeColorMeta = this.document.querySelector('meta[name="theme-color"]');
    const nextThemeColor = theme === 'light' ? '#f4eee6' : '#070910';
    themeColorMeta?.setAttribute('content', nextThemeColor);
  }
}
