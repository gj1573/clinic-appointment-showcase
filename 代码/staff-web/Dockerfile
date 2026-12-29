FROM node:24-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --registry=https://registry.npmjs.org --replace-registry-host=always
COPY index.html vite.config.js ./
COPY src src
RUN VITE_CLINIC_SAME_ORIGIN=true npm run build

FROM nginx:1.28-alpine
COPY --from=build /src/dist /usr/share/nginx/html
