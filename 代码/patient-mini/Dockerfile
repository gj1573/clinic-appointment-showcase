FROM node:24-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --registry=https://registry.npmjs.org --replace-registry-host=always
COPY index.html vite.config.js .env.demo ./
COPY src src
ARG VITE_RESCHEDULE_ENABLED=false
RUN npm run build:h5 -- --mode demo

FROM nginx:1.28-alpine
COPY --from=build /src/dist/build/h5 /usr/share/nginx/html
