import { describe, expect, it } from "@effect/vitest";
import { smokeSettings } from "../scripts/smoke-settings.ts";

const at = 1_796_000_000_000;

describe("the smoke test's settings", () => {
  it("looks for an unknown short link under the Api's /l/ when no base is given", () => {
    const settings = smokeSettings(["http://127.0.0.1:13000/"], {}, at);
    expect(settings.url).toBe("http://127.0.0.1:13000");
    expect(settings.unknownShortLink).toBe("http://127.0.0.1:13000/l/0000000");
  });

  it("keeps a base that ends with a slash as it is", () => {
    const settings = smokeSettings(
      ["http://127.0.0.1:13000"],
      { SHORT_LINK_BASE: "http://127.0.0.1:13000/l/" },
      at,
    );
    expect(settings.unknownShortLink).toBe("http://127.0.0.1:13000/l/0000000");
  });

  it("signs up at Resend's address that reaches no one without a mail catcher, and a made-up one with it", () => {
    expect(smokeSettings(["https://app.peal.social"], {}, at).email).toBe(
      `delivered+smoke-${at}@resend.dev`,
    );
    expect(smokeSettings(["http://127.0.0.1:13000", "http://127.0.0.1:13002"], {}, at).email).toBe(
      `owner-smoke-${at}@example.test`,
    );
    expect(
      smokeSettings(
        ["https://app.peal.social"],
        { PEAL_SMOKE_EMAIL: "delivered+again@resend.dev" },
        at,
      ).email,
    ).toBe("delivered+again@resend.dev");
  });
});
