import { describe, expect, it } from "bun:test";

import { workerDatabaseUrl } from "../src/lib/postgres-workers.ts";
import {
  selectPostgresTests,
  skippedByFile,
} from "../src/run-postgres-tests.ts";

const urlOf = (workerId: string): string =>
  workerDatabaseUrl({
    databases: "t_one,t_two",
    postgresUrl: "postgres://peal:peal@127.0.0.1:5432/peal",
    workerId,
  });

describe("the tests that need PostgreSQL", () => {
  it("are found when they read the address themselves or through helpers", () => {
    const sources = new Map([
      [
        "packages/server/test/direct.test.ts",
        'process.env["PEAL_TEST_POSTGRES_URL"]',
      ],
      ["packages/server/test/through-rows.test.ts", 'from "./support/rows.ts"'],
      ["packages/server/test/support/rows.ts", 'from "./database.ts"'],
      [
        "packages/server/test/support/database.ts",
        'process.env["PEAL_TEST_POSTGRES_URL"]',
      ],
      ["packages/server/test/memory.test.ts", 'from "./support/clock.ts"'],
      ["packages/server/test/support/clock.ts", "export const now = 0;"],
    ]);

    expect(selectPostgresTests(sources)).toEqual([
      "packages/server/test/direct.test.ts",
      "packages/server/test/through-rows.test.ts",
    ]);
  });

  it("are reported when skipped, and not when they ran", () => {
    const junit = `<testsuites>
      <testcase name="ran" file="packages/server/test/a.test.ts" line="1" />
      <testcase name="skipped &gt; one" file="packages/server/test/b.test.ts" line="2">
        <skipped />
      </testcase>
      <testcase name="skipped two" file="packages/server/test/b.test.ts" line="3">
        <skipped />
      </testcase>
    </testsuites>`;

    expect([...skippedByFile(junit)]).toEqual([
      ["packages/server/test/b.test.ts", 2],
    ]);
  });

  it("never share a database between processes", () => {
    expect(urlOf("1")).toBe("postgres://peal:peal@127.0.0.1:5432/t_one");
    expect(urlOf("2")).toBe("postgres://peal:peal@127.0.0.1:5432/t_two");
    // Falling back to the shared database would bring the collisions back.
    expect(() => urlOf("3")).toThrow("no PostgreSQL database of its own");
    expect(() => urlOf("")).toThrow("no PostgreSQL database of its own");
  });
});
