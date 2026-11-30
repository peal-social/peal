import { configDefaults, defineConfig } from "vitest/config";

// Test files parked during the migration to Alchemy (AGENTS.md): they read
// the SDKs' folders, which `main` keeps until the SDKs are generated again.
const parked = ["test/snippets.test.ts"];

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, ...parked],
    include: ["test/**/*.test.ts"],
  },
});
