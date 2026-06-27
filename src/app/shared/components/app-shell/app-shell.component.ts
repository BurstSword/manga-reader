import { CommonModule } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { map, startWith } from 'rxjs/operators';
import { DownloadActivityService } from '../../../core/services/download-activity.service';
import { AppIconComponent } from '../app-icon/app-icon.component';

@Component({
  selector: 'app-app-shell',
  standalone: true,
  imports: [CommonModule, RouterLink, RouterLinkActive, RouterOutlet, AppIconComponent],
  templateUrl: './app-shell.component.html',
  styleUrl: './app-shell.component.css'
})
export class AppShellComponent {
  private readonly downloadActivityService = inject(DownloadActivityService);
  private readonly router = inject(Router);

  protected readonly isReaderRoute = toSignal(
    this.router.events.pipe(
      startWith(null),
      map(() => this.router.url.startsWith('/reader'))
    ),
    { initialValue: this.router.url.startsWith('/reader') }
  );
  protected readonly navItems = [
    { label: 'Inicio', link: '/home', icon: 'home' },
    { label: 'Biblioteca', link: '/library', icon: 'library' },
    { label: 'Descargas', link: '/activity', icon: 'activity' },
    { label: 'Ajustes', link: '/settings', icon: 'settings' }
  ];
  protected readonly activityCount = computed(() => this.downloadActivityService.activeActivities().length);
}
