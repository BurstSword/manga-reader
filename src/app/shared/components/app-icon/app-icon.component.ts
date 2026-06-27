import { CommonModule } from '@angular/common';
import { Component, Input } from '@angular/core';

type IconName =
  | 'home'
  | 'library'
  | 'search'
  | 'settings'
  | 'activity'
  | 'logout'
  | 'back'
  | 'close'
  | 'next'
  | 'previous'
  | 'download'
  | 'refresh'
  | 'check'
  | 'clock'
  | 'alert'
  | 'book'
  | 'play'
  | 'continue'
  | 'plus'
  | 'minus'
  | 'zoom-in'
  | 'zoom-out'
  | 'reset'
  | 'list'
  | 'grid'
  | 'spread'
  | 'sun'
  | 'moon'
  | 'system';

interface IconLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface IconRect {
  x: number;
  y: number;
  width: number;
  height: number;
  rx?: number;
  ry?: number;
}

interface IconCircle {
  cx: number;
  cy: number;
  r: number;
}

interface IconDefinition {
  paths?: string[];
  polylines?: string[];
  lines?: IconLine[];
  circles?: IconCircle[];
  rects?: IconRect[];
}

const PLAY_ICON: IconDefinition = {
  paths: ['M8 6.5v11l8.5-5.5L8 6.5z']
};

const ICONS: Record<IconName, IconDefinition> = {
  home: {
    paths: ['M3 10.5L12 3l9 7.5', 'M5.5 9.5V20h13V9.5']
  },
  library: {
    rects: [
      { x: 4, y: 5, width: 4, height: 14, rx: 1.2 },
      { x: 10, y: 4, width: 4, height: 15, rx: 1.2 },
      { x: 16, y: 7, width: 4, height: 12, rx: 1.2 }
    ]
  },
  search: {
    circles: [{ cx: 11, cy: 11, r: 5.5 }],
    lines: [{ x1: 15.5, y1: 15.5, x2: 20, y2: 20 }]
  },
  settings: {
    circles: [{ cx: 12, cy: 12, r: 2.6 }],
    lines: [
      { x1: 12, y1: 3.5, x2: 12, y2: 6.1 },
      { x1: 12, y1: 17.9, x2: 12, y2: 20.5 },
      { x1: 3.5, y1: 12, x2: 6.1, y2: 12 },
      { x1: 17.9, y1: 12, x2: 20.5, y2: 12 },
      { x1: 6.2, y1: 6.2, x2: 8.05, y2: 8.05 },
      { x1: 15.95, y1: 15.95, x2: 17.8, y2: 17.8 },
      { x1: 15.95, y1: 8.05, x2: 17.8, y2: 6.2 },
      { x1: 6.2, y1: 17.8, x2: 8.05, y2: 15.95 }
    ]
  },
  activity: {
    paths: ['M4 14h3l2-5 4 9 2-4h5']
  },
  logout: {
    paths: ['M9 4H5v16h4', 'M13 8l5 4-5 4', 'M18 12H9']
  },
  back: {
    paths: ['M15 5l-7 7 7 7', 'M8 12h11']
  },
  close: {
    lines: [
      { x1: 6, y1: 6, x2: 18, y2: 18 },
      { x1: 18, y1: 6, x2: 6, y2: 18 }
    ]
  },
  next: {
    paths: ['M9 5l7 7-7 7']
  },
  previous: {
    paths: ['M15 5l-7 7 7 7']
  },
  download: {
    paths: ['M12 4v10', 'M8 11.5l4 4 4-4', 'M5 19h14']
  },
  refresh: {
    paths: ['M20 7v5h-5', 'M4 17v-5h5', 'M6.5 10a6 6 0 0 1 10-2L20 12', 'M17.5 14a6 6 0 0 1-10 2L4 12']
  },
  check: {
    paths: ['M5 12.5l4.2 4.2L19 7.5']
  },
  clock: {
    circles: [{ cx: 12, cy: 12, r: 8.5 }],
    paths: ['M12 7.5v5l3.2 2']
  },
  alert: {
    paths: ['M12 4l8 14H4L12 4z'],
    lines: [{ x1: 12, y1: 9, x2: 12, y2: 13 }],
    circles: [{ cx: 12, cy: 16.5, r: 0.8 }]
  },
  book: {
    paths: ['M5 5.5h8a3 3 0 0 1 3 3V19H8a3 3 0 0 0-3 3V5.5z', 'M16 8.5h3v13H8']
  },
  play: PLAY_ICON,
  continue: PLAY_ICON,
  plus: {
    lines: [
      { x1: 12, y1: 5, x2: 12, y2: 19 },
      { x1: 5, y1: 12, x2: 19, y2: 12 }
    ]
  },
  minus: {
    lines: [{ x1: 5, y1: 12, x2: 19, y2: 12 }]
  },
  'zoom-in': {
    circles: [{ cx: 11, cy: 11, r: 5.5 }],
    lines: [
      { x1: 11, y1: 8.5, x2: 11, y2: 13.5 },
      { x1: 8.5, y1: 11, x2: 13.5, y2: 11 },
      { x1: 15.5, y1: 15.5, x2: 20, y2: 20 }
    ]
  },
  'zoom-out': {
    circles: [{ cx: 11, cy: 11, r: 5.5 }],
    lines: [
      { x1: 8.5, y1: 11, x2: 13.5, y2: 11 },
      { x1: 15.5, y1: 15.5, x2: 20, y2: 20 }
    ]
  },
  reset: {
    paths: ['M19 8a7 7 0 1 0 2 5.1', 'M19 4v4h-4']
  },
  list: {
    lines: [
      { x1: 9, y1: 7, x2: 19, y2: 7 },
      { x1: 9, y1: 12, x2: 19, y2: 12 },
      { x1: 9, y1: 17, x2: 19, y2: 17 }
    ],
    circles: [
      { cx: 5, cy: 7, r: 1 },
      { cx: 5, cy: 12, r: 1 },
      { cx: 5, cy: 17, r: 1 }
    ]
  },
  grid: {
    rects: [
      { x: 4, y: 4, width: 6.5, height: 6.5, rx: 1.2 },
      { x: 13.5, y: 4, width: 6.5, height: 6.5, rx: 1.2 },
      { x: 4, y: 13.5, width: 6.5, height: 6.5, rx: 1.2 },
      { x: 13.5, y: 13.5, width: 6.5, height: 6.5, rx: 1.2 }
    ]
  },
  spread: {
    rects: [
      { x: 4, y: 5, width: 7, height: 14, rx: 1.2 },
      { x: 13, y: 5, width: 7, height: 14, rx: 1.2 }
    ],
    lines: [{ x1: 12, y1: 5, x2: 12, y2: 19 }]
  },
  sun: {
    circles: [{ cx: 12, cy: 12, r: 3.4 }],
    lines: [
      { x1: 12, y1: 3.5, x2: 12, y2: 6.1 },
      { x1: 12, y1: 17.9, x2: 12, y2: 20.5 },
      { x1: 3.5, y1: 12, x2: 6.1, y2: 12 },
      { x1: 17.9, y1: 12, x2: 20.5, y2: 12 },
      { x1: 6.2, y1: 6.2, x2: 8.1, y2: 8.1 },
      { x1: 15.9, y1: 15.9, x2: 17.8, y2: 17.8 },
      { x1: 15.9, y1: 8.1, x2: 17.8, y2: 6.2 },
      { x1: 6.2, y1: 17.8, x2: 8.1, y2: 15.9 }
    ]
  },
  moon: {
    paths: ['M15.8 4.7a7.7 7.7 0 1 0 0 14.6A6.8 6.8 0 1 1 15.8 4.7z']
  },
  system: {
    circles: [{ cx: 12, cy: 12, r: 4.2 }],
    lines: [
      { x1: 12, y1: 3.8, x2: 12, y2: 6.2 },
      { x1: 12, y1: 17.8, x2: 12, y2: 20.2 },
      { x1: 3.8, y1: 12, x2: 6.2, y2: 12 },
      { x1: 17.8, y1: 12, x2: 20.2, y2: 12 }
    ],
    paths: ['M12 7.8a4.2 4.2 0 0 1 0 8.4', 'M12 7.8a4.2 4.2 0 0 0 0 8.4']
  }
};

@Component({
  selector: 'app-icon',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './app-icon.component.html',
  styleUrl: './app-icon.component.css'
})
export class AppIconComponent {
  @Input({ required: true }) name: IconName | string = 'alert';
  @Input() size = 20;
  @Input() decorative = true;

  protected get icon(): IconDefinition {
    return ICONS[(this.name as IconName) ?? 'alert'] ?? ICONS.alert;
  }
}
