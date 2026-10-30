# ELI5 Shorts Engine - portable runtime image (FND-07, D-16).
# The same `pnpm eli5 run` runs here, in GitHub Actions and on a VPS.
# Secrets arrive only at runtime via --env-file; nothing secret is in the build context (.dockerignore).
FROM node:24-bookworm-slim

ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true

# Chrome Headless Shell libs for Debian bookworm (Debian package names: libasound2, not the Ubuntu 24.04 t64 variant),
# fonts for captions/emoji, ffmpeg for ffprobe and later audio steps.
RUN apt-get update && apt-get install -y --no-install-recommends \
    libnss3 libdbus-1-3 libatk1.0-0 libgbm-dev libasound2 libxrandr2 libxkbcommon-dev \
    libxfixes3 libxcomposite1 libxdamage1 libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2 \
    fonts-noto-color-emoji fonts-inter ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN npm i -g pnpm@12.16.1

WORKDIR /app

# T-01-28: everything from here on runs as the base image's non-root 'node' user (uid 1000).
# The install itself runs as node because pnpm writes node_modules/.pnpm-workspace-state-v1.json
# with mode 0600; a root-owned install makes `pnpm eli5` re-install (and fail) as node on every run.
RUN chown node:node /app
USER node

# Manifests first so the dependency layer is cached across source-only changes.
COPY --chown=node:node package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY --chown=node:node packages/core/package.json packages/core/
COPY --chown=node:node apps/video/package.json apps/video/
COPY --chown=node:node apps/pipeline/package.json apps/pipeline/
RUN pnpm install --frozen-lockfile

COPY --chown=node:node . .

# Chrome Headless Shell. Remotion looks it up under <cwd>/node_modules/.remotion and `pnpm eli5`
# runs with cwd /app, so the renderer is resolved from the pipeline package and the download is
# made from /app.
RUN pnpm --filter @eli5/pipeline exec node -e "const r = require('@remotion/renderer'); process.chdir('/app'); r.ensureBrowser().then(() => console.log('chrome headless shell ready'))"

# Job dir and local DB dir; mount named volumes here (they inherit node ownership).
RUN mkdir -p /app/runs /app/.data

ENTRYPOINT ["pnpm", "eli5"]
CMD ["run"]
