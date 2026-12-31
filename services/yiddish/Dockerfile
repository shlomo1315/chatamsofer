# שירות היידיש — נבנה כשירות נפרד (Root Directory: services/yiddish).
# Debian ולא alpine: onnxruntime-node הוא binding נייטיב שבנוי ל-glibc.
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080 VOICE_MODEL_DIR=/data
COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force
COPY server.mjs yiddish.mjs NOTICE.md ./
# רץ כ-root: נפח קבוע (Volume) ב-Railway מחובר כ-root, ומשתמש אחר לא יכול לכתוב אליו.
RUN mkdir -p /data
EXPOSE 8080
CMD ["node", "server.mjs"]
