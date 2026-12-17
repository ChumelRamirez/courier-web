import { DatePipe } from '@angular/common';
import {
  Component,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Api } from '../../core/api';
import { Auth } from '../../core/auth';
import { errorText } from '../../core/auth.interceptor';
import { ChatStore } from '../../core/chat-store';
import { Notification, Room } from '../../core/models';
import { Conversation } from './conversation';

/**
 * The signed-in shell. Wide screens show the room list and the open room side
 * by side; narrow screens show one at a time, driven by the URL, so the
 * phone's back button works as expected.
 */
@Component({
  selector: 'app-chat',
  imports: [Conversation, DatePipe, FormsModule, RouterLink],
  templateUrl: './chat.html',
  host: { '(document:keydown.escape)': 'closePanels()' },
})
export class ChatPage implements OnInit, OnDestroy {
  protected readonly store = inject(ChatStore);
  private readonly auth = inject(Auth);
  private readonly api = inject(Api);
  private readonly router = inject(Router);

  /** Bound from the route (rooms/:roomId). */
  readonly roomId = input<string>();

  protected readonly error = signal('');
  protected readonly creating = signal(false);
  protected readonly showNotifications = signal(false);
  protected readonly notifications = signal<Notification[]>([]);
  protected readonly bump = signal(false);
  protected readonly filter = signal('');

  protected newRoom = { name: '', members: '', isPrivate: false };

  protected readonly myRooms = computed(() => this.match(this.store.myRooms()));
  protected readonly publicRooms = computed(() => this.match(this.store.publicRooms()));

  constructor() {
    effect(() => {
      const id = this.roomId() ?? null;
      untracked(() => void this.store.select(id).catch((e) => this.error.set(errorText(e))));
    });
    // Wiggle the bell when a notification arrives.
    effect(() => {
      if (this.store.notificationPulse() === 0) return;
      untracked(() => {
        this.bump.set(true);
        setTimeout(() => this.bump.set(false), 600);
      });
    });
    // Show unread totals in the tab title so a background tab still signals.
    effect(() => {
      const n = this.store.totalUnread();
      const room = this.store.activeRoom()?.name;
      document.title = `${n ? `(${n}) ` : ''}${room ? `#${room} · ` : ''}Courier`;
    });
  }

  async ngOnInit(): Promise<void> {
    try {
      await this.store.start();
    } catch (e) {
      this.error.set(errorText(e));
    }
  }

  ngOnDestroy(): void {
    this.store.stop();
  }

  protected async join(room: Room): Promise<void> {
    try {
      await this.store.join(room.id);
      await this.router.navigate(['/rooms', room.id]);
    } catch (e) {
      this.error.set(errorText(e));
    }
  }

  protected async create(): Promise<void> {
    const members = this.newRoom.members
      .split(/[\s,]+/)
      .map((s) => s.replace(/^@/, '').trim())
      .filter(Boolean);
    try {
      const room = await this.store.createRoom(this.newRoom.name, members, this.newRoom.isPrivate);
      this.newRoom = { name: '', members: '', isPrivate: false };
      this.creating.set(false);
      await this.router.navigate(['/rooms', room.id]);
    } catch (e) {
      this.error.set(errorText(e));
    }
  }

  protected async toggleNotifications(): Promise<void> {
    const open = !this.showNotifications();
    this.showNotifications.set(open);
    if (!open) return;
    try {
      this.notifications.set(await this.api.notifications());
      if (this.store.notificationCount() > 0) {
        await this.api.markAllRead();
        this.store.notificationCount.set(0);
      }
    } catch (e) {
      this.error.set(errorText(e));
    }
  }

  protected openNotification(n: Notification): void {
    this.showNotifications.set(false);
    void this.router.navigate(['/rooms', n.room_id]);
  }

  protected closePanels(): void {
    this.showNotifications.set(false);
    this.creating.set(false);
  }

  protected async logout(): Promise<void> {
    this.store.stop();
    await this.auth.logout();
  }

  private match(rooms: Room[]): Room[] {
    const q = this.filter().trim().toLowerCase();
    return q ? rooms.filter((r) => r.name.toLowerCase().includes(q)) : rooms;
  }
}
