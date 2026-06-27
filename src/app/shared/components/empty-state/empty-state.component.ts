import { CommonModule } from '@angular/common';
import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-empty-state',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './empty-state.component.html',
  styleUrl: './empty-state.component.css'
})
export class EmptyStateComponent {
  readonly title = input('Todavia no hay contenido');
  readonly message = input('Cuando haya algo disponible, aparecera aqui.');
  readonly actionLabel = input<string | null>(null);
  readonly actionLink = input<string | null>(null);
}
