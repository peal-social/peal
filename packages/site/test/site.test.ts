import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  marketingAdNetworks,
  marketingPlatformSpecs,
  marketingPricingCards,
} from "@peal/ui/marketing";

const siteRoot = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(siteRoot, "../..");

describe("@peal/site documentation and marketing invariants", () => {
  it("documents every environment variable declared in ServerConfig.ts", () => {
    const serverConfigSource = readFileSync(
      path.join(repoRoot, "packages/server/src/config/ServerConfig.ts"),
      "utf-8"
    );

    const envDocsSource = readFileSync(
      path.join(siteRoot, "src/pages/docs/environment-variables.mdx"),
      "utf-8"
    );

    const declaredVars = [
      ...serverConfigSource.matchAll(
        /Config\.(?:String|Redacted|Boolean|Int)\("(?<name>[A-Z0-9_]+)"\)/gu
      ),
    ].map((match) => match.groups?.["name"] ?? "");

    expect(declaredVars.length).toBeGreaterThanOrEqual(24);

    const undocumented = declaredVars.filter(
      (varName) => !envDocsSource.includes(`\`${varName}\``)
    );

    expect(undocumented).toStrictEqual([]);
  });

  it("exposes all 8 social platforms, 2 paid ads networks, and 5 flat USD tiers from @peal/ui/marketing", () => {
    expect(marketingPlatformSpecs.map((spec) => spec.id)).toStrictEqual([
      "linkedin",
      "x",
      "instagram",
      "facebook",
      "tiktok",
      "youtube",
      "threads",
      "bluesky",
    ]);
    expect(marketingAdNetworks.map((net) => net.id)).toStrictEqual([
      "meta",
      "google",
    ]);
    expect(marketingPricingCards.map((plan) => plan.priceLabel)).toStrictEqual([
      "$0/mo",
      "$29/mo",
      "$49/mo",
      "$99/mo",
      "$0 forever",
    ]);
  });
});
