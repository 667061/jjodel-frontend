# Demo image of the Jjodel frontend (thesis MLM extension), offline mode only.
# Build context: the repository root. Run with demo/compose.yaml (see demo/README.md).
# Differs from the upstream Dockerfile in two points, both needed to build this branch:
#   - installs from package-lock.json (npm ci), so the image has the tested dependency versions;
#   - gives `vite build` 4 GB of heap (the upstream build runs out of memory in Docker).
FROM node:22-alpine AS builder
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --legacy-peer-deps --no-audit --no-fund
COPY frontend/ .
ENV NODE_OPTIONS="--openssl-legacy-provider --max-old-space-size=4096"
ENV CI=
RUN npm run build

FROM nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx-standalone.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
