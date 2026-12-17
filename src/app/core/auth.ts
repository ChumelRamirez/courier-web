import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthResponse, User } from './models';

const TOKEN_KEY = 'courier.token';

/** Holds the session: the bearer token (persisted) and the signed-in user. */
@Injectable({ providedIn: 'root' })
export class Auth {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  readonly token = signal<string | null>(localStorage.getItem(TOKEN_KEY));
  readonly me = signal<User | null>(null);
  readonly signedIn = computed(() => this.token() !== null);

  async login(login: string, password: string): Promise<void> {
    this.accept(
      await firstValueFrom(this.http.post<AuthResponse>('/api/v1/auth/login', { login, password })),
    );
  }

  async register(username: string, email: string, password: string, displayName?: string) {
    this.accept(
      await firstValueFrom(
        this.http.post<AuthResponse>('/api/v1/auth/register', {
          username,
          email,
          password,
          display_name: displayName || undefined,
        }),
      ),
    );
  }

  /** Loads the current user for a token restored from storage. */
  async restore(): Promise<User> {
    const { user } = await firstValueFrom(this.http.get<{ user: User }>('/api/v1/me'));
    this.me.set(user);
    return user;
  }

  /** Revokes the token on the server (best effort) and forgets it locally. */
  async logout(): Promise<void> {
    if (this.token()) {
      await firstValueFrom(this.http.post('/api/v1/auth/logout', {})).catch(() => undefined);
    }
    this.clear();
  }

  /** Drops the session without calling the server, e.g. after a 401. */
  clear(): void {
    localStorage.removeItem(TOKEN_KEY);
    this.token.set(null);
    this.me.set(null);
    void this.router.navigateByUrl('/login');
  }

  private accept(res: AuthResponse): void {
    localStorage.setItem(TOKEN_KEY, res.access_token);
    this.token.set(res.access_token);
    this.me.set(res.user);
  }
}
