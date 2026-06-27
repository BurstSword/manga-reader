import { CommonModule } from '@angular/common';
import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { KomgaSeries } from '../../../core/models/komga-series.model';

@Component({
  selector: 'app-manga-card',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './manga-card.component.html',
  styleUrl: './manga-card.component.css'
})
export class MangaCardComponent {
  readonly series = input.required<KomgaSeries>();
  readonly coverUrl = input<string | null>(null);

  protected coverInitials(): string {
    const [first = '', second = ''] = this.series().name.split(/\s+/);
    return `${first.charAt(0)}${second.charAt(0)}`.trim().toUpperCase() || 'M';
  }

  protected countLabel(): string {
    const count = this.series().booksCount || this.series().metadata.totalBookCount || 0;
    return count === 1 ? '1 capitulo' : `${count} capitulos`;
  }

  protected progressLabel(): string | null {
    const inProgress = this.series().booksMetadata?.inProgressCount || 0;
    const readCount = this.series().booksMetadata?.readCount || 0;

    if (inProgress > 0) {
      return `${inProgress} en curso`;
    }

    if (readCount > 0) {
      return `${readCount} leidos`;
    }

    return null;
  }

  protected metaLine(): string {
    const parts = [this.countLabel()];
    const progress = this.progressLabel();

    if (progress) {
      parts.push(progress);
    }

    return parts.join(' - ');
  }
}
