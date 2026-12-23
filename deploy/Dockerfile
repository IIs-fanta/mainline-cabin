# 仅在系统过旧（例如 CentOS 7）无法直接运行 Node 24 时使用
FROM node:24-slim
WORKDIR /app
COPY package.json ./
COPY server/src ./server/src
COPY dist/web ./dist/web
RUN mkdir -p /data && chown node:node /data
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 DATA_DIR=/data TRUST_PROXY=1 CABIN_TZ=Asia/Shanghai
VOLUME /data
HEALTHCHECK --interval=30s --timeout=4s CMD ["node", "-e", "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server/src/main.ts"]
