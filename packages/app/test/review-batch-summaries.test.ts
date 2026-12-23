import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { toReviewBatchSummaries } from "../src/api/DomainRpcClient.ts";

const batch = {
  answeredRevisions: { post_a: 0, post_b: 2 },
  decidedCount: 2,
  expiresAt: DateTime.makeUnsafe("2026-12-30T00:00:00Z"),
  postCount: 2,
  status: "completed" as const,
  title: "Week 50",
};

const summarize = (
  current: Partial<Omit<typeof batch, "status">> & {
    readonly status?: "completed" | "open" | "revoked";
  },
  posts: Readonly<Record<string, { readonly revision?: number }>>,
) => {
  const [summary] = toReviewBatchSummaries({ rvb_1: { ...batch, ...current } }, posts, "UTC");
  assert.isDefined(summary);

  return { decidedCount: summary.decidedCount, status: summary.status };
};

describe("review batches count only answers for the current version", () => {
  it("shows a completed batch as open again when an answered post changed", () => {
    assert.deepStrictEqual(summarize({}, { post_a: {}, post_b: { revision: 2 } }), {
      decidedCount: 2,
      status: "completed",
    });
    assert.deepStrictEqual(summarize({}, { post_a: { revision: 1 }, post_b: { revision: 2 } }), {
      decidedCount: 1,
      status: "open",
    });
    assert.deepStrictEqual(summarize({ status: "revoked" }, { post_a: { revision: 1 } }), {
      decidedCount: 1,
      status: "revoked",
    });
  });

  it("keeps the count of batches answered before revisions were recorded", () => {
    const { answeredRevisions: _, ...older } = batch;
    const [summary] = toReviewBatchSummaries({ rvb_1: older }, { post_a: { revision: 3 } }, "UTC");
    assert.strictEqual(summary?.decidedCount, 2);
    assert.strictEqual(summary?.status, "completed");
  });
});
