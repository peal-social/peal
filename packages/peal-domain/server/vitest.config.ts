import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    // One Postgres for the store suites, started and removed around the run.
    globalSetup: ["test/postgres.setup.ts"],
  },
});
