import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, map, Observable, tap, throwError } from 'rxjs';
import { AppConfigService } from './app-config.service';

interface AuthSession {
  baseUrl: string;
  email: string;
  password: string;
}

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly appConfig = inject(AppConfigService);
  private readonly storageKey = 'manga-reader.auth-session';
  private readonly session = signal<AuthSession | null>(this.readStoredSession());

  login(email: string, password: string): Observable<boolean> {
    const sanitizedBaseUrl = this.normalizeBaseUrl(this.appConfig.getKomgaBaseUrl());
    const nextSession: AuthSession = {
      baseUrl: sanitizedBaseUrl,
      email: email.trim(),
      password
    };

    if (!sanitizedBaseUrl || !nextSession.email || !password) {
      return throwError(() => new Error('Correo y contrasena son obligatorios.'));
    }

    const headers = this.buildHeaders(nextSession.email, nextSession.password);

    return this.probeConnection(sanitizedBaseUrl, headers).pipe(
      tap(() => {
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(this.storageKey, JSON.stringify(nextSession));
        }
        this.session.set(nextSession);
      }),
      map(() => true),
      catchError((error) => throwError(() => new Error(this.toErrorMessage(error))))
    );
  }

  logout(): void {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(this.storageKey);
    }
    this.session.set(null);
    void this.router.navigate(['/login']);
  }

  isAuthenticated(): boolean {
    return this.session() !== null;
  }

  getAuthHeaders(): HttpHeaders {
    const currentSession = this.session();
    if (!currentSession) {
      return new HttpHeaders();
    }

    return this.buildHeaders(currentSession.email, currentSession.password);
  }

  getBaseUrl(): string {
    return this.session()?.baseUrl ?? '';
  }

  getStoredSession(): { baseUrl: string; email: string } | null {
    const currentSession = this.session();
    if (!currentSession) {
      return null;
    }

    return {
      baseUrl: currentSession.baseUrl,
      email: currentSession.email
    };
  }

  private probeConnection(baseUrl: string, headers: HttpHeaders): Observable<unknown> {
    return this.http.get(`${baseUrl}/api/v2/users/me`, { headers }).pipe(
      catchError(() =>
        this.http.get(`${baseUrl}/api/v1/claims`, { headers }).pipe(
          catchError(() => this.http.get(`${baseUrl}/api/v1/libraries`, { headers }))
        )
      )
    );
  }

  private buildHeaders(email: string, password: string): HttpHeaders {
    const encodedCredentials = this.toBase64(`${email}:${password}`);

    return new HttpHeaders({
      Authorization: `Basic ${encodedCredentials}`,
      Accept: 'application/json'
    });
  }

  private readStoredSession(): AuthSession | null {
    if (typeof window === 'undefined') {
      return null;
    }

    const rawSession = window.localStorage.getItem(this.storageKey);
    if (!rawSession) {
      return null;
    }

    try {
      const parsed = JSON.parse(rawSession) as Partial<AuthSession>;
      if (!parsed.email || !parsed.password) {
        window.localStorage.removeItem(this.storageKey);
        return null;
      }

      return {
        baseUrl: this.normalizeBaseUrl(parsed.baseUrl || this.appConfig.getKomgaBaseUrl()),
        email: parsed.email,
        password: parsed.password
      };
    } catch {
      window.localStorage.removeItem(this.storageKey);
      return null;
    }
  }

  private normalizeBaseUrl(baseUrl: string): string {
    return baseUrl.trim().replace(/\/+$/, '');
  }

  private toBase64(value: string): string {
    const bytes = new TextEncoder().encode(value);
    const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
    return btoa(binary);
  }

  private toErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return 'No se pudo conectar con la biblioteca. Intentalo de nuevo en un momento.';
      }

      if (error.status === 401) {
        return 'No hemos podido iniciar sesion. Revisa tus datos e intentalo de nuevo.';
      }

      if (error.status === 403) {
        return 'Tu cuenta no tiene acceso a esta biblioteca.';
      }
    }

    return 'No hemos podido iniciar sesion. Intentalo de nuevo en un momento.';
  }
}
