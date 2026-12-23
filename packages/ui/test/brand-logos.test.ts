import { assert, describe, it } from "@effect/vitest";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { PealBrandLogo } from "../src/app/index.ts";
import { brandLogos } from "../src/icons/index.ts";

describe("@peal/ui brand logos", () => {
  it("has a logo for every network Peal publishes to", () => {
    const missing = allSocialPlatforms.filter((platform) => !(platform in brandLogos));

    assert.deepStrictEqual(missing, []);
  });

  it.effect("names a standalone logo and hides one that sits next to its name", () =>
    Effect.gen(function* () {
      const LogoHarness = Html.component({
        message: UiSchema.TaggedEnum({ Noop: {} }),
        model: Schema.Null,
        name: "LogoHarness",
      }).make({
        init: () => null,
        update: { Noop: () => null },
        view: (h) =>
          h.div.children(
            PealBrandLogo(h, { label: true, logo: "linkedin" }),
            PealBrandLogo(h, { logo: "bluesky" }),
          ),
      });

      const { html } = yield* HtmlServer.renderToHtml(LogoHarness, {});

      assert.include(html, 'aria-label="LinkedIn"');
      assert.include(html, brandLogos.linkedin.path);
      assert.include(html, 'aria-hidden="true"');
      assert.notInclude(html, "Bluesky");
    }),
  );
});
