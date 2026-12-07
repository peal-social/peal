import { describe, expect, it } from "vitest";

import { welcomeSample } from "../previews/_support/samples.ts";
import { emailAssets, renderWelcomeEmail } from "../src/index.ts";
import { letterhead } from "./support.ts";

describe("the welcome", () => {
  it.each(["en", "fr"] as const)(
    "names its signer alone, and shows no picture of anyone, in %s",
    async (locale) => {
      const { html, text } = await renderWelcomeEmail(
        { ...welcomeSample(locale), signer: "Ada <b>{url}</b> & Co" },
        letterhead
      );

      expect(text.split("Ada <b>{url}</b> & Co")).toHaveLength(3);
      expect(html).toContain("Ada &lt;b&gt;{url}&lt;/b&gt; &amp; Co");
      expect(html).not.toContain("<b>");
      // The layout's own sign-off is the team's.
      expect(`${html}${text}`).not.toMatch(/The Peal team|L’équipe Peal/u);

      const pictures = [
        ...html.matchAll(/<img [^>]*src="(?<source>[^"]*)"/gu),
      ].map(({ groups }) =>
        (groups?.["source"] ?? "").replace(`${letterhead.assetsUrl}/`, "")
      );

      expect(pictures.filter((name) => !emailAssets.has(name))).toStrictEqual(
        []
      );
    }
  );
});
