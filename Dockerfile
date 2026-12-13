FROM node:24-alpine AS base

WORKDIR /usr/app
COPY ./package.json \
     ./package-lock.json \
     ./next.config.mjs \
     ./prisma.config.ts \
     ./tsconfig.json \
     ./reset.d.ts \
     ./tailwind.config.js \
     ./postcss.config.js ./
COPY ./scripts ./scripts
COPY ./prisma ./prisma

# Keep --ignore-scripts so esbuild, unrs-resolver, and other packages do not
# run native-compilation steps that Alpine lacks build tools for.
RUN apk add --no-cache openssl && \
    for i in 1 2 3 4 5; do \
      npm ci --ignore-scripts --fetch-retries=5 --fetch-timeout=600000 && exit 0; \
      echo "npm ci failed (attempt $i of 5), retrying in 10s..."; \
      sleep 10; \
    done; \
    exit 1

# Run only the @prisma/engines postinstall to download the schema engine binary
# (needed by `prisma migrate deploy` at container start). All other postinstalls
# are intentionally skipped by --ignore-scripts above.
RUN node node_modules/@prisma/engines/scripts/postinstall.js

COPY ./src ./src
COPY ./messages ./messages

# Prisma 7 generates the client into ./src/generated/prisma instead of
# node_modules, so this has to run after the source tree is in place.
RUN npx prisma generate

ENV NEXT_TELEMETRY_DISABLED=1

COPY scripts/build.env .env
RUN npm run build

# Next.js copies .env into the standalone output, which would ship the mocked
# build values (a database URL pointing at `db`, placeholder S3 and OpenAI
# credentials) inside the image. Real configuration comes from the container
# environment and would win, but a variable the operator *forgot* to set would
# silently resolve to a build placeholder instead of failing. Drop it.
RUN rm -f .next/standalone/.env

# ─── Prisma CLI stage ────────────────────────────────────────────────────────
# Install prisma (and ALL its transitive JS deps: effect, c12, mysql2, etc.)
# in a clean isolated directory so we can copy them wholesale into the runner.
# Using --ignore-scripts skips native-compilation; the schema engine binary
# comes from base's @prisma/engines which ran its postinstall separately.
FROM node:24-alpine AS prisma-cli
COPY --from=base /usr/app/node_modules/prisma/package.json /tmp/prisma-ver.json
RUN mkdir /prisma-cli && \
    printf '{}' > /prisma-cli/package.json && \
    cd /prisma-cli && \
    PRISMA_VER=$(node -p "require('/tmp/prisma-ver.json').version") && \
    npm install --no-audit --no-fund --ignore-scripts "prisma@${PRISMA_VER}"

FROM node:24-alpine AS runner

EXPOSE 3000/tcp
HEALTHCHECK --interval=30s --timeout=10s --start-period=90s --retries=3 \
  CMD node -e "const h=require('http');h.get({host:'localhost',port:3000,path:'/'},r=>{process.exit(r.statusCode>=500?1:0)}).on('error',()=>process.exit(1))"
WORKDIR /usr/app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# The standalone server binds to localhost by default, which is unreachable
# from outside the container.
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

RUN apk add --no-cache openssl

# The traced server, plus the two things tracing cannot know about: the static
# assets it serves and the public/ directory.
COPY --from=base /usr/app/.next/standalone ./
COPY --from=base /usr/app/.next/static ./.next/static
COPY ./public ./public

# prisma.config.ts carries the connection URLs that used to live in
# schema.prisma; `prisma migrate deploy` reads it at container start.
COPY --from=base /usr/app/prisma ./prisma
COPY --from=base /usr/app/prisma.config.ts ./
# 1. Bring in ALL prisma transitive JS deps (effect, c12, mysql2, deepmerge-ts…)
COPY --from=prisma-cli /prisma-cli/node_modules ./node_modules
# 2. Override @prisma with base's copy — it has the downloaded schema engine binary.
COPY --from=base /usr/app/node_modules/@prisma ./node_modules/@prisma
# 3. Override the CLI itself with base's copy (same version, just for consistency).
COPY --from=base /usr/app/node_modules/prisma ./node_modules/prisma
COPY ./scripts ./scripts

ENTRYPOINT ["/bin/sh", "/usr/app/scripts/container-entrypoint.sh"]
