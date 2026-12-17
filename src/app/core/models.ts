// Wire types returned by courier-gateway. The gateway marshals protobuf
// messages with protojson (snake_case field names, RFC 3339 timestamps).

export interface User {
  id: string;
  username: string;
  email?: string;
  display_name: string;
  created_at?: string;
}

export interface AuthResponse {
  user: User;
  access_token: string;
  expires_at: string;
}

export interface Room {
  id: string;
  name: string;
  is_private: boolean;
  member_ids: string[];
  created_by?: string;
  created_at?: string;
}

export interface Message {
  id: string;
  room_id: string;
  sender_id: string;
  body: string;
  client_msg_id?: string;
  mentions?: string[];
  created_at?: string;
}

export type NotificationKind =
  'NOTIFICATION_KIND_UNSPECIFIED' | 'NOTIFICATION_KIND_MESSAGE' | 'NOTIFICATION_KIND_MENTION';

export interface Notification {
  id: string;
  kind: NotificationKind;
  room_id: string;
  message_id: string;
  actor_id: string;
  preview: string;
  read: boolean;
  created_at?: string;
}

/** A frame pushed by the gateway over /ws. */
export type ServerFrame =
  | { type: 'message'; data: Message }
  | { type: 'notification'; data: Notification }
  | { type: 'ack'; client_msg_id: string; data: Message }
  | { type: 'error'; client_msg_id?: string; error: string }
  | { type: 'pong' };

/** A message as the UI shows it: confirmed by the server, or still in flight. */
export interface ChatMessage extends Message {
  status: 'sent' | 'pending' | 'failed';
  error?: string;
}
