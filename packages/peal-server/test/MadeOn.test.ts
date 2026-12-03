// Whether a post reads as an approved change leaves it, which a redelivered
// run of the agent's Application policy asks once the post moved past the
// confirmed revision (`src/Agent/MadeOn.ts`). Synthetic ids only.
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import type { Change } from "peal-domain-agent/Approval/Change";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import { Month } from "peal-domain-publishing/Schedule/Schedule";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { madeOn } from "../src/Agent/MadeOn.ts";

type Created = Extract<PostState, { readonly _tag: "Created" }>;

const postId = PostId.make("0195f1a2-0000-7000-8000-0000000000bb");
const at = DateTime.makeUnsafe("2030-01-15T09:00:00Z");
const schedule: Change = { _tag: "SchedulePost", postId, at };

const post = (status: Created["status"]): Created => ({
  _tag: "Created",
  workspaceId: WorkspaceId.make("ws-made-on"),
  authorId: null,
  content: { parts: [{ text: "Synthetic text", media: [], delaySeconds: 0 }] },
  targets: [],
  revision: 1,
  requests: 0,
  approvedSubject: null,
  status,
});

const scheduledAt = (iso: string) =>
  post({
    _tag: "Scheduled",
    schedule: { at: DateTime.makeUnsafe(iso), timeZone: TimeZone.make("UTC") },
    slot: null,
    month: Month.make("2030-01"),
  });

describe("a post read as a change leaves it", () => {
  it("has the change's time", () => {
    expect(madeOn(schedule, scheduledAt("2030-01-15T09:00:00Z"))).toBe(true);
  });

  it("has a time up to a minute later: publishing gave a time just past the time now", () => {
    expect(madeOn(schedule, scheduledAt("2030-01-15T09:00:42Z"))).toBe(true);
    expect(madeOn(schedule, scheduledAt("2030-01-15T09:01:00Z"))).toBe(true);
  });

  it("does not, with another time or as a draft", () => {
    expect(madeOn(schedule, scheduledAt("2030-01-15T09:01:01Z"))).toBe(false);
    expect(madeOn(schedule, scheduledAt("2030-01-15T08:59:59Z"))).toBe(false);
    expect(madeOn(schedule, post({ _tag: "Draft" }))).toBe(false);
  });

  it("taking the time back leaves a draft", () => {
    expect(madeOn({ _tag: "UnschedulePost", postId }, post({ _tag: "Draft" }))).toBe(true);
    expect(madeOn({ _tag: "UnschedulePost", postId }, scheduledAt("2030-01-15T09:00:00Z"))).toBe(
      false,
    );
  });
});
