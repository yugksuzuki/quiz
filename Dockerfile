# Luau: imagem do servidor Node. Gerar: docker build -t luau .
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build:vercel

FROM node:22-slim
ENV NODE_ENV=production PORT=8080 DATABASE_URL=file:/dados/quiz.db QUIZ_TRUST_PROXY=1
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --from=build /app/worker ./worker
COPY --from=build /app/vercel ./vercel
COPY --from=build /app/server ./server
COPY --from=build /app/public/media ./public/media
RUN mkdir -p /dados && chown node:node /dados
USER node
VOLUME /dados
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server/index.js"]
