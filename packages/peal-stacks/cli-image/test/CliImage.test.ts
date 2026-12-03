import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { afterAll } from "vitest";
import { dockerfile, executables, writeBuildContext } from "../src/BuildContext.ts";
import { baseImage } from "../src/Settings.ts";

const work = mkdtempSync(path.join(tmpdir(), "peal-cli-image-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** A release folder: each Linux executable a few bytes, and SHA256SUMS. */
const release = (name: string, tamper = false) => {
  const folder = path.join(work, name);
  mkdirSync(folder, { recursive: true });
  const lines = Object.values(executables).map((file) => {
    const bytes = `synthetic ${file}\n`;
    writeFileSync(path.join(folder, file), bytes);
    const sum = createHash("sha256").update(bytes).digest("hex");
    return `${tamper ? "0".repeat(64) : sum}  ${file}`;
  });
  writeFileSync(path.join(folder, "SHA256SUMS"), `${lines.join("\n")}\n`);
  return folder;
};

describe("the command line's image", () => {
  it("runs the executable for the build's architecture on the pinned base, as nonroot", () => {
    const text = dockerfile("1.2.3", "abc123");

    assert.strictEqual(text.split("\n")[0], `FROM ${baseImage}`);
    assert.include(baseImage, ":nonroot@sha256:");
    assert.include(text, "COPY --chmod=755 peal-linux-${TARGETARCH} /usr/local/bin/peal");
    assert.include(text, 'org.opencontainers.image.version="1.2.3"');
    assert.include(text, 'org.opencontainers.image.revision="abc123"');
    assert.notInclude(text, "RUN ");
  });

  it.effect("builds from the release's executables, named by architecture", () =>
    Effect.gen(function* () {
      const folder = release("good");
      const context = path.join(work, "context-good");

      yield* writeBuildContext({ release: folder, context, version: "1.2.3", revision: "abc123" });

      assert.strictEqual(
        readFileSync(path.join(context, "peal-linux-amd64"), "utf-8"),
        "synthetic peal-linux-x64\n",
      );
      assert.strictEqual(
        readFileSync(path.join(context, "peal-linux-arm64"), "utf-8"),
        "synthetic peal-linux-arm64\n",
      );
      assert.strictEqual(
        readFileSync(path.join(context, "Dockerfile"), "utf-8"),
        dockerfile("1.2.3", "abc123"),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses an executable that is not the release's", () =>
    Effect.gen(function* () {
      const folder = release("tampered", true);

      const error = yield* Effect.flip(
        writeBuildContext({
          release: folder,
          context: path.join(work, "context-tampered"),
          version: "1.2.3",
          revision: "abc123",
        }),
      );

      assert.strictEqual(error._tag, "ChecksumMismatch");
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
