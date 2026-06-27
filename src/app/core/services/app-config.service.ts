import { Injectable } from '@angular/core';
import { AppConfig } from '../models/app-config.model';

@Injectable({
  providedIn: 'root'
})
export class AppConfigService {
  // TODO: This runtime config is acceptable for a private home-hosted setup.
  // TODO: For a public deployment, move Suwayomi calls behind a backend/proxy and keep secrets out of the browser.
  private config: AppConfig = {
    komgaBaseUrl: '/komga',
    suwayomiBaseUrl: '/suwayomi',
    suwayomiUsername: '',
    suwayomiPassword: ''
  };

  async load(): Promise<void> {
    const [runtimeConfig, localOverride] = await Promise.all([
      this.readConfig('/config/app-config.json'),
      this.readConfig('/config/app-config.local.json')
    ]);

    this.config = this.normalizeConfig({
      ...this.config,
      ...runtimeConfig,
      ...localOverride
    });
  }

  getConfig(): AppConfig {
    return this.config;
  }

  getKomgaBaseUrl(): string {
    return this.config.komgaBaseUrl;
  }

  getSuwayomiBaseUrl(): string {
    return this.config.suwayomiBaseUrl;
  }

  getSuwayomiUsername(): string {
    return this.config.suwayomiUsername ?? '';
  }

  getSuwayomiPassword(): string {
    return this.config.suwayomiPassword ?? '';
  }

  private async readConfig(path: string): Promise<Partial<AppConfig>> {
    if (typeof fetch === 'undefined') {
      return {};
    }

    try {
      const response = await fetch(path, {
        cache: 'no-store'
      });

      if (!response.ok) {
        return {};
      }

      return (await response.json()) as Partial<AppConfig>;
    } catch {
      return {};
    }
  }

  private normalizeConfig(config: AppConfig): AppConfig {
    return {
      komgaBaseUrl: this.normalizeBaseUrl(config.komgaBaseUrl || '/komga'),
      suwayomiBaseUrl: this.normalizeBaseUrl(config.suwayomiBaseUrl || '/suwayomi'),
      suwayomiUsername: config.suwayomiUsername?.trim() ?? '',
      suwayomiPassword: config.suwayomiPassword ?? ''
    };
  }

  private normalizeBaseUrl(value: string): string {
    const trimmed = value.trim();
    return trimmed.replace(/\/+$/, '') || '/';
  }
}
