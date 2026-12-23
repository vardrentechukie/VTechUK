# One image for both services (SURFACE=company or platform) and for the migration job. No settings or secrets are built in.
FROM node:24-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run typecheck && npm test && npm run build
# The build copies the whole project into its output. The service needs none of it.
RUN cd .next/standalone && rm -rf src tests sql scripts public docs infra Dockerfile cloudbuild.yaml README.md tsconfig.json

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/scripts/migrate.mjs ./scripts/
COPY --from=build /app/sql ./sql
USER node
EXPOSE 8080
CMD ["node", "server.js"]
