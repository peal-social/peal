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
