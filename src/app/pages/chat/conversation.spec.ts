import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ChatStore } from '../../core/chat-store';
import { ChatMessage, Room } from '../../core/models';
import { Conversation } from './conversation';

const room: Room = { id: 'r1', name: 'general', is_private: false, member_ids: ['u1', 'u2'] };
const at = (s: number) => `2026-12-17T10:00:${String(s).padStart(2, '0')}Z`;

function fakeStore(messages: ChatMessage[]) {
  return {
    me: signal({ id: 'u1', username: 'ada', display_name: 'Ada' }),
    activeRoom: signal(room),
    activeRoomId: signal('r1'),
    activeMessages: signal(messages),
    activeHasMore: signal(false),
    loadingRoom: signal(false),
    displayName: (id: string) => (id === 'u2' ? 'Bob' : '…'),
    send: vi.fn(),
    retry: vi.fn(),
    discard: vi.fn(),
    loadOlder: vi.fn(),
  };
}

describe('Conversation', () => {
  async function render(messages: ChatMessage[]) {
    const store = fakeStore(messages);
    TestBed.configureTestingModule({
      imports: [Conversation],
      providers: [provideRouter([]), { provide: ChatStore, useValue: store }],
    });
    const fixture = TestBed.createComponent(Conversation);
    await fixture.whenStable();
    return { fixture, store, el: fixture.nativeElement as HTMLElement };
  }

  it('groups consecutive messages and highlights mentions', async () => {
    const { el } = await render([
      {
        id: 'm1',
        room_id: 'r1',
        sender_id: 'u2',
        body: 'hey @ada',
        created_at: at(1),
        status: 'sent',
      },
      {
        id: 'm2',
        room_id: 'r1',
        sender_id: 'u2',
        body: 'you there?',
        created_at: at(2),
        status: 'sent',
      },
      { id: 'm3', room_id: 'r1', sender_id: 'u1', body: 'yes', created_at: at(3), status: 'sent' },
    ]);
    const msgs = el.querySelectorAll('.msg');
    expect(msgs.length).toBe(3);
    expect(msgs[0].querySelector('.meta')?.textContent).toContain('Bob');
    expect(msgs[1].classList).toContain('grouped');
    expect(msgs[2].classList).toContain('mine');
    expect(msgs[2].querySelector('.meta')?.textContent).toContain('You');
    expect(el.querySelector('.mention')?.textContent).toBe('@ada');
    expect(el.querySelector('h2')?.textContent).toContain('general');
  });

  it('offers retry on a failed message', async () => {
    const failed: ChatMessage = {
      id: '',
      room_id: 'r1',
      sender_id: 'u1',
      body: 'oops',
      client_msg_id: 'c1',
      created_at: at(1),
      status: 'failed',
      error: 'rate limited',
    };
    const { el, store } = await render([failed]);
    expect(el.querySelector('.state')?.textContent).toContain('rate limited');
    el.querySelector<HTMLButtonElement>('.state button')!.click();
    expect(store.retry).toHaveBeenCalledWith(failed);
  });

  it('sends on Enter but not on Shift+Enter', async () => {
    const { fixture, el, store } = await render([]);
    const box = el.querySelector('textarea')!;
    box.value = 'line one';
    box.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    expect(store.send).not.toHaveBeenCalled();
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(store.send).toHaveBeenCalledWith('line one');
    expect(box.value).toBe('');
    expect(el.textContent).toContain('No messages yet');
  });
});
