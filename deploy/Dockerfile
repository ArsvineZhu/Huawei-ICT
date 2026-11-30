FROM oven/bun:1.4.4 AS dependencies
WORKDIR /opt/mingzheng
COPY package.json bun.lock ./
COPY .layers/packages/*.tgz .layers/packages/
RUN bun install --production --frozen-lockfile

FROM oven/bun:1.4.4 AS web-build
WORKDIR /opt/mingzheng/web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web .
RUN bun run build

FROM rust:1.100.0-slim-bookworm AS nexus-build
WORKDIR /opt/nexus-service
COPY .layers/Nous/crates/nexus-service/Cargo.toml .layers/Nous/crates/nexus-service/Cargo.lock ./
COPY .layers/Nous/crates/nexus-service/src src
RUN cargo build --locked --release

FROM debian:bookworm-slim AS nexus
COPY --from=nexus-build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get -o Acquire::Retries=3 update \
    && apt-get -o Acquire::Retries=3 install --no-install-recommends -y curl \
    && rm -rf /var/lib/apt/lists/*
COPY --from=nexus-build /opt/nexus-service/target/release/nexus-service /usr/local/bin/nexus-service
ENV NEXUS_BIND=0.0.0.0:7341
EXPOSE 7341
USER 65534:65534
CMD ["nexus-service"]

FROM oven/bun:1.4.4 AS app
WORKDIR /opt/mingzheng
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get -o Acquire::Retries=3 update \
    && apt-get -o Acquire::Retries=3 install --no-install-recommends -y poppler-utils \
    && rm -rf /var/lib/apt/lists/*
COPY --from=dependencies /opt/mingzheng/node_modules node_modules
COPY src src
COPY --from=web-build /opt/mingzheng/public public
COPY data data
ENV HOST=0.0.0.0 PORT=4173 STATE_DIR=/var/lib/mingzheng
EXPOSE 4173
CMD ["bun", "src/server/index.ts"]
