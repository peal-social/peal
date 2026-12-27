import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { parseLogTimestampMs } from "../src/app/AppHelpers.ts";
import { localDateKeyInZone, scheduledEpochMsOf } from "../src/app/ScheduleTime.ts";
import {
  makeDemoWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
} from "../src/state/WorkspaceData.ts";

const at = (iso: string): number => DateTime.toEpochMillis(DateTime.makeUnsafe(iso));

const demoOn = (nowMs: number) => {
  const workspace = makeDemoWorkspaceSnapshot(nowMs).workspaces[0];
  if (workspace === undefined) {
    throw new Error("Expected the demo workspace");
  }

  return workspace;
};

const DAYS = [
  // Late evening in New York, already the next day in UTC.
  "2026-12-28T04:59:00Z",
  "2027-01-01T15:00:00Z",
  "2027-01-31T05:01:00Z",
  // The day before New York changes its clocks.
  "2027-03-13T17:00:00Z",
  "2028-02-28T17:00:00Z",
];

describe("demo dates", () => {
  it("keeps upcoming posts ahead and everything that happened behind, on any day", () => {
    for (const iso of DAYS) {
      const nowMs = at(iso);
      const workspace = demoOn(nowMs);

      for (const post of workspace.posts) {
        const postMs = scheduledEpochMsOf(post.scheduledAt) ?? 0;
        const isUpcoming = post.status === "scheduled" || post.status === "inReview";
        assert.strictEqual(postMs > nowMs, isUpcoming, `${post.id} on ${iso}`);
        assert.strictEqual(post.sortOrder, postMs);
      }

      const logTimes = [...workspace.auditLogs, ...workspace.developerLogs].map((entry) =>
        parseLogTimestampMs(entry.timestamp),
      );
      for (const logMs of logTimes) {
        assert.isAbove(logMs, nowMs - 14 * 24 * 60 * 60 * 1000, iso);
        assert.isBelow(logMs, nowMs, iso);
      }
    }
  });

  it("dates a post and the webhook that reported it on the same day", () => {
    const workspace = demoOn(at("2027-01-01T15:00:00Z"));
    for (const [postId, logId] of [
      ["post_release_video", "log_02"],
      ["post_fb_retry", "log_04"],
    ]) {
      const post = workspace.posts.find((item) => item.id === postId);
      const log = workspace.developerLogs.find((item) => item.id === logId);
      const day = localDateKeyInZone(post?.scheduledAt, workspace.timezone);
      assert.isNotNull(day);
      assert.strictEqual(localDateKeyInZone(log?.timestamp, workspace.timezone), day);
    }
  });

  it("moves labels across the new year with their weekday and year", () => {
    const workspace = demoOn(at("2027-01-01T15:00:00Z"));
    const launch = workspace.posts.find((post) => post.id === "post_launch_carousel");

    assert.strictEqual(launch?.scheduledAtLabel, "Sat, Jan 2 · 09:30");
    assert.strictEqual(launch?.dayOfWeek, "Sat");
    assert.strictEqual(workspace.reviewBatches?.[0]?.expiresAtLabel, "Jan 9, 2027");
    assert.strictEqual(workspace.reviewBatches?.[0]?.title, "Northstar Robotics — Week of Dec 28");
    assert.strictEqual(workspace.invitations[0]?.validity, "Expires Thu, Jan 14 · 09:00");
    assert.strictEqual(workspace.apiKeys[0]?.createdAt, "Dec 17, 2026");
    assert.deepStrictEqual(
      workspace.invoices.map((invoice) => [invoice.date, invoice.period]),
      [
        ["Jan 1, 2027", "Jan 2027 · Agency"],
        ["Dec 1, 2026", "Dec 2026 · Agency"],
      ],
    );
  });

  it("changes only dates", () => {
    const [sample] = makeInitialWorkspaceSnapshot().workspaces;
    const demo = demoOn(at("2027-06-15T12:00:00Z"));

    assert.deepStrictEqual(
      demo.posts.map(({ id, status, text }) => ({ id, status, text })),
      sample?.posts.map(({ id, status, text }) => ({ id, status, text })),
    );
    assert.deepStrictEqual(demo.connections, sample?.connections);
    assert.deepStrictEqual(demo.changeProposals, sample?.changeProposals);
  });
});
