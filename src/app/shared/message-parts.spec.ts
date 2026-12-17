import { continues, messageParts, newDay } from './message-parts';

describe('messageParts', () => {
  it('splits out @mentions', () => {
    expect(messageParts('hi @ada_l, see @bob')).toEqual([
      { text: 'hi ', mention: false },
      { text: '@ada_l', mention: true },
      { text: ', see ', mention: false },
      { text: '@bob', mention: true },
    ]);
  });

  it('leaves short handles and plain text alone', () => {
    expect(messageParts('email me @ x@y')).toEqual([{ text: 'email me @ x@y', mention: false }]);
  });
});

describe('grouping', () => {
  const at = (iso: string, sender = 'a') => ({ sender_id: sender, created_at: iso });

  it('groups the same sender within five minutes', () => {
    expect(continues(at('2026-12-17T10:00:00Z'), at('2026-12-17T10:04:00Z'))).toBe(true);
    expect(continues(at('2026-12-17T10:00:00Z'), at('2026-12-17T10:06:00Z'))).toBe(false);
    expect(continues(at('2026-12-17T10:00:00Z'), at('2026-12-17T10:01:00Z', 'b'))).toBe(false);
    expect(continues(undefined, at('2026-12-17T10:00:00Z'))).toBe(false);
  });

  it('marks the first message of each day', () => {
    expect(newDay(undefined, at('2026-12-17T10:00:00'))).toBe(true);
    expect(newDay(at('2026-12-17T10:00:00'), at('2026-12-17T11:00:00'))).toBe(false);
    expect(newDay(at('2026-12-17T10:00:00'), at('2026-12-18T10:00:00'))).toBe(true);
  });
});
