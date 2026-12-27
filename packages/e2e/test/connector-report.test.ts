import { describe, expect, it } from "@effect/vitest";
import { allSocialPlatforms } from "@peal/shared/Platforms";

import type { LiveConnection } from "../src/connector-report.ts";
import { reportConnections } from "../src/connector-report.ts";

const everyPlatform = new Set<string>(allSocialPlatforms);

const verdictOf = (connection: Omit<LiveConnection, "handle" | "platform">) =>
  reportConnections(everyPlatform, [
    { ...connection, handle: "@test", platform: "x" },
  ]).find(({ platform }) => platform === "x")?.verdict;

describe("the staging connector report", () => {
  it("fails an account that can no longer publish", () => {
    expect(verdictOf({ status: "needsReconnect" })).toBe("fail");
    expect(verdictOf({ paused: true, status: "active" })).toBe("fail");
    expect(verdictOf({ status: "active" })).toBe("ok");
    expect(verdictOf({ status: "expiringSoon" })).toBe("ok");
  });

  it("never reports a platform nobody connected as working", () => {
    expect(verdictOf({ status: "disconnected" })).toBe("skip");
    expect(
      reportConnections(everyPlatform, []).map(({ verdict }) => verdict)
    ).toEqual(allSocialPlatforms.map(() => "skip"));
  });

  it("fails a platform the server has no credentials for", () => {
    const configured = new Set(everyPlatform);
    configured.delete("threads");

    expect(
      reportConnections(configured, []).filter(
        ({ verdict }) => verdict === "fail"
      )
    ).toMatchObject([{ platform: "threads" }]);
  });
});
