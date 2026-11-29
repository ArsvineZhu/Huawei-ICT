FROM oven/bun:1.4.4 AS dependencies
WORKDIR /opt/mingzheng
COPY package.json bun.lock ./
RUN bun install --production --frozen-lockfile

FROM oven/bun:1.4.4
WORKDIR /opt/mingzheng
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get -o Acquire::Retries=3 update \
    && apt-get -o Acquire::Retries=3 install --no-install-recommends -y poppler-utils \
    && rm -rf /var/lib/apt/lists/*
COPY --from=dependencies /opt/mingzheng/node_modules node_modules
COPY src src
COPY public public
COPY data data
ENV HOST=0.0.0.0 PORT=4173 STATE_DIR=/var/lib/mingzheng
EXPOSE 4173
CMD ["bun", "src/server/index.ts"]
