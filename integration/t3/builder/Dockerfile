# Makes AskerDo's window for each new T3 Nightly and offers it to the user's PCs (docs/t3/builder.md).
# From the repo root: docker build -f integration/t3/builder/Dockerfile -t askerdo-window-builder integration/t3/builder
FROM node:26.14.0-bookworm-slim

# What T3's test browser needs to run. The browser itself comes with each build, in the version T3 names.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates fonts-liberation libasound2 libatk-bridge2.0-0 \
    libatk1.0-0 libatspi2.0-0 libcairo2 libcups2 libdbus-1-3 libdrm2 libgbm1 libnspr4 libnss3 libpango-1.0-0 libx11-6 libxcb1 \
    libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2 && rm -rf /var/lib/apt/lists/*

COPY builder.mjs window.mjs /builder/
ENV NODE_ENV=production
EXPOSE 17490
CMD ["node", "/builder/builder.mjs"]
