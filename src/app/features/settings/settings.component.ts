import { CommonModule } from '@angular/common';
import { Component, inject } from '@angular/core';
import { AuthService } from '../../core/services/auth.service';
import { ConnectionStatusService } from '../../core/services/connection-status.service';
import { PwaInstallService } from '../../core/services/pwa-install.service';
import { ThemePreference, ThemeService } from '../../core/services/theme.service';
import { AppIconComponent } from '../../shared/components/app-icon/app-icon.component';

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [CommonModule, AppIconComponent],
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.css'
})
export class SettingsComponent {
  private readonly authService = inject(AuthService);
  private readonly connectionStatus = inject(ConnectionStatusService);
  private readonly pwaInstall = inject(PwaInstallService);
  private readonly themeService = inject(ThemeService);

  protected readonly session = this.authService.getStoredSession();
  protected readonly isOnline = this.connectionStatus.isOnline;
  protected readonly isInstallable = this.pwaInstall.isInstallable;
  protected readonly isStandalone = this.pwaInstall.isInstalled;
  protected readonly themePreference = this.themeService.preference;
  protected readonly effectiveTheme = this.themeService.effectiveTheme;
  protected readonly themeOptions: Array<{ value: ThemePreference; label: string; icon: 'system' | 'moon' | 'sun' }> = [
    { value: 'system', label: 'Sistema', icon: 'system' },
    { value: 'dark', label: 'Oscuro', icon: 'moon' },
    { value: 'light', label: 'Claro', icon: 'sun' }
  ];

  protected get sessionEmail(): string {
    return this.session?.email ?? 'Sin sesion abierta';
  }

  protected get appModeLabel(): string {
    return this.isStandalone() ? 'Modo app activo' : 'Modo navegador';
  }

  protected get installSupportMessage(): string {
    if (this.isStandalone()) {
      return 'Ya puedes abrir Nights Reader como una app mas.';
    }

    if (this.isInstallable()) {
      return 'Puedes instalarla para abrirla mas rapido y tenerla siempre a mano.';
    }

    return 'Puedes anadirla a la pantalla de inicio desde el menu del navegador.';
  }

  protected get effectiveThemeLabel(): string {
    return this.effectiveTheme() === 'light' ? 'Claro' : 'Oscuro';
  }

  protected setThemePreference(preference: ThemePreference): void {
    this.themeService.setThemePreference(preference);
  }

  protected async installApp(): Promise<void> {
    await this.pwaInstall.promptInstall();
  }

  protected logout(): void {
    this.authService.logout();
  }
}
