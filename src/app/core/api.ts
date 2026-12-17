import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Message, Notification, Room, User } from './models';

/** Typed wrappers over the gateway's REST API (everything under /api/v1). */
@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);

  rooms(): Promise<Room[]> {
    return this.get<{ rooms: Room[] }>('/rooms', { include_public: true }).then(
      (r) => r.rooms ?? [],
    );
  }

  createRoom(name: string, members: string[], isPrivate: boolean): Promise<Room> {
    return this.post<{ room: Room }>('/rooms', { name, members, is_private: isPrivate }).then(
      (r) => r.room,
    );
  }

  joinRoom(id: string): Promise<Room> {
    return this.post<{ room: Room }>(`/rooms/${id}/join`, {}).then((r) => r.room);
  }

  /** One page of history, newest first. */
  messages(roomId: string, before?: string, limit = 50) {
    const params: Record<string, string | number> = { limit };
    if (before) params['before'] = before;
    return this.get<{ messages: Message[]; has_more: boolean }>(
      `/rooms/${roomId}/messages`,
      params,
    ).then((r) => ({ messages: r.messages ?? [], hasMore: !!r.has_more }));
  }

  /** REST fallback for sending while the socket is down. */
  sendMessage(roomId: string, body: string, clientMsgId: string): Promise<Message> {
    return this.post<{ message: Message }>(`/rooms/${roomId}/messages`, {
      body,
      client_msg_id: clientMsgId,
    }).then((r) => r.message);
  }

  users(ids: string[]): Promise<User[]> {
    return this.get<{ users: User[] }>('/users', { ids: ids.join(',') }).then((r) => r.users ?? []);
  }

  notifications(limit = 30): Promise<Notification[]> {
    return this.get<{ notifications: Notification[] }>('/notifications', { limit }).then(
      (r) => r.notifications ?? [],
    );
  }

  unreadCount(): Promise<number> {
    // int64 fields arrive as JSON strings (protojson), so coerce.
    return this.get<{ count: number | string }>('/notifications/unread-count').then(
      (r) => Number(r.count) || 0,
    );
  }

  markAllRead(): Promise<unknown> {
    return this.post('/notifications/read', { all: true });
  }

  private get<T>(path: string, params: Record<string, string | number | boolean> = {}) {
    return firstValueFrom(
      this.http.get<T>('/api/v1' + path, { params: new HttpParams({ fromObject: params }) }),
    );
  }

  private post<T>(path: string, body: unknown) {
    return firstValueFrom(this.http.post<T>('/api/v1' + path, body));
  }
}
