# Optional custom CI image for Ankra (entire-agents-ci).
# Base CI runs on mcr.microsoft.com/playwright:v1.64.1-noble with user-space tool
# caching in ci/steps/install.sh; building and publishing this image to the org
# Harbor registry removes the cold toolchain bootstrap on build/test pods.
FROM mcr.microsoft.com/playwright:v1.64.1-noble

ARG DEBIAN_FRONTEND=noninteractive
ARG VITE_PLUS_VERSION=1.4.0

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    build-essential \
    ca-certificates \
    curl \
    git \
    jq \
    libsecret-1-dev \
    pkg-config \
    python3 \
    xvfb \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g "vite-plus@${VITE_PLUS_VERSION}" \
  && npm cache clean --force
