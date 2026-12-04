# syntax=docker/dockerfile:1
# InterviewIA — imagem de produção da API (Fastify).
#
# Por que compilar os pacotes do workspace:
# `@interviewia/shared` e `@interviewia/providers` apontam hoje para código
# TypeScript (`"main": "./src/index.ts"`, com imports `./x.js` -> `./x.ts`).
# O `tsc` da API emite `dist/` em JS, mas o `node` puro não resolve esses
# pacotes — `node dist/index.js` morre com ERR_MODULE_NOT_FOUND. Por isso o
# estágio de build compila os dois pacotes para JS (com .d.ts, em --strict
# para preservar os tipos de saída do Zod) e aponta o `main` deles para
# `./dist/index.js` — só dentro da imagem, sem tocar nos arquivos do repo.
# Depois disso `npm run build -w @interviewia/api` passa e
# `node apps/api/dist/index.js` sobe normalmente.
#
# Uso:
#   docker build -f apps/api/Dockerfile -t interviewia-api .
#   docker compose -f docker-compose.prod.yml up -d api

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

# 1) Compila os pacotes do workspace para JS + declarações e aponta o
#    `main` deles para o JS compilado (somente dentro da imagem).
# 2) Compila a API (`tsc` -> apps/api/dist).
# O --strict é obrigatório aqui: sem ele o .d.ts emitido perde os tipos de
# saída do Zod (ex.: `mode` vira opcional) e o build da API falha.
RUN npx tsc packages/shared/src/index.ts \
      --outDir packages/shared/dist --rootDir packages/shared/src \
      --module NodeNext --moduleResolution NodeNext --target ES2022 \
      --strict --skipLibCheck --declaration \
 && node -e "const fs=require('fs');const p=process.argv[1];const j=JSON.parse(fs.readFileSync(p,'utf8'));j.main='./dist/index.js';j.types='./dist/index.d.ts';fs.writeFileSync(p,JSON.stringify(j,null,2)+'\n')" packages/shared/package.json \
 && npx tsc packages/providers/src/index.ts \
      --outDir packages/providers/dist --rootDir packages/providers/src \
      --module NodeNext --moduleResolution NodeNext --target ES2022 \
      --strict --skipLibCheck --declaration \
 && node -e "const fs=require('fs');const p=process.argv[1];const j=JSON.parse(fs.readFileSync(p,'utf8'));j.main='./dist/index.js';j.types='./dist/index.d.ts';fs.writeFileSync(p,JSON.stringify(j,null,2)+'\n')" packages/providers/package.json \
 && npm run build -w @interviewia/api

FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    API_PORT=3001
WORKDIR /app

COPY --from=build --chown=node:node /app /app

# Runtime enxuto: remove devDependencies e tudo que só serve ao build/dev.
# As migrations compiladas ficam em apps/api/dist/db/migrate.js e o SQL em
# apps/api/drizzle — ambos são mantidos (o serviço `migrate` do compose usa
# esta mesma imagem com `node apps/api/dist/db/migrate.js`).
RUN npm prune --omit=dev \
 && rm -rf apps/web apps/landing apps/desktop apps/extension \
    packages/shared/src packages/providers/src \
    apps/api/src docs .github \
    CHANGELOG.md CODE_OF_CONDUCT.md CONTRIBUTING.md \
 && mkdir -p /app/data \
 && chown node:node /app/data

USER node
EXPOSE 3001

# Liveness: /health nunca exige segredo nem banco (o storage pode ser JSON).
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${API_PORT:-3001}/health" || exit 1

# Toda a configuração vem de variáveis de ambiente (ver .env.example).
# Obrigatória no boot: JWT_SECRET (>= 32 caracteres).
CMD ["node", "apps/api/dist/index.js"]
