// The command line's install scripts, which each release carries and
// cli.peal.social redirects to: install/install-test.sh runs install.sh
// against a fixture release on disk, and CI's `installers` job runs the
// same on macOS and the PowerShell one (install/install-test.ps1) on
// Windows.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";

const cli = fileURLToPath(new URL("..", import.meta.url));

describe("install.sh", () => {
  it("installs a fixture release and refuses a bad one", () => {
    const run = spawnSync("sh", ["install/install-test.sh"], {
      cwd: cli,
      encoding: "utf-8",
      env: { ...process.env, PEAL_INSTALL_TEST_RELEASE: "" },
    });

    expect(run.stdout).toContain("every case passed");
    expect(run.status).toBe(0);
  });
});
