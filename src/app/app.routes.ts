import { Routes } from '@angular/router';
import { signedIn, signedOut } from './core/auth.guard';

const chat = () => import('./pages/chat/chat').then((m) => m.ChatPage);

// Pages are lazy-loaded, so the login screen doesn't pay for the chat bundle.
export const routes: Routes = [
  {
    path: 'login',
    title: 'Sign in · Courier',
    canActivate: [signedOut],
    loadComponent: () => import('./pages/login/login').then((m) => m.LoginPage),
  },
  { path: '', title: 'Courier', canActivate: [signedIn], loadComponent: chat },
  { path: 'rooms/:roomId', title: 'Courier', canActivate: [signedIn], loadComponent: chat },
  { path: '**', redirectTo: '' },
];
