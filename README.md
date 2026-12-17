# courier-web

[![CI](https://github.com/ChumelRamirez/courier-web/actions/workflows/ci.yml/badge.svg)](https://github.com/ChumelRamirez/courier-web/actions/workflows/ci.yml)

The **Angular** web app for **Courier**. It talks to [courier-gateway](https://github.com/ChumelRamirez/courier-gateway) over REST for state and one WebSocket for everything live, and works the same on a phone as on a desktop.

> Part of [Courier](https://github.com/ChumelRamirez/courier-deploy): [deploy & architecture](https://github.com/ChumelRamirez/courier-deploy) · [proto](https://github.com/ChumelRamirez/courier-proto) · [gateway](https://github.com/ChumelRamirez/courier-gateway) · [user](https://github.com/ChumelRamirez/courier-user) · [chat](https://github.com/ChumelRamirez/courier-chat) · [notifications](https://github.com/ChumelRamirez/courier-notifications) · **web**

![Courier on desktop](docs/desktop.png)

<p>
  <img src="docs/mobile-rooms.png" alt="Room list on a phone" width="260" />
  <img src="docs/mobile-chat.png" alt="Conversation on a phone" width="260" />
  <img src="docs/desktop-dark.png" alt="Dark mode" width="520" />
</p>

## What makes it feel fast

- **Optimistic sends.** A message appears the moment you press Enter, marked *Sending…*, and is swapped for the server's copy when the `ack` frame arrives (matched by `client_msg_id`). If the gateway answers with an error, or nothing arrives within 10 s, it is marked failed with **Retry** / **Discard**. Retries reuse the same `client_msg_id`, which the chat service de-duplicates.
- **One socket, resilient.** Exponential backoff with jitter (1 s → 15 s), an immediate reconnect when the tab comes back online or into view, and a 25 s ping so idle proxies don't drop it. After every reconnect the app refetches rooms, the badge count and the open room's latest page, so nothing sent while you were offline is missed. While the socket is down, sends fall back to `POST /rooms/{id}/messages`.
- **Signals all the way down.** All chat state lives in one `ChatStore` of Angular signals, and the app runs zoneless, so a new frame re-renders only the rows that changed.
- **Live everywhere.** Per-room unread badges, the notification bell, rooms you were just added to, and `(3) #general · Courier` in the tab title update without a refresh.
- **Scroll that behaves.** The view sticks to the newest message unless you scrolled up, in which case a *↓ N new messages* pill appears. Scrolling to the top loads older history and keeps your place.

## Responsive layout

| Width | Layout |
| --- | --- |
| > 760 px | Room list and conversation side by side |
| ≤ 760 px | One pane at a time, driven by the URL (`/` ↔ `/rooms/:id`), so the phone's back button works; larger touch targets; safe-area insets for notched phones |

Light and dark themes follow the OS, and animations are disabled under `prefers-reduced-motion`.

## Structure

```
src/app/
  core/
    auth.ts, auth.interceptor.ts, auth.guard.ts   session, bearer token, 401 → sign-in
    api.ts                                        typed REST client for /api/v1
    live.ts                                       the WebSocket: status, frames, reconnect
    chat-store.ts                                 all chat state as signals; optimistic sends
    models.ts                                     wire types (protojson, snake_case)
  pages/
    login/                                        sign in / register
    chat/chat.*                                   shell: rooms, notifications, account
    chat/conversation.*                           messages, scrolling, composer
  shared/message-parts.ts                         @mention highlighting, grouping, day breaks
```

## Run locally

Start the backend from [courier-deploy](https://github.com/ChumelRamirez/courier-deploy) (`docker compose up -d`, gateway on `:8080`), then:

```sh
npm ci
npm start            # http://localhost:4200, proxies /api and /ws to localhost:8080
```

## Test

```sh
npx ng test --watch=false   # Vitest + jsdom
```

The unit tests drive the store and socket with a fake WebSocket and Angular's HTTP testing controller: optimistic send → ack, the server echo not duplicating a message, error frames and ack timeouts, the REST fallback, unread counting, resync after reconnect, backoff timing, plus rendering of grouped messages, mentions and retry.

## Container

The [Dockerfile](Dockerfile) builds with Node and serves the static bundle from unprivileged nginx on port 8080. nginx proxies `/api/` and the `/ws` upgrade to `GATEWAY_URL` (default `http://gateway:8080`) and keeps the browser's `Host`, so the gateway's same-origin WebSocket check passes. `index.html` is never cached; hashed bundles are cached for a year.

```sh
docker build -t courier-web .
docker run -p 3000:8080 -e GATEWAY_URL=http://host.docker.internal:8080 courier-web
```

CI publishes `ghcr.io/chumelramirez/courier-web:latest` from `main`.

## License

MIT
