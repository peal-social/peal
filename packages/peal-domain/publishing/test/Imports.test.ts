import { describe, expect, it } from "@effect/vitest";
import * as Result from "effect/Result";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  commandIdOf,
  commandOf,
  itemOf,
  keyOf,
  postIdOf,
  targetIdOf,
} from "../src/Import/Batch.ts";
import { parseCsv } from "../src/Import/Csv.ts";
import { readImport } from "../src/Import/Rows.ts";

// Synthetic ids and text only.

const ws = WorkspaceId.make("ws-1");

describe("reading a CSV file", () => {
  it("cells between quotes hold commas, line breaks and doubled quotes", () => {
    expect(parseCsv('a,"b, ""c""\nd"\r\ne,f\n\n')).toEqual(
      Result.succeed([
        ["a", 'b, "c"\nd'],
        ["e", "f"],
      ]),
    );
  });

  it("a quote where the RFC has none, or one that never ends, is no CSV", () => {
    expect(parseCsv('a,b"c')).toEqual(Result.fail("strayQuote"));
    expect(parseCsv('a,"b')).toEqual(Result.fail("unterminatedQuote"));
  });
});

describe("an import's rows", () => {
  it("each row is a post of one part, its time read on its zone's wall clock", () => {
    const rows = readImport(
      "text,social_accounts,at,time_zone\nHello,social-account-1 social-account-2,2026-12-01 09:30,Europe/Paris\n",
    );
    expect(Result.isSuccess(rows)).toBe(true);
    const [row] = Result.isSuccess(rows) ? rows.success : [];
    expect(row?.post).toEqual(
      Result.succeed({
        text: "Hello",
        socialAccountIds: ["social-account-1", "social-account-2"],
        media: [],
        when: {
          _tag: "WallClock",
          date: { year: 2026, month: 12, day: 1 },
          time: { hour: 9, minute: 30 },
          timeZone: "Europe/Paris",
        },
        allowDuplicate: false,
        key: null,
      }),
    );
  });

  it("a row that cannot be read keeps no other from being read", () => {
    const rows = readImport(
      "text,social_accounts,at\nFirst,,now\nSecond,social-account-1,now\nThird,social-account-1\n",
    );
    const read = Result.isSuccess(rows) ? rows.success : [];
    expect(read[0]?.post).toEqual(Result.fail([{ column: "social_accounts", problem: "missing" }]));
    expect(Result.isSuccess(read[1]?.post ?? Result.fail([]))).toBe(true);
    expect(read[2]?.cellCount).toEqual({ expected: 3, found: 2 });
  });

  it("a file without a needed column, with an unknown one, or with too many rows is refused whole", () => {
    expect(readImport("text,at\nHello,now")).toEqual(
      Result.fail({ column: "social_accounts", problem: "missingColumn" }),
    );
    expect(readImport("text,social_accounts,at,colour\nHello,a,now,red")).toEqual(
      Result.fail({ column: "colour", problem: "unknownColumn" }),
    );
    const many = `text,social_accounts,at\n${"Hello,a,now\n".repeat(101)}`;
    expect(readImport(many)).toEqual(Result.fail({ column: null, problem: "tooManyRows" }));
  });
});

describe("a batch's ids", () => {
  it("an item's key derives its post, its targets and its command, the same every time", () => {
    const item = itemOf({
      text: "Hello",
      socialAccountIds: ["social-account-1"],
      media: [],
      when: { _tag: "Now", timeZone: "UTC" as never },
      allowDuplicate: false,
      key: null,
    });
    expect(keyOf("batch-1", 0, item)).toBe("batch-1#1");
    expect(keyOf("batch-1", 0, { ...item, key: "mine" })).toBe("mine");
    const command = commandOf(ws, "batch-1#1", item);
    expect(command.postId).toBe(postIdOf(ws, "batch-1#1"));
    expect(command.targets[0]?.targetId).toBe(
      targetIdOf(command.postId, command.targets[0]!.socialAccountId),
    );
    expect(commandIdOf(ws, "batch-1#1")).toBe("send:ws-1:batch-1#1");
    expect(postIdOf(WorkspaceId.make("ws-2"), "batch-1#1")).not.toBe(command.postId);
  });
});
