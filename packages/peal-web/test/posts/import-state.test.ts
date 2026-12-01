import { describe, expect, it } from "@effect/vitest";
import { DateTime, Exit } from "effect";
import { ScheduleInPast } from "peal-domain-publishing/Post/SchedulePost.command";
import { UnknownSocialAccounts } from "peal-domain-publishing/Rules/UnknownSocialAccounts.rejection";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import type { ImportResult, ImportRowResult } from "#posts/import-result.ts";
import {
  answerOf,
  canImport,
  idleImport,
  nextImport,
  refusedMeanwhile,
  settle,
} from "#posts/import-state.ts";
import type { ImportEvent, ImportState } from "#posts/import-state.ts";

const csv = "text,social_accounts,at\nHello,c1,2027-01-05 09:00\n";

const valid = (row: number): ImportRowResult => ({ _tag: "valid", row });

const refused = (row: number): ImportRowResult => ({
  _tag: "refused",
  refusal: {
    _tag: "Rejected",
    rejection: new UnknownSocialAccounts({
      socialAccountIds: [SocialAccountId.make("c9")],
    }),
  },
  row,
});

const answer = (
  rows: readonly ImportRowResult[],
  created = 0
): ImportResult => ({ created, rows });

// The events, one after the other, from the screen's first state.
const after = (...events: readonly ImportEvent[]): ImportState => {
  let state = idleImport;

  for (const event of events) {
    state = nextImport(state, event);
  }

  return state;
};

const chosen: ImportEvent = { _tag: "chosen", file: { _tag: "read", csv } };

const checkedValid: ImportEvent = {
  _tag: "checked",
  key: "key-1",
  result: answer([valid(1), valid(2)]),
};

describe(nextImport, () => {
  it("checks a file the browser read", () => {
    expect(after(chosen)).toStrictEqual({ _tag: "checking", csv });
  });

  it("refuses a file before any request", () => {
    expect(
      after({ _tag: "chosen", file: { _tag: "refused", reason: "tooLong" } })
    ).toStrictEqual({ _tag: "fileRefused", reason: "tooLong" });
  });

  it("keeps the key made when every row passed the check", () => {
    expect(after(chosen, checkedValid)).toStrictEqual({
      _tag: "checked",
      csv,
      key: "key-1",
      rows: [valid(1), valid(2)],
    });
  });

  it("keeps no key for a file that cannot be imported", () => {
    expect(
      after(chosen, {
        _tag: "checked",
        key: "key-1",
        result: answer([valid(1), refused(2)]),
      })
    ).toStrictEqual({
      _tag: "checked",
      csv,
      key: null,
      rows: [valid(1), refused(2)],
    });
  });

  it("says when the model cannot read the file at all", () => {
    expect(
      after(chosen, {
        _tag: "unreadable",
        column: "title",
        problem: "unknownColumn",
      })
    ).toStrictEqual({
      _tag: "unreadable",
      column: "title",
      problem: "unknownColumn",
    });
  });

  it("imports a checked file under its key", () => {
    expect(after(chosen, checkedValid, { _tag: "confirmed" })).toStrictEqual({
      _tag: "importing",
      csv,
      key: "key-1",
      retried: false,
      rows: [valid(1), valid(2)],
    });
  });

  it("refuses to import while a row is refused", () => {
    const state = after(chosen, {
      _tag: "checked",
      key: "key-1",
      result: answer([valid(1), refused(2)]),
    });

    expect(nextImport(state, { _tag: "confirmed" })).toBe(state);
  });

  it("refuses a second confirm while importing", () => {
    const importing = after(chosen, checkedValid, { _tag: "confirmed" });

    expect(nextImport(importing, { _tag: "confirmed" })).toBe(importing);
  });

  it("keeps the file while it is imported: another one waits", () => {
    const importing = after(chosen, checkedValid, { _tag: "confirmed" });

    expect(nextImport(importing, chosen)).toBe(importing);
  });

  it("shows what became of each row", () => {
    const rows = [refused(1)];

    expect(
      after(
        chosen,
        checkedValid,
        { _tag: "confirmed" },
        {
          _tag: "imported",
          result: answer(rows, 0),
        }
      )
    ).toStrictEqual({ _tag: "imported", created: 0, retried: false, rows });
  });

  it("retries a failed import with the same key", () => {
    const importing = after(chosen, checkedValid, { _tag: "confirmed" });
    const failed = nextImport(importing, { _tag: "failed", reason: "unknown" });

    expect(failed).toStrictEqual({
      _tag: "failed",
      reason: "unknown",
      step: importing,
    });
    expect(nextImport(failed, { _tag: "retried" })).toStrictEqual({
      ...importing,
      retried: true,
    });
  });

  it("retries a failed check with the same file", () => {
    const failed = after(chosen, { _tag: "failed", reason: "forbidden" });

    expect(nextImport(failed, { _tag: "retried" })).toStrictEqual({
      _tag: "checking",
      csv,
    });
  });

  it("makes a new key for a new check of the same file", () => {
    const again = after(chosen, checkedValid, chosen, {
      ...checkedValid,
      key: "key-2",
    });

    expect(again).toMatchObject({ _tag: "checked", key: "key-2" });
  });

  it("starts again from the file when another is chosen", () => {
    expect(
      after(chosen, checkedValid, {
        _tag: "chosen",
        file: { _tag: "refused", reason: "empty" },
      })
    ).toStrictEqual({ _tag: "fileRefused", reason: "empty" });
  });

  it("takes no answer it did not wait for", () => {
    const checked = after(chosen, checkedValid);

    expect(nextImport(checked, { _tag: "imported", result: answer([]) })).toBe(
      checked
    );
    expect(nextImport(idleImport, checkedValid)).toBe(idleImport);
  });
});

describe("a retried import", () => {
  it("remembers it was retried, as the lost attempt may have made posts", () => {
    const retried = after(
      chosen,
      checkedValid,
      { _tag: "confirmed" },
      { _tag: "failed", reason: "unknown" },
      { _tag: "retried" },
      { _tag: "imported", result: answer([refused(1)], 0) }
    );

    expect(retried).toMatchObject({ _tag: "imported", retried: true });
  });
});

describe(canImport, () => {
  it("offers Import once every row is valid", () => {
    expect(canImport(after(chosen, checkedValid))).toBeTruthy();
  });

  it("does not offer Import while a row is refused", () => {
    expect(
      canImport(
        after(chosen, {
          _tag: "checked",
          key: "key-1",
          result: answer([valid(1), refused(2)]),
        })
      )
    ).toBeFalsy();
  });

  it("does not offer Import for a file without rows", () => {
    expect(
      canImport(
        after(chosen, { _tag: "checked", key: "k", result: answer([]) })
      )
    ).toBeFalsy();
  });

  it("does not offer it again while importing", () => {
    expect(
      canImport(after(chosen, checkedValid, { _tag: "confirmed" }))
    ).toBeFalsy();
  });
});

describe(refusedMeanwhile, () => {
  it("lists the rows refused after others were made", () => {
    const at = DateTime.makeUnsafe("2026-11-09T11:00:00Z");

    const late: ImportRowResult = {
      _tag: "refused",
      refusal: {
        _tag: "Rejected",
        rejection: new ScheduleInPast({ at, now: at }),
      },
      row: 2,
    };

    expect(refusedMeanwhile([{ _tag: "valid", row: 1 }, late])).toStrictEqual([
      late,
    ]);
  });
});

describe(answerOf, () => {
  const result = answer([valid(1)]);

  it("hands a check's answer over with a new key", () => {
    expect(
      answerOf(Exit.succeed(result), "check", () => "key-9")
    ).toStrictEqual({ _tag: "checked", key: "key-9", result });
  });

  it("hands an import's answer over as it came", () => {
    expect(
      answerOf(Exit.succeed(result), "import", () => "unused")
    ).toStrictEqual({ _tag: "imported", result });
  });

  it("reads a file the model cannot read", () => {
    expect(
      answerOf(
        Exit.fail({
          _tag: "ImportUnreadable",
          column: null,
          problem: "strayQuote",
        }),
        "check",
        () => "unused"
      )
    ).toStrictEqual({
      _tag: "unreadable",
      column: null,
      problem: "strayQuote",
    });
  });

  it("tells a role that changed from any other failure", () => {
    expect(
      answerOf(
        Exit.fail(new MissingPermission({ permission: "post:schedule" })),
        "import",
        () => "unused"
      )
    ).toStrictEqual({ _tag: "failed", reason: "forbidden" });

    expect(
      answerOf(Exit.die("offline"), "import", () => "unused")
    ).toStrictEqual({ _tag: "failed", reason: "unknown" });
  });
});

describe(settle, () => {
  const result = answer([valid(1)]);

  it("hands the answer over with the key made before the request", async () => {
    const keys: string[] = [];

    await expect(
      settle(
        "check",
        () => "key-7",
        async (key) => {
          await Promise.resolve();
          keys.push(key);

          return Exit.succeed(result);
        }
      )
    ).resolves.toStrictEqual({ _tag: "checked", key: "key-7", result });
    expect(keys).toStrictEqual(["key-7"]);
  });

  it("fails, never stays busy, when no key can be made", async () => {
    await expect(
      settle(
        "check",
        () => {
          throw new Error("no randomUUID outside a secure context");
        },
        async () => {
          await Promise.resolve();

          return Exit.succeed(result);
        }
      )
    ).resolves.toStrictEqual({ _tag: "failed", reason: "unknown" });
  });

  it("fails when the request throws", async () => {
    await expect(
      settle(
        "import",
        () => "key-1",
        async () => {
          await Promise.resolve();

          throw new Error("synthetic");
        }
      )
    ).resolves.toStrictEqual({ _tag: "failed", reason: "unknown" });
  });
});
