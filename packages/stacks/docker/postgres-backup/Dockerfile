# app-images.yml builds and publishes this next to every server image. app.stack.ts builds it on the
# Docker host when none was published. Both pass the two images pinned by digest: no version lives here.
ARG PEAL_SERVER_IMAGE
ARG POSTGRES_IMAGE

FROM ${PEAL_SERVER_IMAGE} AS program
WORKDIR /app
RUN bun build packages/server/src/backup/main.ts --target=bun --compile --outfile=/tmp/peal-backup

FROM ${POSTGRES_IMAGE}
COPY --from=program --chmod=0755 /tmp/peal-backup /usr/local/bin/peal-backup
RUN install -d -o postgres -g postgres -m 0700 /work
ENV PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/lib/postgresql/18/bin"
USER postgres
ENTRYPOINT ["peal-backup"]
CMD ["run"]
