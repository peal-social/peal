# app-images.yml builds and publishes this next to every server image. app.stack.ts builds it on the
# Docker host when none was published. Both pass the two images pinned by digest: no version lives here.
ARG PEAL_SERVER_IMAGE
ARG POSTGRES_IMAGE

FROM ${PEAL_SERVER_IMAGE} AS program
WORKDIR /app
RUN bun build packages/server/src/backup/main.ts --target=bun --compile --outfile=/tmp/peal-backup

FROM ${POSTGRES_IMAGE}
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=program --chmod=0755 /tmp/peal-backup /usr/local/bin/peal-backup
# The PostgreSQL image has none of the certificate authorities that `sslmode=verify-full` checks against.
COPY --from=program /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
RUN install -d -o postgres -g postgres -m 0700 /work
ENV PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/lib/postgresql/18/bin"
USER postgres
ENTRYPOINT ["peal-backup"]
CMD ["run"]
