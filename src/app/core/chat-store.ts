import { Injectable, computed, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { Api } from './api';
import { Auth } from './auth';
import { Live } from './live';
import { ChatMessage, Message, Room, ServerFrame, User } from './models';

/** How long a send may wait for the server before we call it failed. */
export const ACK_TIMEOUT_MS = 10_000;

/**
 * All chat state as signals: rooms, per-room message lists, unread counts,
 * a user cache and the notification badge. REST loads history; the socket
 * keeps everything current. Sends are optimistic: the message shows at once
 * and is confirmed (or marked failed) when the gateway answers.
 */
@Injectable({ providedIn: 'root' })
export class ChatStore {
  private readonly api = inject(Api);
  private readonly auth = inject(Auth);
  private readonly live = inject(Live);

  readonly rooms = signal<Room[]>([]);
  readonly activeRoomId = signal<string | null>(null);
  readonly messages = signal<Record<string, ChatMessage[]>>({});
  readonly hasMore = signal<Record<string, boolean>>({});
  readonly loadingRoom = signal(false);
  readonly unread = signal<Record<string, number>>({});
  readonly users = signal<ReadonlyMap<string, User>>(new Map());
  readonly notificationCount = signal(0);
  /** Increments on each notification frame so the shell can flash the badge. */
  readonly notificationPulse = signal(0);

  readonly me = this.auth.me;
  readonly status = this.live.status;

  readonly myRooms = computed(() => {
    const me = this.me()?.id;
    return this.rooms().filter((r) => me && r.member_ids.includes(me));
  });
  readonly publicRooms = computed(() => {
    const me = this.me()?.id;
    return this.rooms().filter((r) => !r.is_private && !(me && r.member_ids.includes(me)));
  });
  readonly activeRoom = computed(() => this.rooms().find((r) => r.id === this.activeRoomId()));
  readonly activeMessages = computed(() => this.messages()[this.activeRoomId() ?? ''] ?? []);
  readonly activeHasMore = computed(() => this.hasMore()[this.activeRoomId() ?? ''] ?? false);
  readonly totalUnread = computed(() => Object.values(this.unread()).reduce((a, b) => a + b, 0));

  private subs: Subscription[] = [];
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private started = false;

  /** Loads the session and opens the socket. Safe to call more than once. */
  async start(): Promise<void> {
    if (this.started) return;
    const token = this.auth.token();
    if (!token) return;
    this.started = true;
    const me = this.auth.me() ?? (await this.auth.restore());
    this.cacheUsers([me]);
    let first = true;
    this.subs.push(
      this.live.frames.subscribe((f) => void this.onFrame(f)),
      // After a reconnect, refetch what we may have missed while offline.
      this.live.connected.subscribe(() => {
        if (!first) void this.resync();
        first = false;
      }),
    );
    await Promise.all([this.loadRooms(), this.refreshNotificationCount()]);
    this.live.connect(token);
  }

  stop(): void {
    this.subs.forEach((s) => s.unsubscribe());
    this.subs = [];
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    this.live.disconnect();
    this.started = false;
    this.rooms.set([]);
    this.messages.set({});
    this.hasMore.set({});
    this.unread.set({});
    this.activeRoomId.set(null);
  }

  async loadRooms(): Promise<void> {
    this.rooms.set(await this.api.rooms());
  }

  /** Makes a room current, loading its latest page the first time. */
  async select(roomId: string | null): Promise<void> {
    this.activeRoomId.set(roomId);
    if (!roomId) return;
    this.unread.update(({ [roomId]: _, ...rest }) => rest);
    if (this.messages()[roomId]) return;
    this.loadingRoom.set(true);
    try {
      await this.loadPage(roomId);
    } finally {
      this.loadingRoom.set(false);
    }
  }

  async loadOlder(): Promise<void> {
    const roomId = this.activeRoomId();
    const oldest = this.activeMessages().find((m) => m.status === 'sent');
    if (roomId && oldest) await this.loadPage(roomId, oldest.id);
  }

  /** Shows the message immediately, then sends it over the socket (or REST). */
  send(body: string): void {
    const roomId = this.activeRoomId();
    const me = this.me();
    body = body.trim();
    if (!roomId || !me || !body) return;
    const msg: ChatMessage = {
      id: '',
      room_id: roomId,
      sender_id: me.id,
      body,
      client_msg_id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      status: 'pending',
    };
    this.upsert(roomId, [msg]);
    this.deliver(msg);
  }

  retry(msg: ChatMessage): void {
    this.patch(msg.room_id, msg.client_msg_id!, { status: 'pending', error: undefined });
    this.deliver(msg);
  }

  discard(msg: ChatMessage): void {
    this.messages.update((all) => ({
      ...all,
      [msg.room_id]: (all[msg.room_id] ?? []).filter((m) => m !== msg),
    }));
  }

  async createRoom(name: string, members: string[], isPrivate: boolean): Promise<Room> {
    const room = await this.api.createRoom(name, members, isPrivate);
    this.addRoom(room);
    return room;
  }

  async join(roomId: string): Promise<Room> {
    const room = await this.api.joinRoom(roomId);
    this.addRoom(room);
    return room;
  }

  async refreshNotificationCount(): Promise<void> {
    this.notificationCount.set(await this.api.unreadCount());
  }

  displayName(userId: string): string {
    const u = this.users().get(userId);
    return u ? u.display_name || u.username : '…';
  }

  // ---------- internals ----------

  private deliver(msg: ChatMessage): void {
    const id = msg.client_msg_id!;
    const frame = { type: 'send', room_id: msg.room_id, body: msg.body, client_msg_id: id };
    clearTimeout(this.timers.get(id));
    if (this.live.send(frame)) {
      this.timers.set(
        id,
        setTimeout(() => this.fail(msg.room_id, id, 'Not delivered'), ACK_TIMEOUT_MS),
      );
      return;
    }
    // Socket is down: fall back to REST so the user isn't blocked.
    this.api.sendMessage(msg.room_id, msg.body, id).then(
      (m) => this.confirm(m),
      () => this.fail(msg.room_id, id, 'Not delivered'),
    );
  }

  private async onFrame(f: ServerFrame): Promise<void> {
    switch (f.type) {
      case 'message':
        await this.onMessage(f.data);
        break;
      case 'ack':
        if (f.data) this.confirm({ ...f.data, client_msg_id: f.client_msg_id });
        break;
      case 'error':
        if (f.client_msg_id) {
          const roomId = this.findPendingRoom(f.client_msg_id);
          if (roomId) this.fail(roomId, f.client_msg_id, f.error);
        }
        break;
      case 'notification':
        this.notificationCount.update((n) => n + 1);
        this.notificationPulse.update((n) => n + 1);
        break;
    }
  }

  private async onMessage(m: Message): Promise<void> {
    if (!this.rooms().some((r) => r.id === m.room_id)) {
      // Someone added us to a room we haven't seen yet.
      await this.loadRooms();
    }
    await this.resolveUsers([m.sender_id]);
    if (this.messages()[m.room_id]) this.confirm(m);
    if (m.room_id !== this.activeRoomId() && m.sender_id !== this.me()?.id) {
      this.unread.update((u) => ({ ...u, [m.room_id]: (u[m.room_id] ?? 0) + 1 }));
    }
  }

  /** Replaces the pending copy (matched by client_msg_id) or adds the message. */
  private confirm(m: Message): void {
    if (m.client_msg_id) {
      clearTimeout(this.timers.get(m.client_msg_id));
      this.timers.delete(m.client_msg_id);
    }
    this.upsert(m.room_id, [{ ...m, status: 'sent' }]);
  }

  private fail(roomId: string, clientMsgId: string, error: string): void {
    this.timers.delete(clientMsgId);
    const current = (this.messages()[roomId] ?? []).find((m) => m.client_msg_id === clientMsgId);
    if (current?.status === 'pending') this.patch(roomId, clientMsgId, { status: 'failed', error });
  }

  private patch(roomId: string, clientMsgId: string, change: Partial<ChatMessage>): void {
    this.messages.update((all) => ({
      ...all,
      [roomId]: (all[roomId] ?? []).map((m) =>
        m.client_msg_id === clientMsgId && m.status !== 'sent' ? { ...m, ...change } : m,
      ),
    }));
  }

  private findPendingRoom(clientMsgId: string): string | undefined {
    for (const [roomId, list] of Object.entries(this.messages())) {
      if (list.some((m) => m.client_msg_id === clientMsgId)) return roomId;
    }
    return undefined;
  }

  private async loadPage(roomId: string, before?: string): Promise<void> {
    const { messages, hasMore } = await this.api.messages(roomId, before);
    await this.resolveUsers(messages.map((m) => m.sender_id));
    this.upsert(
      roomId,
      messages.map((m) => ({ ...m, status: 'sent' as const })),
    );
    if (before || !(roomId in this.hasMore())) {
      this.hasMore.update((h) => ({ ...h, [roomId]: hasMore }));
    }
  }

  /**
   * Merges messages into a room's list, de-duplicated by server id and by
   * client_msg_id, sorted oldest first. Confirmed copies win over pending ones.
   */
  private upsert(roomId: string, incoming: ChatMessage[]): void {
    this.messages.update((all) => {
      const list = [...(all[roomId] ?? [])];
      for (const m of incoming) {
        const i = list.findIndex(
          (x) =>
            (m.id && x.id === m.id) || (m.client_msg_id && x.client_msg_id === m.client_msg_id),
        );
        if (i === -1) list.push(m);
        else if (m.status === 'sent' || list[i].status !== 'sent') list[i] = m;
      }
      list.sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''));
      return { ...all, [roomId]: list };
    });
  }

  private async resync(): Promise<void> {
    await Promise.all([this.loadRooms(), this.refreshNotificationCount()]);
    const roomId = this.activeRoomId();
    if (roomId) await this.loadPage(roomId);
    // Other rooms' caches may be stale now; reload them when next opened.
    this.messages.update((all) => (roomId && all[roomId] ? { [roomId]: all[roomId] } : {}));
  }

  private addRoom(room: Room): void {
    this.rooms.update((rs) => [room, ...rs.filter((r) => r.id !== room.id)]);
  }

  private async resolveUsers(ids: string[]): Promise<void> {
    const known = this.users();
    const missing = [...new Set(ids)].filter((id) => id && !known.has(id));
    if (missing.length) this.cacheUsers(await this.api.users(missing));
  }

  private cacheUsers(users: User[]): void {
    this.users.update((map) => {
      const next = new Map(map);
      for (const u of users) next.set(u.id, u);
      return next;
    });
  }
}
