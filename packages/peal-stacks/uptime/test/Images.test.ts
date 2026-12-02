import { assert, describe, it } from "@effect/vitest";
import { pealDockerfileText } from "peal-server/Docker/PealDocker";
import { brandRoot } from "../src/Caddyfile.ts";

describe("the Uptime stack's images", () => {
  it("copies the status page's brand files where its Caddyfile serves them", () => {
    assert.include(pealDockerfileText("uptime-caddy").split("\n"), `COPY brand/ ${brandRoot}/`);
  });

  it("copies Gatus's configuration where Gatus reads it", () => {
    assert.include(pealDockerfileText("uptime-gatus").split("\n"), "COPY config.yaml /config/config.yaml");
  });
});
