import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { Action, actionOf, targetsOf } from "../src/Entry.ts";

describe("actionOf", () => {
  it("is the domain and the command in camelCase, dotted", () => {
    expect(actionOf("short-links", "ChooseDefault")).toBe("shortLinks.chooseDefault");
    expect(actionOf("audit-logs", "RecordEntry")).toBe("auditLogs.recordEntry");
    expect(actionOf("posts", "SchedulePost")).toBe("posts.schedulePost");
  });

  it("is always an action the log accepts", () => {
    expect(Schema.is(Action)(actionOf("short-links", "DisableLink"))).toBe(true);
    expect(Schema.is(Action)("short-links.ChooseDefault")).toBe(false);
  });
});

describe("targetsOf", () => {
  it("names each target by its field: a code is a link, a `<type>Id` a `<type>`", () => {
    expect(
      targetsOf({
        workspaceId: "ws-1",
        code: "Abc1234",
        postId: "0195f1a2-0000-7000-8000-000000000001",
        targetId: "target-1",
        socialAccountId: "sa-1",
      }),
    ).toStrictEqual([
      { type: "workspace", id: "ws-1" },
      { type: "link", id: "Abc1234" },
      { type: "post", id: "0195f1a2-0000-7000-8000-000000000001" },
      { type: "postTarget", id: "target-1" },
      { type: "socialAccount", id: "sa-1" },
    ]);
  });

  it("names the social accounts model's own `accountId` a `socialAccount`", () => {
    expect(targetsOf({ workspaceId: "ws-1", accountId: "sa-1" })).toStrictEqual([
      { type: "workspace", id: "ws-1" },
      { type: "socialAccount", id: "sa-1" },
    ]);
  });

  it("leaves out what names nothing, and values that are no id", () => {
    expect(
      targetsOf({
        byDefault: true,
        destination: "https://example.com/a",
        postId: "not an id, it has spaces",
        socialAccountId: "x".repeat(129),
        userId: 7,
        Id: "id-1",
      }),
    ).toStrictEqual([]);
  });
});
