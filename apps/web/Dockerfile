# syntax=docker/dockerfile:1
# InterviewIA — imagem de produção do frontend (landing + console web).
#
# Build: Vite compila a landing (`/`) e o console web (`/app/`, base
# configurada em apps/web/vite.config.ts). Runtime: nginx serve os dois
# estáticos e faz proxy da API no mesmo domínio, para o navegador não
# precisar de CORS nem da porta da API:
#   /api/ /v1/ /health /ready /docs  ->  api:3001
#
# VITE_API_URL é resolvida em build time (o valor fica embutido no bundle):
#   - vazio (padrão): o web usa http://<host>:3001 (fallback do código) —
#     funciona no deploy de um único VPS com a porta da API publicada.
#   - https://app.exemplo.com: mesma origem, via proxy do nginx — o
#     recomendado quando há domínio próprio (ver docs/DEPLOY.md).
# Para trocar o valor, reconstrua a imagem com outro build-arg.
#
# Uso:
#   docker build -f apps/web/Dockerfile -t interviewia-web .
#   docker compose -f docker-compose.prod.yml up -d web

FROM node:22-alpine AS build
WORKDIR /app

# Copia só os manifests primeiro para aproveitar o cache de camadas do `npm ci`.
COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
COPY apps/landing/package.json ./apps/landing/
COPY apps/desktop/package.json ./apps/desktop/
COPY apps/extension/package.json ./apps/extension/
COPY packages/shared/package.json ./packages/shared/
COPY packages/providers/package.json ./packages/providers/
RUN npm ci

COPY . .

ARG VITE_API_URL
ENV VITE_API_URL=${VITE_API_URL}
RUN npm run build -w @interviewia/web \
 && npm run build -w @interviewia/landing

FROM nginx:1.27-alpine AS runtime

COPY --from=build /app/apps/landing/dist /usr/share/nginx/html
COPY --from=build /app/apps/web/dist /usr/share/nginx/html/app

# nginx.conf gerado aqui (não há arquivo separado): o nginx roda como
# usuário `nginx`, na porta 8080, com logs no stdout/stderr do container.
RUN rm -f /etc/nginx/conf.d/default.conf \
 && mkdir -p /tmp/client_body /tmp/proxy /tmp/fastcgi /tmp/uwsgi /tmp/scgi \
 && chown -R nginx:nginx /tmp/client_body /tmp/proxy /tmp/fastcgi /tmp/uwsgi /tmp/scgi /var/cache/nginx \
 && cat > /etc/nginx/nginx.conf <<'EOF'
user nginx;
worker_processes auto;
pid /tmp/nginx.pid;
error_log /dev/stderr warn;

events {
  worker_connections 1024;
}

http {
  include /etc/nginx/mime.types;
  default_type application/octet-stream;
  access_log /dev/stdout;
  sendfile on;
  keepalive_timeout 65;
  gzip on;

  client_body_temp_path /tmp/client_body;
  proxy_temp_path /tmp/proxy;
  fastcgi_temp_path /tmp/fastcgi;
  uwsgi_temp_path /tmp/uwsgi;
  scgi_temp_path /tmp/scgi;

  server {
    listen 8080;
    server_name _;
    root /usr/share/nginx/html;
    index index.html;

    add_header X-Content-Type-Options nosniff;
    add_header X-Frame-Options SAMEORIGIN;

    # Landing pública.
    location / {
      try_files $uri $uri/ /index.html;
    }

    # Console web (build com base /app/).
    location /app/ {
      try_files $uri $uri/ /app/index.html;
    }

    # API no mesmo domínio. O proxy de /v1/ precisa dos headers de
    # upgrade porque /v1/realtime e /v1/audio-stream são WebSocket.
    location /api/ {
      proxy_pass http://api:3001;
      proxy_http_version 1.1;
      proxy_set_header Host $host;
      proxy_set_header X-Real-IP $remote_addr;
      proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
      proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /v1/ {
      proxy_pass http://api:3001;
      proxy_http_version 1.1;
      proxy_set_header Upgrade $http_upgrade;
      proxy_set_header Connection "upgrade";
      proxy_set_header Host $host;
      proxy_set_header X-Real-IP $remote_addr;
      proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
      proxy_set_header X-Forwarded-Proto $scheme;
      proxy_read_timeout 86400;
    }

    location = /health {
      proxy_pass http://api:3001/health;
      proxy_set_header Host $host;
    }

    location = /ready {
      proxy_pass http://api:3001/ready;
      proxy_set_header Host $host;
    }

    location /docs {
      proxy_pass http://api:3001;
      proxy_http_version 1.1;
      proxy_set_header Host $host;
      proxy_set_header X-Real-IP $remote_addr;
      proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
      proxy_set_header X-Forwarded-Proto $scheme;
    }
  }
}
EOF

USER nginx
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
