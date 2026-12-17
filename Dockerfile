# syntax=docker/dockerfile:1
# --- Stage 1: build the static bundle with Node ---
FROM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx ng build --configuration production

# --- Stage 2: serve it with nginx (no Node at runtime) ---
FROM nginxinc/nginx-unprivileged:1.29-alpine
ENV GATEWAY_URL=http://gateway:8080
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /src/dist/courier-web/browser /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
