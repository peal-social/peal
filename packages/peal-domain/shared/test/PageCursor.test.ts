import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { pageCursor } from "../src/PageCursor.ts";

const Sort = Schema.Literals(["createdDesc", "scheduledAsc"]);
const PageEnd = Schema.Struct({ sort: Sort, at: Schema.Number, id: Schema.String });
const cursor = pageCursor(PageEnd);

const ends = [
  { sort: "createdDesc", at: 1_764_720_000_000, id: "post_01" },
  { sort: "scheduledAsc", at: 0, id: 'é ✓ 🎉 "quoted" / + =' },
] as const;

describe("a page cursor", () => {
  it("is written as its codec encodes it", () => {
    for (const end of ends) {
      expect(cursor.encode(end)).toBe(Schema.encodeSync(cursor.codec)(end));
    }
  });

  it("reads back the page end it was written from", () => {
    for (const end of ends) {
      expect(Schema.decodeOption(cursor.codec)(cursor.encode(end))).toStrictEqual(Option.some(end));
    }
  });

  it("reads nothing from a string that is no cursor of its order", () => {
    expect(Option.isNone(Schema.decodeOption(cursor.codec)("not-a-cursor"))).toBe(true);
    const other = pageCursor(Schema.Struct({ createdAt: Schema.Number }));
    expect(Option.isNone(Schema.decodeOption(cursor.codec)(other.encode({ createdAt: 1 })))).toBe(
      true,
    );
  });
});
