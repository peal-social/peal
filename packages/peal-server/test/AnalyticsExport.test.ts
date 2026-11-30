import { describe, expect, it } from "@effect/vitest";
import { csvLine, ndjsonLine } from "../src/Analytics/Export.ts";

// The export's lines, as a spreadsheet opens them: nothing in a cell runs.

describe("an export's CSV", () => {
  it("quotes every text, doubles its quotes, writes numbers as they are and nothing for null", () => {
    expect(csvLine(["a,b", 'say "hi"', 7, null])).toBe('"a,b","say ""hi""",7,\r\n');
  });

  it("puts an apostrophe before what a spreadsheet would take for a formula, at the start or after a semicolon", () => {
    expect(csvLine(["=SUM(A1)", "+1", "-2", "@x", "\tx", "ok; =cmd", "＝full", "plain"])).toBe(
      `"'=SUM(A1)","'+1","'-2","'@x","'\tx","'ok; =cmd","'＝full","plain"\r\n`,
    );
  });
});

describe("an export's JSON lines", () => {
  it("are one object a line, keyed by the columns, null where a cell is missing", () => {
    expect(ndjsonLine(["a", "b", "c"], ["x", 1])).toBe('{"a":"x","b":1,"c":null}\n');
  });
});
