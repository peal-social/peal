# The command line in a container, for CI pipelines and systems the
# executables do not run on (Linux with musl): ghcr.io/peal-social/peal-cli,
# for linux/amd64 and linux/arm64. The release workflow builds it from the
# release's own Linux executables, renamed by Docker's architecture
# (peal-linux-amd64, peal-linux-arm64), so the image runs the bytes the
# release attested; it runs no command, so building it for either
# architecture needs no emulation.
#
#   docker run --rm -e PEAL_API_KEY ghcr.io/peal-social/peal-cli publishing list
#
# The base has glibc and the C++ runtime the executable links against, and
# runs as nonroot (65532).
FROM gcr.io/distroless/cc-debian13:nonroot@sha256:29ee70762214fe8190cea04ef1c0a84a8365879e047ce8f911ae5a5ab2355fa2

ARG TARGETARCH

COPY --chmod=755 peal-linux-${TARGETARCH} /usr/local/bin/peal

ENTRYPOINT ["/usr/local/bin/peal"]
CMD ["--help"]
