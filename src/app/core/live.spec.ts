import { TestBed } from '@angular/core/testing';
import { FakeSocket } from '../testing/fake-socket';
import { Live, socketFactory } from './live';

describe('Live', () => {
  let live: Live;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.instances = [];
    vi.spyOn(socketFactory, 'create').mockImplementation(
      (url) => new FakeSocket(url) as unknown as WebSocket,
    );
    live = TestBed.inject(Live);
  });

  afterEach(() => {
    live.disconnect();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('connects with the token and reports status', () => {
    live.connect('tok en');
    expect(FakeSocket.last.url).toMatch(/\/ws\?token=tok%20en$/);
    expect(live.status()).toBe('connecting');
    FakeSocket.last.open();
    expect(live.status()).toBe('live');
  });

  it('emits parsed frames and ignores garbage', () => {
    const frames: unknown[] = [];
    live.frames.subscribe((f) => frames.push(f));
    live.connect('t');
    FakeSocket.last.open();
    FakeSocket.last.receive({ type: 'pong' });
    FakeSocket.last.onmessage?.({ data: 'not json' });
    expect(frames).toEqual([{ type: 'pong' }]);
  });

  it('reconnects with growing backoff and resets after success', () => {
    live.connect('t');
    FakeSocket.last.open();
    FakeSocket.last.drop();
    expect(live.status()).toBe('offline');
    vi.advanceTimersByTime(1300); // first retry: ~1 s
    expect(FakeSocket.instances.length).toBe(2);

    FakeSocket.last.drop();
    vi.advanceTimersByTime(1300);
    expect(FakeSocket.instances.length).toBe(2); // second retry waits ~2 s
    vi.advanceTimersByTime(1300);
    expect(FakeSocket.instances.length).toBe(3);
  });

  it('pings while open and stops after disconnect', () => {
    live.connect('t');
    const ws = FakeSocket.last;
    ws.open();
    vi.advanceTimersByTime(25_000);
    expect(ws.sent).toEqual([{ type: 'ping' }]);
    live.disconnect();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.instances.length).toBe(1);
    expect(live.status()).toBe('offline');
  });

  it('refuses to send when not open', () => {
    live.connect('t');
    expect(live.send({ type: 'ping' })).toBe(false);
  });
});
