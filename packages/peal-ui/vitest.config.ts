import { defineConfig } from "vitest/config";

// Tests parked during the migration to Alchemy (AGENTS.md): they read the
// former server's sources, which `main` keeps. Each is named as vitest
// reports it, and is skipped.
const parked = ["the properties the site sends > "];

const escaped = (name: string): string =>
  name.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testNamePattern: new RegExp(
      `^(?!.*(?:${parked.map(escaped).join("|")}))`,
      "u"
    ),
  },
});
