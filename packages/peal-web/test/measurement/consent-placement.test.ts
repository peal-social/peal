// The person answers the measurement's question on a workspace's home
// (`ConsentCard`) and changes their mind on the Preferences page
// (`ConsentSetting`): without either, nobody is ever asked, and the app
// measures everyone anonymously for good. The port of the pages left both
// out; the end-to-end run found it (usage-measurement.e2e.ts). peal-web
// has no DOM test environment, so this reads the pages' sources.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "@effect/vitest";

const page = (path: string): string =>
  readFileSync(
    fileURLToPath(
      new URL(
        `../../src/app/[locale]/(app)/[workspaceId]/${path}`,
        import.meta.url
      )
    ),
    "utf-8"
  );

describe("the measurement's question", () => {
  it("is asked on a workspace's home", () => {
    expect(page("page.tsx")).toMatch(/<ConsentCard\b/u);
  });

  it("is answered again on the Preferences page", () => {
    expect(page("settings/account/preferences/page.tsx")).toMatch(
      /<ConsentSetting\b/u
    );
  });
});
