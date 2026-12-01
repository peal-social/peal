import { describe, expect, it } from "@effect/vitest";

import {
  filtersOf,
  isFiltering,
  noFilters,
  postViewPath,
  queryOf,
  listInputOf,
  withFilter,
} from "#posts/post-list-filter.ts";

const channelId = "00000000-0000-7000-8000-00000000c001";
const tagId = "00000000-0000-7000-8000-00000000d001";

describe(filtersOf, () => {
  it("reads every filter the query string holds", () => {
    expect(
      filtersOf(
        new URLSearchParams(
          `status=finished&outcome=failed&channel=${channelId}&tag=${tagId}`
        )
      )
    ).toStrictEqual({
      channelId,
      outcome: "failed",
      status: "finished",
      tagId,
    });
  });

  it("lists every post, newest first, from an empty query string", () => {
    expect(filtersOf(new URLSearchParams())).toStrictEqual(noFilters);
  });

  it("ignores a value it does not know, as a link written by hand may hold", () => {
    expect(
      filtersOf(new URLSearchParams("status=lost&sort=random&outcome=won"))
    ).toStrictEqual(noFilters);
  });

  it("keeps an outcome only with the finished posts", () => {
    expect(
      filtersOf(new URLSearchParams("status=scheduled&outcome=failed"))
    ).toStrictEqual({ ...noFilters, status: "scheduled" });
    expect(filtersOf(new URLSearchParams("outcome=failed"))).toStrictEqual(
      noFilters
    );
  });
});

describe(queryOf, () => {
  it("writes back what it reads, leaving defaults out", () => {
    const query = `status=finished&outcome=partiallyPublished&channel=${channelId}&tag=${tagId}`;

    expect(queryOf(filtersOf(new URLSearchParams(query)))).toBe(query);
    expect(queryOf(noFilters)).toBe("");
  });
});

describe(listInputOf, () => {
  it("asks the model for every filter, in its own names", () => {
    expect(listInputOf(noFilters)).toStrictEqual({});
    expect(
      listInputOf({
        channelId,
        outcome: "failed",
        queueId: "queue-1",
        status: "awaitingApproval",
        tagId,
      })
    ).toStrictEqual({
      queueIds: ["queue-1"],
      result: "failed",
      socialAccountIds: [channelId],
      status: "pendingApproval",
      tagIds: [tagId],
    });
  });
});

describe(isFiltering, () => {
  it("says whether a filter narrows the list", () => {
    expect(isFiltering(noFilters)).toBeFalsy();
    expect(isFiltering({ ...noFilters, tagId })).toBeTruthy();
  });
});

describe(withFilter, () => {
  it("sets one filter and keeps the others", () => {
    expect(
      withFilter({ ...noFilters, tagId }, "channel", channelId)
    ).toStrictEqual({ ...noFilters, channelId, tagId });
  });

  it("takes a filter off, and the outcome with the finished status", () => {
    expect(
      withFilter(
        { ...noFilters, outcome: "failed", status: "finished" },
        "status",
        undefined
      )
    ).toStrictEqual(noFilters);
  });

  it("refuses a value the list does not know", () => {
    expect(withFilter(noFilters, "status", "lost")).toStrictEqual(noFilters);
  });
});

describe(postViewPath, () => {
  it("writes each tab's address as its link does", () => {
    expect(
      (["all", "drafts", "scheduled", "approval"] as const).map(postViewPath)
    ).toStrictEqual([
      "/posts",
      "/posts?status=draft",
      "/posts?status=scheduled",
      "/posts?status=awaitingApproval",
    ]);
  });
});
