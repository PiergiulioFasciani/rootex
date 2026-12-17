# ---- build the browser client -------------------------------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# (the desktop app's Electron is not needed in the server image)
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# ---- runtime: Node + TeX Live -------------------------------------------------
FROM node:22-bookworm-slim

# A broad TeX Live selection (~2 GB) that covers most academic papers, theses and
# journal classes. The ACM template also needs texlive-fonts-extra (Libertine fonts, ~1 GB);
# build with --build-arg TEXLIVE=texlive-full for everything (~5 GB).
ARG TEXLIVE="texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended \
  texlive-science texlive-bibtex-extra texlive-pictures texlive-publishers texlive-xetex \
  texlive-luatex texlive-lang-european texlive-lang-italian texlive-lang-french \
  texlive-plain-generic biber latexmk lmodern cm-super fonts-lmodern"

RUN apt-get update \
  && apt-get install -y --no-install-recommends ${TEXLIVE} fontconfig ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /data && chown node:node /data

# Docker CLI, only used when COMPILE_SANDBOX=docker (see docker-compose.sandbox.yml).
COPY --from=docker:27-cli /usr/local/bin/docker /usr/local/bin/docker

WORKDIR /app
COPY --from=build --chown=node:node /app /app

ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
USER node
EXPOSE 3000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
