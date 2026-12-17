import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Auth } from './auth';

export const signedIn: CanActivateFn = () =>
  inject(Auth).signedIn() || inject(Router).parseUrl('/login');

export const signedOut: CanActivateFn = () =>
  !inject(Auth).signedIn() || inject(Router).parseUrl('/');
