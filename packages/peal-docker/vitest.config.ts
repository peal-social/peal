import { defineConfig } from "vitest/config";

// Tests parked during the migration to Alchemy (AGENTS.md): they check how
// server.Dockerfile builds the former server, which Alchemy's deployment
// will replace. Each is named as vitest reports it, and is skipped.
const parked = [
  "server.Dockerfile > ships every workspace package the server depends on",
];

const escaped = (name: string): string =>
  name.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testNamePattern: new RegExp(
      `^(?!.*(?:${parked.map(escaped).join("|")})$)`,
      "u"
    ),
  },
});
