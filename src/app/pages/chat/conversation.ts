import { DatePipe } from '@angular/common';
import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ChatStore } from '../../core/chat-store';
import { ChatMessage } from '../../core/models';
import { continues, messageParts, newDay } from '../../shared/message-parts';

interface Row {
  msg: ChatMessage;
  mine: boolean;
  grouped: boolean;
  day: boolean;
  parts: ReturnType<typeof messageParts>;
}

/** The open room: message history, live updates and the composer. */
@Component({
  selector: 'app-conversation',
  imports: [DatePipe, FormsModule, RouterLink],
  templateUrl: './conversation.html',
})
export class Conversation {
  protected readonly store = inject(ChatStore);
  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller');
  private readonly composer = viewChild<ElementRef<HTMLTextAreaElement>>('composer');

  /** Shown on narrow screens to get back to the room list. */
  readonly showBack = input(false);

  protected draft = '';
  protected readonly loadingOlder = signal(false);
  /** Messages that arrived while the user was scrolled up. */
  protected readonly unseen = signal(0);

  protected readonly rows = computed<Row[]>(() => {
    const me = this.store.me()?.id;
    const list = this.store.activeMessages();
    return list.map((msg, i) => ({
      msg,
      mine: msg.sender_id === me,
      grouped: continues(list[i - 1], msg) && !newDay(list[i - 1], msg),
      day: newDay(list[i - 1], msg),
      parts: messageParts(msg.body),
    }));
  });

  protected readonly members = computed(() => {
    const room = this.store.activeRoom();
    return room ? room.member_ids.length : 0;
  });

  private stickToBottom = true;
  private lastRoom: string | null = null;
  private lastCount = 0;
  private lastFirstId = '';

  constructor() {
    // Keep the view pinned to the newest message unless the user scrolled up,
    // and keep their place when older history is prepended.
    afterRenderEffect(() => {
      const rows = this.rows();
      const room = this.store.activeRoomId();
      const el = this.scroller().nativeElement;
      untracked(() => {
        const firstId = rows[0]?.msg.id ?? '';
        if (room !== this.lastRoom) {
          this.lastRoom = room;
          this.stickToBottom = true;
          this.unseen.set(0);
          this.composer()?.nativeElement.focus({ preventScroll: true });
        }
        const added = rows.length - this.lastCount;
        const prepended = added > 0 && firstId !== this.lastFirstId && this.lastCount > 0;
        if (this.stickToBottom) el.scrollTop = el.scrollHeight;
        else if (added > 0 && !prepended) this.unseen.update((n) => n + added);
        this.lastCount = rows.length;
        this.lastFirstId = firstId;
      });
    });
  }

  protected onScroll(): void {
    const el = this.scroller().nativeElement;
    this.stickToBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (this.stickToBottom) this.unseen.set(0);
    if (el.scrollTop < 40 && this.store.activeHasMore() && !this.loadingOlder()) {
      void this.older();
    }
  }

  protected async older(): Promise<void> {
    const el = this.scroller().nativeElement;
    const fromBottom = el.scrollHeight - el.scrollTop;
    this.loadingOlder.set(true);
    try {
      await this.store.loadOlder();
    } finally {
      this.loadingOlder.set(false);
    }
    // Restore the reading position after the new rows render.
    requestAnimationFrame(() => (el.scrollTop = el.scrollHeight - fromBottom));
  }

  protected jumpToLatest(): void {
    const el = this.scroller().nativeElement;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    this.stickToBottom = true;
    this.unseen.set(0);
  }

  protected onKeydown(ev: KeyboardEvent): void {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      this.submit();
    }
  }

  protected submit(): void {
    if (!this.draft.trim()) return;
    this.stickToBottom = true;
    this.store.send(this.draft);
    this.draft = '';
    // Clear the element too: if change detection hasn't run since the last
    // keystroke, ngModel sees '' → '' and would leave the old text in place.
    const box = this.composer()?.nativeElement;
    if (box) box.value = '';
  }
}
