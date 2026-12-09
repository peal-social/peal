import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect } from "effect";
import { supportWebsiteIdFor, webSupportWebsiteIdConfig } from "#support/settings.ts";

const read = (env: Record<string, string>) =>
  webSupportWebsiteIdConfig.pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
  );

const websiteId = "4d7aa8f1-6f97-4c6a-bcd8-79850beab6dc";

describe("the web app's support settings", () => {
  it.effect("return null when PEAL_CRISP_WEBSITE_ID is unset or blank", () =>
    Effect.gen(function* off() {
      assert.isNull(yield* read({}));
      assert.isNull(yield* read({ PEAL_CRISP_WEBSITE_ID: "   " }));
    }),
  );

  it.effect("normalize a valid Crisp website id to lower-case", () =>
    Effect.gen(function* on() {
      assert.strictEqual(
        yield* read({ PEAL_CRISP_WEBSITE_ID: ` ${websiteId.toUpperCase()} ` }),
        websiteId,
      );
    }),
  );

  it.effect("die when PEAL_CRISP_WEBSITE_ID is malformed", () =>
    Effect.gen(function* malformed() {
      const exit = yield* Effect.exit(read({ PEAL_CRISP_WEBSITE_ID: "not-a-uuid" }));

      assert.isTrue(exit._tag === "Failure");
    }),
  );
});

describe(supportWebsiteIdFor, () => {
  it("offers the chat to a regular signed-in person", () => {
    assert.strictEqual(supportWebsiteIdFor(websiteId, { impersonatedBy: null }), websiteId);
  });

  it("hides the chat when unset or while staff act as someone", () => {
    assert.isNull(supportWebsiteIdFor(null, { impersonatedBy: null }));
    assert.isNull(supportWebsiteIdFor(websiteId, { impersonatedBy: "staff-1" }));
  });
});
