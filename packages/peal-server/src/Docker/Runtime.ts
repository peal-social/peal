import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import * as Docker from "@alchemy.run/docker";
import * as NodePath from "@effect/platform-node/NodePath";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Hashes from "../Hashes.ts";
import { Engine } from "./Engine.ts";
import { type Budget, nodeMemoryOptions } from "./Memory.ts";
import { pealDockerfile } from "./PealDocker.ts";
import { sharedFolder, writeShared } from "./SharedFiles.ts";
import { steadyBuild } from "./SteadyBuild.ts";

/** The base image's Dockerfile: Node, sharp's C++ runtime and a static ffprobe. */
export const runtimeDockerfile = pealDockerfile("runtime");

/** The pictures the emails show (`peal-emails/src/assets`). */
const emailAssetsFolder = fileURLToPath(
  new URL("../../../peal-emails/src/assets", import.meta.url),
);

/**
 * The lines that write the emails' pictures to `/app/assets/`, where the
 * bundled program looks for them: `peal-emails` reads them next to its
 * module when it loads, and a bundle puts every module in `/app`. They are
 * written from their base64 text, so the lines carry them into a build
 * whose context is not this repository (the runners' bundle folder).
 */
const emailAssetLines = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { join } = yield* Path.Path;
  const names = (yield* fs.readDirectory(emailAssetsFolder)).toSorted();
  const files = yield* Effect.forEach(
    names,
    (name) =>
      fs.readFile(join(emailAssetsFolder, name)).pipe(Effect.map((bytes) => ({ name, bytes }))),
    { concurrency: 1 },
  );

  return files.flatMap(({ name, bytes }): ReadonlyArray<string> => {
    const lines =
      Buffer.from(bytes)
        .toString("base64")
        .match(/.{1,76}/gu) ?? [];
    // A heredoc reaches the shell as one argument, which Linux caps at
    // 128 KiB: the text goes in parts of 64 KiB at most, then is decoded.
    const parts: Array<ReadonlyArray<string>> = [];
    for (let start = 0; start < lines.length; start += 800)
      parts.push(lines.slice(start, start + 800));
    return [
      ...parts.flatMap((part) => [
        `RUN mkdir -p /tmp/assets && cat >> /tmp/assets/${name}.b64 <<'ASSET'`,
        ...part,
        "ASSET",
      ]),
      `RUN mkdir -p /app/assets && base64 -d /tmp/assets/${name}.b64 > /app/assets/${name} && rm /tmp/assets/${name}.b64`,
    ];
  });
}).pipe(Effect.provide(NodePath.layer));

/**
 * The base image's whole Dockerfile: `packages/peal-docker/runtime.Dockerfile`, then the
 * emails' pictures. It copies nothing from its build context.
 */
export const runtimeDockerfileText = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const base = yield* fs.readFileString(runtimeDockerfile, "utf8");

  return [base.trimEnd(), ...(yield* emailAssetLines), ""].join("\n");
}).pipe(Effect.orDie);

/**
 * The base every process of the server runs on, built once on the stage's
 * engine and tagged by its Dockerfile's content, so a deploy that changes
 * neither the file nor the pictures builds nothing. The Api service runs
 * `FROM` it (`image` beside `main`), which orders the service after the
 * build. The Dockerfile is written to a folder of its own, which is also
 * the (empty) build context.
 */
export const RuntimeImage = Effect.gen(function* () {
  const engine = yield* Engine;
  const text = yield* runtimeDockerfileText;
  const { join } = yield* Path.Path;
  const tag = (yield* Hashes.sha256Hex(text)).slice(0, 16);
  const folder = yield* sharedFolder(join(tmpdir(), `peal-runtime-${tag}`));
  yield* writeShared(join(folder, "Dockerfile"), text);
  return yield* Docker.Image("RuntimeImage", {
    ...engine,
    tag,
    build: { context: folder, dockerfile: join(folder, "Dockerfile"), options: steadyBuild() },
  });
}).pipe(Effect.provide(NodePath.layer));

/**
 * The cluster's runners' Dockerfile: the base image's lines, then what a
 * runner image must do (copy the bundle into `/app` and run
 * `/app/runner.mjs`, as `ClusterDocker.SwarmPool` asks).
 *
 * A pool takes a Dockerfile, not an image: `FROM` the image `RuntimeImage`
 * builds would name it, but nothing would order the runners' build after
 * that one, so a first deploy could look the base up before it exists and
 * try to pull it. Built from the same lines on the same engine, the two
 * images share their layers, which BuildKit caches: the base's work is done
 * once either way.
 */
export const runnerDockerfile = (budget: Budget) =>
  Effect.map(runtimeDockerfileText, (text) =>
    [
      text.trimEnd(),
      // The runner's heap, within its share of the server (`Memory.ts`).
      `ENV NODE_OPTIONS=${nodeMemoryOptions(budget, "runner")}`,
      "WORKDIR /app",
      "COPY *.mjs /app/",
      'ENTRYPOINT ["node", "/app/runner.mjs"]',
      "",
    ].join("\n"),
  );
