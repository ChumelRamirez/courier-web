import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { Auth } from './auth';

/** Adds the bearer token to API calls and ends the session on a 401. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(Auth);
  const token = auth.token();
  const authed = token && !req.url.includes('/auth/login') && !req.url.includes('/auth/register');
  const request = authed ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;
  return next(request).pipe(
    catchError((err: unknown) => {
      if (authed && err instanceof HttpErrorResponse && err.status === 401) auth.clear();
      return throwError(() => err);
    }),
  );
};

/** Turns an HTTP failure into the gateway's error text, or a readable fallback. */
export function errorText(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { error?: string } | null;
    if (body?.error) return body.error;
    if (err.status === 0) return 'Cannot reach the server';
    return err.statusText || `Request failed (${err.status})`;
  }
  return err instanceof Error ? err.message : String(err);
}
