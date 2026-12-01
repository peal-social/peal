import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import type { Verdict } from "peal-domain-publishing/Post/Verdict";
import { UnknownMedia } from "peal-domain-publishing/Rules/UnknownMedia.rejection";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import {
  checkedResult,
  checkResultOf,
  createdIn,
  importResultOf,
  unreadableResult,
} from "#posts/import-result.ts";

// A file's rows as the screen shows them, from what the publishing model
// reads of the file and what its check answers.

const verdict = (sendable: boolean): Verdict => ({
  awaitsApproval: false,
  duplicates: [],
  emptyParts: [],
  queue: null,
  repeats: false,
  sendable,
  status: null,
  time: null,
  unknownMedia: [],
  unknownSocialAccounts: [],
  violations: [],
});

describe(checkedResult, () => {
  it("passes a row the check would send and that repeats no earlier one", () => {
    expect(
      checkedResult({ repeats: null, row: 1, verdict: verdict(true) })
    ).toStrictEqual({ _tag: "valid", row: 1 });
  });

  it("refuses a row the check refused, before saying it repeats another", () => {
    expect(
      checkedResult({ repeats: 1, row: 2, verdict: verdict(false) })
    ).toStrictEqual({
      _tag: "refused",
      refusal: { _tag: "Checked", verdict: verdict(false) },
      row: 2,
    });
    expect(
      checkedResult({ repeats: 1, row: 2, verdict: verdict(true) })
    ).toStrictEqual({
      _tag: "refused",
      refusal: { _tag: "RepeatsRow", earlier: 1 },
      row: 2,
    });
  });
});

describe(unreadableResult, () => {
  it("keeps the cells at fault, or how many cells the row has", () => {
    expect(
      unreadableResult({
        cellCount: null,
        problems: [{ column: "at", problem: "invalid" }],
        row: 3,
      })
    ).toStrictEqual({
      _tag: "unreadable",
      problems: [{ column: "at", problem: "invalid" }],
      row: 3,
    });
    expect(
      unreadableResult({
        cellCount: { expected: 3, found: 4 },
        problems: [],
        row: 4,
      })
    ).toStrictEqual({
      _tag: "unreadable",
      cells: { expected: 3, found: 4 },
      problems: [],
      row: 4,
    });
  });
});

describe(createdIn, () => {
  it("counts the posts made", () => {
    expect(
      createdIn([
        { _tag: "created", postId: "p1", row: 1 },
        { _tag: "valid", row: 2 },
      ])
    ).toBe(1);
  });
});

describe(checkResultOf, () => {
  it("shows the model's dry run row by row, in the file's order", () => {
    expect(
      checkResultOf([
        {
          _tag: "Read",
          postId: PostId.make("post-1"),
          repeats: null,
          row: 1,
          verdict: verdict(true),
        },
        {
          _tag: "Unreadable",
          cellCount: { expected: 3, found: 2 },
          problems: [],
          row: 2,
        },
        {
          _tag: "Read",
          postId: PostId.make("post-3"),
          repeats: { earlier: 1, socialAccountIds: [] },
          row: 3,
          verdict: verdict(true),
        },
      ])
    ).toStrictEqual({
      created: 0,
      rows: [
        { _tag: "valid", row: 1 },
        {
          _tag: "unreadable",
          cells: { expected: 3, found: 2 },
          problems: [],
          row: 2,
        },
        {
          _tag: "refused",
          refusal: { _tag: "RepeatsRow", earlier: 1 },
          row: 3,
        },
      ],
    });
  });
});

describe(importResultOf, () => {
  const accepted = {
    _tag: "Accepted" as const,
    acceptedAt: DateTime.makeUnsafe("2026-12-01T09:00:00Z"),
    done: true,
    importKey: "key-1",
    importedBy: UserId.make("user-1"),
    rows: 2,
    workspaceId: WorkspaceId.make("ws-1"),
  };

  it("shows each row's post made, or what the model refused it for", () => {
    const refused = new UnknownMedia({ assetIds: [] });

    expect(
      importResultOf({
        ...accepted,
        outcomes: [
          { _tag: "Sent", postId: PostId.make("post-1"), row: 1 },
          {
            _tag: "Refused",
            postId: PostId.make("post-2"),
            rejection: refused,
            row: 2,
          },
        ],
      })
    ).toStrictEqual({
      created: 1,
      rows: [
        { _tag: "created", postId: "post-1", row: 1 },
        {
          _tag: "refused",
          refusal: { _tag: "Rejected", rejection: refused },
          row: 2,
        },
      ],
    });
  });

  it("fails the import whole when the importer's role or membership refused a row", () => {
    expect(
      importResultOf({
        ...accepted,
        outcomes: [
          {
            _tag: "Refused",
            postId: PostId.make("post-1"),
            rejection: new MissingPermission({ permission: "post:schedule" }),
            row: 1,
          },
        ],
      })
    ).toBe("forbidden");
    expect(
      importResultOf({
        ...accepted,
        outcomes: [
          {
            _tag: "Refused",
            postId: PostId.make("post-1"),
            rejection: { _tag: "StarterGone" },
            row: 1,
          },
        ],
      })
    ).toBe("forbidden");
  });
});
