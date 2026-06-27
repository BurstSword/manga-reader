import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { AppIconComponent } from '../app-icon/app-icon.component';

type IconButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type IconButtonType = 'button' | 'submit';

@Component({
  selector: 'app-icon-button',
  standalone: true,
  imports: [CommonModule, AppIconComponent],
  templateUrl: './app-icon-button.component.html',
  styleUrl: './app-icon-button.component.css'
})
export class AppIconButtonComponent {
  @Input({ required: true }) icon = 'alert';
  @Input({ required: true }) label = '';
  @Input() variant: IconButtonVariant = 'secondary';
  @Input() showLabel = false;
  @Input() disabled = false;
  @Input() type: IconButtonType = 'button';
  @Input() ariaLabel = '';
  @Input() iconSize = 18;

  @Output() pressed = new EventEmitter<MouseEvent>();

  protected handleClick(event: MouseEvent): void {
    this.pressed.emit(event);
  }
}
