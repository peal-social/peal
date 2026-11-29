// The built changelog page links an entry to its release from the release
// file in the folder `astro build` runs in, packages/peal-site, as the
// images' build has it (no Git there): Astro runs the page's modules from
// its build folders, so a file looked up from a module's own address would
// never be found. The test writes a synthetic file there, only when there
// is none (a checkout release.yml wrote one keeps it, and the test skips),
// removes it after, and builds into the site's node_modules/.cache, where
// the built chunks find their packages. Do not run it beside a build of
// the site in the same checkout, which would read the synthetic file.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { releaseFileName } from "../src/changelog/load.ts";

const site = fileURLToPath(new URL("..", import.meta.url));

const releaseFile = path.join(site, releaseFileName);

const ownFile = !existsSync(releaseFile);

const cache = path.join(site, "node_modules", ".cache");

mkdirSync(cache, { recursive: true });

const out = mkdtempSync(path.join(cache, "peal-changelog-build-"));

afterAll(() => {
  if (ownFile) {
    rmSync(releaseFile, { force: true });
  }

  rmSync(out, { force: true, recursive: true });
});

describe("the built changelog", () => {
  it.runIf(ownFile)(
    "names the release that shipped an entry, from the release file",
    () => {
      writeFileSync(
        releaseFile,
        JSON.stringify({
          releases: [
            {
              commit: "0".repeat(40),
              date: "2026-11-29",
              highlights: ["public-feedback-roadmap-changelog"],
              tag: "v2026.11.29",
            },
          ],
          repository: "peal-social/peal",
          version: 1,
        })
      );

      execFileSync(
        path.join(site, "node_modules", ".bin", "astro"),
        ["build", "--outDir", out, "--silent"],
        {
          cwd: site,
          env: { ...process.env, ASTRO_TELEMETRY_DISABLED: "1" },
          stdio: ["ignore", "pipe", "pipe"],
        }
      );

      const english = readFileSync(
        path.join(out, "changelog", "index.html"),
        "utf-8"
      );

      const french = readFileSync(
        path.join(out, "fr", "changelog", "index.html"),
        "utf-8"
      );

      expect(english).toContain("Shipped in v2026.11.29");
      expect(english).toContain(
        "https://github.com/peal-social/peal/releases/tag/v2026.11.29"
      );
      expect(french).toContain("Livrée dans v2026.11.29");
    },
    180_000
  );
});
