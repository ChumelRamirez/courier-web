import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { FakeSocket } from '../testing/fake-socket';
import { authInterceptor } from './auth.interceptor';
import { ACK_TIMEOUT_MS, ChatStore } from './chat-store';
import { socketFactory } from './live';
import { Message, Room, User } from './models';

const me: User = { id: 'u1', username: 'ada', display_name: 'Ada' };
const bob: User = { id: 'u2', username: 'bob', display_name: 'Bob' };
const general: Room = { id: 'r1', name: 'general', is_private: false, member_ids: ['u1', 'u2'] };
const random: Room = { id: 'r2', name: 'random', is_private: false, member_ids: ['u1'] };
const lobby: Room = { id: 'r3', name: 'lobby', is_private: false, member_ids: ['u2'] };

const msg = (id: string, over: Partial<Message> = {}): Message => ({
  id,
  room_id: 'r1',
  sender_id: 'u2',
  body: 'hello ' + id,
  created_at: `2026-12-17T10:00:0${id.slice(-1)}Z`,
  ...over,
});

describe('ChatStore', () => {
  let store: ChatStore;
  let http: HttpTestingController;
  let ws: FakeSocket;

  beforeEach(async () => {
    FakeSocket.instances = [];
    vi.spyOn(socketFactory, 'create').mockImplementation(
      (url) => new FakeSocket(url) as unknown as WebSocket,
    );
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('c-1-2-3-4');
    localStorage.setItem('courier.token', 'tok');
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    store = TestBed.inject(ChatStore);
    http = TestBed.inject(HttpTestingController);

    const started = store.start();
    const meReq = http.expectOne('/api/v1/me');
    expect(meReq.request.headers.get('Authorization')).toBe('Bearer tok');
    meReq.flush({ user: me });
    await Promise.resolve();
    await Promise.resolve();
    http.expectOne('/api/v1/rooms?include_public=true').flush({ rooms: [general, random, lobby] });
    http.expectOne('/api/v1/notifications/unread-count').flush({ count: '2' });
    await started;
    ws = FakeSocket.last;
    ws.open();
  });

  afterEach(() => {
    store.stop();
    localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function openGeneral(messages: Message[] = [msg('m2'), msg('m1')]) {
    const selected = store.select('r1');
    http.expectOne('/api/v1/rooms/r1/messages?limit=50').flush({ messages, has_more: true });
    await flush();
    http.expectOne('/api/v1/users?ids=u2').flush({ users: [bob] });
    await selected;
  }

  async function flush() {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  }

  it('splits rooms into mine and public, and loads the badge', () => {
    expect(store.myRooms().map((r) => r.name)).toEqual(['general', 'random']);
    expect(store.publicRooms().map((r) => r.name)).toEqual(['lobby']);
    expect(store.notificationCount()).toBe(2);
  });

  it('loads history oldest first and resolves senders', async () => {
    await openGeneral();
    expect(store.activeMessages().map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(store.activeHasMore()).toBe(true);
    expect(store.displayName('u2')).toBe('Bob');
  });

  it('shows a sent message at once and confirms it on ack', async () => {
    await openGeneral();
    store.send('  hi bob  ');
    const pending = store.activeMessages().at(-1)!;
    expect(pending).toMatchObject({ body: 'hi bob', status: 'pending', sender_id: 'u1' });
    expect(ws.sent).toEqual([
      { type: 'send', room_id: 'r1', body: 'hi bob', client_msg_id: 'c-1-2-3-4' },
    ]);

    ws.receive({
      type: 'ack',
      client_msg_id: 'c-1-2-3-4',
      data: msg('m9', { sender_id: 'u1', body: 'hi bob', created_at: '2026-12-17T10:00:09Z' }),
    });
    await flush();
    const list = store.activeMessages();
    expect(list.length).toBe(3);
    expect(list.at(-1)).toMatchObject({ id: 'm9', status: 'sent' });
  });

  it('does not duplicate when the broadcast of my own message arrives too', async () => {
    await openGeneral();
    store.send('hi');
    const echo = msg('m9', { sender_id: 'u1', body: 'hi', client_msg_id: 'c-1-2-3-4' });
    ws.receive({ type: 'message', data: echo });
    ws.receive({ type: 'ack', client_msg_id: 'c-1-2-3-4', data: echo });
    await flush();
    expect(store.activeMessages().filter((m) => m.body === 'hi').length).toBe(1);
    expect(store.unread()).toEqual({});
  });

  it('marks a send failed on an error frame and can retry it', async () => {
    await openGeneral();
    store.send('spam');
    ws.receive({ type: 'error', client_msg_id: 'c-1-2-3-4', error: 'rate limited' });
    await flush();
    const failed = store.activeMessages().at(-1)!;
    expect(failed).toMatchObject({ status: 'failed', error: 'rate limited' });

    store.retry(failed);
    expect(store.activeMessages().at(-1)!.status).toBe('pending');
    expect(ws.sent.length).toBe(2);
  });

  it('fails a send that is never acknowledged', async () => {
    await openGeneral();
    vi.useFakeTimers();
    store.send('anyone?');
    vi.advanceTimersByTime(ACK_TIMEOUT_MS + 1);
    expect(store.activeMessages().at(-1)).toMatchObject({
      status: 'failed',
      error: 'Not delivered',
    });
  });

  it('falls back to REST while the socket is down', async () => {
    await openGeneral();
    ws.readyState = WebSocket.CLOSED;
    store.send('via rest');
    const req = http.expectOne({ method: 'POST', url: '/api/v1/rooms/r1/messages' });
    expect(req.request.body).toEqual({ body: 'via rest', client_msg_id: 'c-1-2-3-4' });
    req.flush({
      message: msg('m9', { sender_id: 'u1', body: 'via rest', client_msg_id: 'c-1-2-3-4' }),
    });
    await flush();
    expect(store.activeMessages().at(-1)).toMatchObject({ id: 'm9', status: 'sent' });
  });

  it('counts unread messages in rooms that are not open', async () => {
    await openGeneral();
    ws.receive({ type: 'message', data: msg('m5', { room_id: 'r2' }) });
    ws.receive({ type: 'message', data: msg('m6', { room_id: 'r2' }) });
    await flush();
    expect(store.unread()).toEqual({ r2: 2 });
    expect(store.totalUnread()).toBe(2);

    const opened = store.select('r2');
    expect(store.unread()).toEqual({});
    http.expectOne('/api/v1/rooms/r2/messages?limit=50').flush({ messages: [], has_more: false });
    await opened;
  });

  it('appends live messages to the open room', async () => {
    await openGeneral();
    ws.receive({ type: 'message', data: msg('m7') });
    await flush();
    expect(store.activeMessages().map((m) => m.id)).toEqual(['m1', 'm2', 'm7']);
  });

  it('reloads rooms when a message arrives for an unknown room', async () => {
    ws.receive({ type: 'message', data: msg('m1', { room_id: 'new' }) });
    await flush();
    http
      .expectOne('/api/v1/rooms?include_public=true')
      .flush({ rooms: [general, { ...general, id: 'new', name: 'new' }] });
    await flush();
    http.expectOne('/api/v1/users?ids=u2').flush({ users: [bob] });
    await flush();
    expect(store.rooms().length).toBe(2);
    expect(store.unread()).toEqual({ new: 1 });
  });

  it('bumps the notification badge on a notification frame', async () => {
    ws.receive({ type: 'notification', data: { id: 'n1' } });
    await flush();
    expect(store.notificationCount()).toBe(3);
    expect(store.notificationPulse()).toBe(1);
  });

  it('resyncs after a reconnect', async () => {
    await openGeneral();
    vi.useFakeTimers();
    ws.drop();
    vi.advanceTimersByTime(1300);
    FakeSocket.last.open();
    vi.useRealTimers();
    http.expectOne('/api/v1/rooms?include_public=true').flush({ rooms: [general] });
    http.expectOne('/api/v1/notifications/unread-count').flush({ count: 0 });
    await flush();
    http
      .expectOne('/api/v1/rooms/r1/messages?limit=50')
      .flush({ messages: [msg('m3'), msg('m2')], has_more: true });
    await flush();
    expect(store.activeMessages().map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
  });
});
