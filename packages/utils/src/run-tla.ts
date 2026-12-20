import { readdirSync } from "node:fs";
import path from "node:path";

const tlaDir = path.join(process.cwd(), "packages/server/tla");

const files = readdirSync(tlaDir)
  .filter((name) => name.endsWith(".tla.ts"))
  .toSorted();

if (files.length === 0) {
  console.error("No .tla.ts specifications found in packages/server/tla");
  process.exit(1);
}

let failed = 0;

for (const file of files) {
  const fullPath = path.join(tlaDir, file);

  const proc = Bun.spawnSync(
    ["npx", "-y", "tla", fullPath, "-noGenerateSpecTE", "-deadlock"],
    {
      stderr: "pipe",
      stdout: "pipe",
    }
  );

  const stdout = proc.stdout.toString();
  const stderr = proc.stderr.toString();

  if (proc.exitCode !== 0 || stdout.includes("Error: Invariant")) {
    failed += 1;
    console.error(`FAIL ${file}`);
    console.error(stdout);

    if (stderr.length > 0) {
      console.error(stderr);
    }
  } else {
    const summary =
      stdout
        .split("\n")
        .find(
          (line) =>
            line.includes("Model checking completed") ||
            line.includes("states generated")
        ) ?? "OK";

    console.log(`PASS ${file} — ${summary.trim()}`);
  }
}

if (failed > 0) {
  console.error(
    `\n${String(failed)}/${String(files.length)} TLA-ts models failed.`
  );
  process.exit(1);
}

console.log(
  `\nAll ${String(files.length)}/${String(files.length)} TLA-ts formal verification models passed with 0 violations.`
);
