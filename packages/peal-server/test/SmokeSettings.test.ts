import { describe, expect, it } from "vitest";
import { smokeKeyPermissions, smokeSettings } from "../scripts/smoke-settings.ts";

const at = 1_796_000_000_000;

describe("the smoke test's settings", () => {
  it("looks for an unknown short link under the Api's /l/ when no base is given", () => {
    const settings = smokeSettings(["http://127.0.0.1:13000/"], {}, at);
    expect(settings.url).toBe("http://127.0.0.1:13000");
    expect(settings.unknownShortLink).toBe("http://127.0.0.1:13000/l/0000000");
  });

  it("looks for it under SHORT_LINK_BASE, the server's own setting, where the stage serves short links elsewhere", () => {
    const settings = smokeSettings(
      ["https://app.peal.social"],
      { SHORT_LINK_BASE: "https://peal.link" },
      at,
    );
    expect(settings.unknownShortLink).toBe("https://peal.link/0000000");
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

  it("takes the public origin from the arguments, else from the Api's address", () => {
    expect(
      smokeSettings(
        ["http://127.0.0.1:13000", "http://127.0.0.1:13002", "https://sandbox.peal.social"],
        {},
        at,
      ).origin,
    ).toBe("https://sandbox.peal.social");
    expect(smokeSettings(["https://app.peal.social/"], {}, at).origin).toBe(
      "https://app.peal.social",
    );
  });

  it("asks of a smoke key what its steps read, the workspace among them", () => {
    expect([...smokeKeyPermissions].sort()).toEqual([
      "media:delete",
      "media:read",
      "media:upload",
      "member:read",
    ]);
  });
});
