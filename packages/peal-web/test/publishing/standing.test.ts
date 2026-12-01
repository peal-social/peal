import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import type { Target } from "peal-domain-publishing/Post/Target";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import {
  admissionFor,
  listedOf,
  offeredOn,
  offeredOnTarget,
  postViewPath,
} from "#publishing/standing.ts";

const editor = [
  "post:read",
  "post:create",
  "post:update",
  "post:delete",
  "post:schedule",
  "post:approve",
];

const contributor = ["post:read", "post:create", "post:update"];

const target = (
  status: Target["status"],
  liveParts: Target["liveParts"] = []
): Target => ({
  calls: [],
  dueAt: null,
  liveParts,
  round: 1,
  socialAccountId: SocialAccountId.make("x"),
  status,
  targetId: PostTargetId.make("t"),
});

describe("where a post stands", () => {
  it("opens the tab the address names, and every other status in All", () => {
    expect(listedOf("draft")).toStrictEqual({
      listed: "draft",
      view: "drafts",
    });
    expect(listedOf("awaitingApproval")).toStrictEqual({
      listed: "pendingApproval",
      view: "approval",
    });
    expect(listedOf("finished")).toStrictEqual({
      listed: "finished",
      view: "all",
    });
    expect(listedOf("nonsense")).toStrictEqual({
      listed: undefined,
      view: "all",
    });
  });

  it("writes each tab's address", () => {
    expect(postViewPath("approval")).toBe("/posts?status=awaitingApproval");
    expect(postViewPath("all")).toBe("/posts");
  });

  it("offers what the member's role and the post's status allow", () => {
    expect(offeredOn("Draft", editor)).toStrictEqual({
      cancel: false,
      decide: false,
      discard: true,
      edit: true,
      schedule: true,
      unschedule: false,
    });
    expect(offeredOn("Scheduled", contributor)).toStrictEqual({
      cancel: false,
      decide: false,
      discard: false,
      edit: false,
      schedule: false,
      unschedule: false,
    });
    expect(offeredOn("PendingApproval", editor).decide).toBeTruthy();
  });

  it("schedules, asks for an approval, or offers no time, as the model admits", () => {
    expect(admissionFor("never", editor)).toBe("schedule");
    expect(admissionFor("never", contributor)).toBe("none");
    expect(admissionFor("contributors", contributor)).toBe("ask");
    expect(admissionFor("contributors", editor)).toBe("schedule");
    expect(admissionFor("always", editor)).toBe("ask");
  });

  it("offers to send again, check, or leave out the rest, as the target stands", () => {
    const at = DateTime.makeUnsafe("2026-12-01T10:00:00Z");

    expect(
      offeredOnTarget(
        target({
          _tag: "Failed",
          code: null,
          failedAt: at,
          reason: "unavailable",
        }),
        editor
      )
    ).toStrictEqual({ check: false, leaveOut: false, retry: true });
    expect(
      offeredOnTarget(
        target({ _tag: "Unconfirmed", attemptedAt: at, reason: "noResponse" }),
        editor
      )
    ).toStrictEqual({ check: true, leaveOut: false, retry: true });
    expect(
      offeredOnTarget(
        target(
          { _tag: "Failed", code: null, failedAt: at, reason: "unavailable" },
          [
            {
              index: 0,
              permalink: null,
              platformPostId: "1",
              publishedAt: at,
              round: 1,
            },
          ]
        ),
        contributor
      )
    ).toStrictEqual({ check: false, leaveOut: false, retry: false });
  });
});
