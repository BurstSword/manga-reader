import { Routes } from '@angular/router';
import { authGuard } from './core/guards/auth.guard';
import { ActivityComponent } from './features/activity/activity.component';
import { HomeComponent } from './features/home/home.component';
import { LibraryComponent } from './features/library/library.component';
import { LoginComponent } from './features/login/login.component';
import { ReaderComponent } from './features/reader/reader.component';
import { SearchDownloadComponent } from './features/search-download/search-download.component';
import { SeriesDetailComponent } from './features/series-detail/series-detail.component';
import { SettingsComponent } from './features/settings/settings.component';
import { AppShellComponent } from './shared/components/app-shell/app-shell.component';

export const routes: Routes = [
  {
    path: 'login',
    component: LoginComponent
  },
  {
    path: 'reader/:bookId',
    component: ReaderComponent,
    canActivate: [authGuard]
  },
  {
    path: '',
    component: AppShellComponent,
    canActivate: [authGuard],
    children: [
      {
        path: 'home',
        component: HomeComponent
      },
      {
        path: 'activity',
        component: ActivityComponent
      },
      {
        path: 'library',
        component: LibraryComponent
      },
      {
        path: 'series/:seriesId',
        component: SeriesDetailComponent
      },
      {
        path: 'search-download',
        component: SearchDownloadComponent
      },
      {
        path: 'settings',
        component: SettingsComponent
      },
      {
        path: '',
        pathMatch: 'full',
        redirectTo: 'home'
      }
    ]
  },
  {
    path: '**',
    redirectTo: 'home'
  }
];
