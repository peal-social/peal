import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { brandRoot } from "../src/Caddyfile.ts";
import { uptimeDockerfile } from "../src/Uptime.ts";

layer(NodeServices.layer)((it) => {
  describe("the Uptime stack's images", () => {
    it.effect("copies the status page's brand files where its Caddyfile serves them", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dockerfile = yield* fs.readFileString(uptimeDockerfile("caddy"));
        assert.include(dockerfile.split("\n"), `COPY brand/ ${brandRoot}/`);
      }),
    );

    it.effect("copies Gatus's configuration where Gatus reads it", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dockerfile = yield* fs.readFileString(uptimeDockerfile("gatus"));
        assert.include(dockerfile.split("\n"), "COPY config.yaml /config/config.yaml");
      }),
    );
  });
});
