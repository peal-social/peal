// The command line's install scripts, which each release carries and
// cli.peal.social redirects to: install/install-test.sh runs install.sh
// against a fixture release on disk, and CI's `installers` job runs the
// same on macOS and the PowerShell one (install/install-test.ps1) on
// Windows.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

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

  it("names the install page and the scripts' own address", () => {
    const sh = readFileSync(`${cli}/install/install.sh`, "utf-8");
    const ps1 = readFileSync(`${cli}/install/install.ps1`, "utf-8");

    for (const script of [sh, ps1]) {
      expect(script).toContain("https://docs.peal.social/developers/cli");
      expect(script).toContain("https://cli.peal.social/install.");
      expect(script).toContain("peal-social/peal");
    }

    expect(sh.startsWith("#!/bin/sh\n")).toBe(true);
  });
});
