# syntax=docker/dockerfile:1.28.0@sha256:bb22d9815c728170f72750f4e5b0d672e06176142e1d602c7e66c050100b7e5b

# The base every process of the server runs on: the Api service and the
# cluster's runners. Node, as Alchemy's runtimes run, on Debian's slim image,
# which carries the C++ runtime (libstdc++, libgcc) sharp's prebuilt libvips
# links against; and ffprobe, which reads a video's dimensions, duration and
# codec: a static build, so it needs no shared library. Both pinned by
# digest, as packages/peal-docker/server.Dockerfile pins them.
#
# It copies nothing from its build context. The runners' image is this file
# followed by the runner's own lines (Runtime.ts), built in the runner's
# bundle folder; the Api's is built FROM the image this file makes.
FROM node:26.13.1-trixie-slim@sha256:e6bedef217677b276c591795e169840edd9096dbf13f29df8ef8d1856b8820bc
COPY --from=mwader/static-ffmpeg:9.0.2-1@sha256:f5d100184884eb3e82b0eb14bb5ebf98da99826ac824989720297fb9ef21c822 /ffprobe /usr/local/bin/ffprobe
ENV NODE_ENV=production PEAL_FFPROBE_PATH=/usr/local/bin/ffprobe
# sharp is native, so no bundle holds it: the bundles (/app/*.mjs) import it
# by a name the bundler does not follow (Media/FileProbe.ts), and Node finds
# it here, in /app/node_modules. Pinned with its prebuilt binary and libvips
# for the architecture the image is built for (amd64 on Peal's servers,
# arm64 on a developer's Apple machine), and the packages it requires, at
# the versions sharp 0.35.5 names.
ARG TARGETARCH
RUN case "${TARGETARCH}" in \
      amd64) binary="@img/sharp-linux-x64@0.35.5 @img/sharp-libvips-linux-x64@1.3.4" ;; \
      arm64) binary="@img/sharp-linux-arm64@0.35.5 @img/sharp-libvips-linux-arm64@1.3.4" ;; \
      *) echo "sharp has no prebuilt binary pinned here for ${TARGETARCH}" >&2; exit 1 ;; \
    esac \
  && mkdir -p /app \
  && npm install --prefix /app --no-save --no-package-lock --no-audit --no-fund --omit=dev \
    sharp@0.35.5 ${binary} @img/colour@1.1.0 detect-libc@2.1.2 semver@7.8.5 \
  && npm cache clean --force
