import { Injectable, computed, signal } from '@angular/core';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

@Injectable({
  providedIn: 'root'
})
export class PwaInstallService {
  private deferredPrompt: BeforeInstallPromptEvent | null = null;

  readonly hasInstallPrompt = signal(false);
  readonly isInstalled = signal(this.checkStandalone());
  readonly serviceWorkerSupported = signal(this.checkServiceWorkerSupport());
  readonly hasActiveServiceWorker = signal(false);
  readonly isInstallable = computed(() => this.hasInstallPrompt() && !this.isInstalled());

  constructor() {
    if (typeof window === 'undefined') {
      return;
    }

    this.watchStandaloneMode();
    this.watchServiceWorker();

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.deferredPrompt = event as BeforeInstallPromptEvent;
      this.hasInstallPrompt.set(true);
      this.isInstalled.set(this.checkStandalone());
    });

    window.addEventListener('appinstalled', () => {
      this.deferredPrompt = null;
      this.hasInstallPrompt.set(false);
      this.isInstalled.set(true);
    });
  }

  isStandalone(): boolean {
    return this.checkStandalone();
  }

  async promptInstall(): Promise<boolean> {
    if (!this.deferredPrompt) {
      return false;
    }

    await this.deferredPrompt.prompt();
    const choice = await this.deferredPrompt.userChoice;

    if (choice.outcome === 'accepted') {
      this.hasInstallPrompt.set(false);
      this.isInstalled.set(true);
    }

    this.deferredPrompt = null;
    return choice.outcome === 'accepted';
  }

  private watchStandaloneMode(): void {
    this.isInstalled.set(this.checkStandalone());

    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const handleChange = () => this.isInstalled.set(this.checkStandalone());

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleChange);
      return;
    }

    mediaQuery.addListener(handleChange);
  }

  private watchServiceWorker(): void {
    if (!this.serviceWorkerSupported()) {
      return;
    }

    this.hasActiveServiceWorker.set(Boolean(navigator.serviceWorker.controller));

    void navigator.serviceWorker.ready
      .then(() => {
        this.hasActiveServiceWorker.set(true);
      })
      .catch(() => {
        this.hasActiveServiceWorker.set(Boolean(navigator.serviceWorker.controller));
      });
  }

  private checkStandalone(): boolean {
    if (typeof window === 'undefined') {
      return false;
    }

    return window.matchMedia('(display-mode: standalone)').matches || (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  }

  private checkServiceWorkerSupport(): boolean {
    return typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  }
}
