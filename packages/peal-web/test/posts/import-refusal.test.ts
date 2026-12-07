import { describe, expect, it } from "@effect/vitest";
import type { Verdict } from "peal-domain-publishing/Post/Verdict";
import { importRefusalWords } from "#posts/import-refusal.ts";

const verdict = (more: Partial<Verdict> = {}): Verdict => ({
  awaitsApproval: false,
  duplicates: [],
  emptyParts: [],
  queue: null,
  repeats: false,
  sendable: false,
  status: null,
  time: null,
  unknownMedia: [],
  unknownSocialAccounts: [],
  violations: [],
  ...more,
});

describe(importRefusalWords, () => {
  it("never says nothing of a row it refused", () => {
    expect(importRefusalWords({ _tag: "Checked", verdict: verdict() })).toStrictEqual([
      { key: "Posts.Composer.errors.generic" },
    ]);
  });
});
