import { defineConfig } from "vite-plus";

export default defineConfig({
  run: {
    cache: {
      scripts: true,
      tasks: true,
    },
    tasks: {
      // `vp run prove` runs every formal proof, and `vp run prove Queue` those of one file.
      prove: {
        cache: {
          // The proofs run again when a file they read changes, and that includes the installed
          // files of the prover, the solver and Effect. Vitest also looks at bun.lock and the root
          // package.json, which change with every dependency or script, whether the proofs use it
          // or not. What a dependency, override or patch there changes for the proofs is in the
          // installed files.
          input: [{ auto: true }, "!bun.lock", "!package.json"],
        },
        command: "./node_modules/.bin/vitest run --dir prove",
        cwd: "packages/domain",
      },
    },
  },
});
