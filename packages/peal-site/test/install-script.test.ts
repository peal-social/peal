// The command line's install script, public/install.sh, served at
// peal.social/install.sh: scripts/install-test.sh runs it against a fixture
// release on disk, and CI's `installers` job runs the same on macOS and the
// PowerShell one (scripts/install-test.ps1) on Windows.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const site = fileURLToPath(new URL("..", import.meta.url));

describe("install.sh", () => {
  it("installs a fixture release and refuses a bad one", () => {
    const run = spawnSync("sh", ["scripts/install-test.sh"], {
      cwd: site,
      encoding: "utf-8",
      env: { ...process.env, PEAL_INSTALL_TEST_RELEASE: "" },
    });

    expect(run.stdout).toContain("every case passed");
    expect(run.status).toBe(0);
  });

  it("names the install page and the scripts' own address", () => {
    const sh = readFileSync(`${site}/public/install.sh`, "utf-8");
    const ps1 = readFileSync(`${site}/public/install.ps1`, "utf-8");

    for (const script of [sh, ps1]) {
      expect(script).toContain("https://docs.peal.social/developers/cli");
      expect(script).toContain("peal-social/peal");
    }

    expect(sh.startsWith("#!/bin/sh\n")).toBe(true);
  });
});
