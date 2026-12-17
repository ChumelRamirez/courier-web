export interface Part {
  text: string;
  mention: boolean;
}

/** Splits a message body so @mentions can be highlighted without innerHTML. */
export function messageParts(body: string): Part[] {
  return body
    .split(/(@[a-z0-9_]{3,32})/i)
    .filter((t) => t !== '')
    .map((text) => ({ text, mention: /^@[a-z0-9_]{3,32}$/i.test(text) }));
}

/** True when b should be drawn under a's header (same sender, within 5 minutes). */
export function continues(
  a: { sender_id: string; created_at?: string } | undefined,
  b: { sender_id: string; created_at?: string },
): boolean {
  if (!a || a.sender_id !== b.sender_id || !a.created_at || !b.created_at) return false;
  return Date.parse(b.created_at) - Date.parse(a.created_at) < 5 * 60_000;
}

/** True when b falls on a different calendar day from a (local time). */
export function newDay(
  a: { created_at?: string } | undefined,
  b: { created_at?: string },
): boolean {
  if (!b.created_at) return false;
  if (!a?.created_at) return true;
  return new Date(a.created_at).toDateString() !== new Date(b.created_at).toDateString();
}
