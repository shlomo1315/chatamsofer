# syntax=docker/dockerfile:1
# בנייה ל-AWS ECS Fargate. Debian (ולא alpine) בגלל ה-binding הנייטיב של @napi-rs/canvas.
FROM public.ecr.aws/docker/library/node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev

FROM public.ecr.aws/docker/library/node:22-bookworm-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# משתני NEXT_PUBLIC_* נצרבים בזמן הבנייה, ולכן מועברים כ-build args.
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    SKIP_TYPECHECK=1 \
    BUILD_STANDALONE=1 \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM public.ecr.aws/docker/library/node:22-bookworm-slim AS runner
WORKDIR /app
ARG APP_BUILD_ID=unknown
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_MANUAL_SIG_HANDLE=true \
    APP_BUILD_ID=$APP_BUILD_ID
RUN groupadd -g 1001 app && useradd -u 1001 -g app -m app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
# הקוד קורא קבצים (גופנים, לוגואים, טפסים) מ-public דרך process.cwd()
COPY --from=build --chown=app:app /app/public ./public
COPY --from=build --chown=app:app /app/scripts/fix-missing-cards.mjs ./scripts/fix-missing-cards.mjs
COPY --from=build --chown=app:app /app/scripts/find-card-holder.mjs ./scripts/find-card-holder.mjs
COPY --from=build --chown=app:app /app/node_modules/undici ./node_modules/undici
# קריאת PDF מצורף למייל קוויטל: ה-tracing מעתיק רק את pdf.mjs, בלי ה-worker שנטען בנתיב יחסי
COPY --from=build --chown=app:app /app/node_modules/pdfjs-dist ./node_modules/pdfjs-dist
USER app
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
