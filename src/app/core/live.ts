import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { ServerFrame } from './models';

export type LiveStatus = 'offline' | 'connecting' | 'live';

/** Builds the socket; swapped out in tests. */
export const socketFactory = {
  create: (url: string): WebSocket => new WebSocket(url),
};

/**
 * One WebSocket to the gateway, kept open for the whole session. It
 * reconnects with exponential backoff (1 s → 15 s, with jitter), reconnects
 * at once when the tab comes back online or into view, and pings every 25 s
 * so idle proxies don't drop it.
 */
@Injectable({ providedIn: 'root' })
export class Live {
  readonly status = signal<LiveStatus>('offline');
  readonly frames = new Subject<ServerFrame>();
  /** Fires after every successful (re)connect, so callers can resync. */
  readonly connected = new Subject<void>();

  private ws: WebSocket | null = null;
  private token: string | null = null;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private pingTimer: ReturnType<typeof setInterval> | undefined;

  constructor() {
    const wake = () => {
      if (this.token && this.status() === 'offline') this.reconnectNow();
    };
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
      this.disconnect();
    });
  }

  connect(token: string): void {
    this.token = token;
    this.attempt = 0;
    this.open();
  }

  disconnect(): void {
    this.token = null;
    clearTimeout(this.retryTimer);
    this.close();
    this.status.set('offline');
  }

  /** Sends a frame if the socket is open; returns false otherwise. */
  send(frame: object): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(frame));
    return true;
  }

  private reconnectNow(): void {
    clearTimeout(this.retryTimer);
    this.attempt = 0;
    this.open();
  }

  private open(): void {
    if (!this.token) return;
    this.close();
    this.status.set('connecting');
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = socketFactory.create(
      `${proto}://${location.host}/ws?token=${encodeURIComponent(this.token)}`,
    );
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      this.status.set('live');
      this.pingTimer = setInterval(() => this.send({ type: 'ping' }), 25_000);
      this.connected.next();
    };
    ws.onmessage = (ev: MessageEvent<string>) => {
      try {
        this.frames.next(JSON.parse(ev.data) as ServerFrame);
      } catch {
        // Ignore frames we can't parse rather than tearing down the socket.
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.close();
      this.status.set('offline');
      if (!this.token) return;
      const delay = Math.min(1000 * 2 ** this.attempt++, 15_000) * (0.75 + Math.random() / 2);
      this.retryTimer = setTimeout(() => this.open(), delay);
    };
  }

  private close(): void {
    clearInterval(this.pingTimer);
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = null;
      ws.close();
    }
  }
}
