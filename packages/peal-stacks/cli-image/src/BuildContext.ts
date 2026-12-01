import { createHash } from "node:crypto";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ChecksumMismatch } from "./ChecksumMismatch.ts";
import { baseImage } from "./Settings.ts";

/** The release's Linux executables, by Docker's name for their architecture. */
export const executables = {
  amd64: "peal-linux-x64",
  arm64: "peal-linux-arm64",
} as const;

/**
 * The image's Dockerfile: the executable for the build's architecture, as
 * the release attested it, on the pinned base, run as its nonroot user. No
 * `RUN`, so building for either architecture needs no emulation.
 */
export const dockerfile = (version: string, revision: string) =>
  [
    `FROM ${baseImage}`,
    "ARG TARGETARCH",
    "COPY --chmod=755 peal-linux-${TARGETARCH} /usr/local/bin/peal",
    `LABEL org.opencontainers.image.title="peal" \\`,
    `      org.opencontainers.image.description="The peal command line" \\`,
    `      org.opencontainers.image.source="https://github.com/peal-social/peal" \\`,
    `      org.opencontainers.image.url="https://docs.peal.social/developers/cli" \\`,
    `      org.opencontainers.image.version="${version}" \\`,
    `      org.opencontainers.image.revision="${revision}" \\`,
    `      org.opencontainers.image.licenses="Apache-2.0"`,
    `ENTRYPOINT ["/usr/local/bin/peal"]`,
    `CMD ["--help"]`,
    "",
  ].join("\n");

/** The checksums SHA256SUMS lists, by file name. */
export const readChecksums = (text: string): ReadonlyMap<string, string> =>
  new Map(
    text
      .split("\n")
      .map((line) => line.trim().split(/\s+/u))
      .filter((fields) => fields.length === 2)
      .map(([sum = "", file = ""]) => [file.replace(/^\*/u, ""), sum])
  );

/**
 * Writes the build context: each Linux executable of the release folder,
 * checked against its SHA256SUMS and named by its architecture, and the
 * Dockerfile. Answers the context's folder.
 */
export const writeBuildContext = (options: {
  readonly release: string;
  readonly context: string;
  readonly version: string;
  readonly revision: string;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const checksums = readChecksums(
      yield* fs.readFileString(path.join(options.release, "SHA256SUMS"))
    );
    yield* fs.makeDirectory(options.context, { recursive: true });
    for (const [arch, file] of Object.entries(executables)) {
      const bytes = yield* fs.readFile(path.join(options.release, file));
      const sum = yield* Effect.sync(() =>
        createHash("sha256").update(bytes).digest("hex")
      );
      if (checksums.get(file) !== sum) {
        return yield* new ChecksumMismatch({ file });
      }
      yield* fs.writeFile(path.join(options.context, `peal-linux-${arch}`), bytes);
    }
    yield* fs.writeFileString(
      path.join(options.context, "Dockerfile"),
      dockerfile(options.version, options.revision)
    );
    return options.context;
  });
