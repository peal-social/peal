import { describe, expect, it } from "@effect/vitest";
import { accountsMonthly } from "peal-contract/rate-card";

import type { Connectable } from "#channels/connect-api.ts";
import {
  amended,
  connectedCount,
  failedCount,
  isDone,
  nextStep,
  recorded,
  runErrorOf,
  runOf,
  startOf,
  stepAfterNext,
} from "#channels/connect-run.ts";
import { platformsNamed } from "#home/setup-config.ts";
import {
  isReady,
  setupCostOf,
  setupOptionsOf,
  stepsOf,
  xNeedsPayment,
} from "#home/setup.ts";
import type { SetupBilling } from "#home/setup.ts";

// What the server's connect routes list: its own page for most, a server
// first for Mastodon, a secret for Bluesky, the websites and the chats.
const page = (
  platform: Connectable["platform"],
  logins: Connectable["logins"] = []
): Connectable => ({
  logins,
  platform,
  server: false,
  signIn: "page",
});

const connectable: readonly Connectable[] = [
  page("x"),
  page("linkedin", ["linkedinProfile", "linkedinPage"]),
  { logins: [], platform: "bluesky", server: false, signIn: "secret" },
  { logins: [], platform: "mastodon", server: true, signIn: "page" },
  page("instagram", ["unifiedLogin", "facebookLogin"]),
  page("youtube"),
  { logins: [], platform: "discord", server: false, signIn: "secret" },
  page("wordpressCom"),
];

// A new workspace on the free tier: nothing connected yet.
const onFree: SetupBilling = { bills: true, free: 2, held: 0, plan: "free" };

describe(setupOptionsOf, () => {
  it("offers the sign-ins in New channel's order, LinkedIn's two ways apart, no website, chat or secret", () => {
    expect(setupOptionsOf(connectable, []).map(({ key }) => key)).toStrictEqual(
      [
        "mastodon",
        "linkedin:linkedinProfile",
        "linkedin:linkedinPage",
        "x",
        "youtube",
        "instagram",
      ]
    );
  });

  it("asks Mastodon for its server, and signs Instagram in its first way", () => {
    const options = setupOptionsOf(connectable, []);
    const inputs = new Map(options.map(({ input, key }) => [key, input]));

    expect(inputs.get("mastodon")).toBe("instance");
    expect(inputs.get("youtube")).toBeNull();
    expect(
      options.find(({ platform }) => platform === "instagram")?.login
    ).toBe("unifiedLogin");
  });

  it("keeps LinkedIn to one row where the server connects profiles alone", () => {
    const options = setupOptionsOf(
      connectable.map((each) =>
        each.platform === "linkedin"
          ? page("linkedin", ["linkedinProfile"])
          : each
      ),
      []
    );

    expect(
      options.filter(({ platform }) => platform === "linkedin")
    ).toStrictEqual([
      {
        input: null,
        key: "linkedin",
        login: "linkedinProfile",
        platform: "linkedin",
      },
    ]);
  });

  it("leaves out what the operator hides", () => {
    const keys = setupOptionsOf(connectable, ["instagram", "x"]).map(
      ({ key }) => key
    );

    expect(keys).not.toContain("instagram");
    expect(keys).not.toContain("x");
    expect(keys).toContain("youtube");
  });
});

describe("stepsOf and isReady", () => {
  const options = setupOptionsOf(connectable, []);

  it("makes a step of each row ticked, in the card's order, with what was typed", () => {
    expect(
      stepsOf(options, ["youtube", "linkedin:linkedinPage", "mastodon"], {
        mastodon: " mastodon.social ",
      })
    ).toStrictEqual([
      { instance: "mastodon.social", platform: "mastodon" },
      { login: "linkedinPage", platform: "linkedin" },
      { platform: "youtube" },
    ]);
  });

  it("waits for a tick, and for Mastodon's server", () => {
    expect(isReady(options, [], {})).toBeFalsy();
    expect(isReady(options, ["mastodon"], {})).toBeFalsy();
    expect(
      isReady(options, ["mastodon"], { mastodon: "mastodon.social" })
    ).toBeTruthy();
    expect(isReady(options, ["youtube"], {})).toBeTruthy();
  });
});

describe(setupCostOf, () => {
  it("says the free accounts while the ticks stay within them", () => {
    expect(setupCostOf(onFree, 2)).toStrictEqual({ _tag: "free", free: 2 });
  });

  it("says a payment method is asked past them", () => {
    expect(setupCostOf(onFree, 3)).toStrictEqual({
      _tag: "needsPayment",
      free: 2,
    });
    expect(setupCostOf({ ...onFree, held: 2 }, 1)).toStrictEqual({
      _tag: "needsPayment",
      free: 2,
    });
  });

  it("says what the accounts add with a payment method, from the rate card", () => {
    const paying: SetupBilling = { ...onFree, held: 2, plan: "payAsYouGo" };

    const cost = setupCostOf(paying, 3);

    expect(cost?._tag).toBe("adds");
    expect(cost?._tag === "adds" ? cost.price.excluded : null).toBe(
      accountsMonthly(5) - accountsMonthly(2)
    );
  });

  it("says nothing where the server does not bill, on a legacy plan, or nothing is ticked", () => {
    expect(setupCostOf({ ...onFree, bills: false }, 3)).toBeNull();
    expect(setupCostOf({ ...onFree, plan: "pro" }, 3)).toBeNull();
    expect(setupCostOf(onFree, 0)).toBeNull();
  });

  it("closes X without a payment method, only where the server bills", () => {
    expect(xNeedsPayment(onFree)).toBeTruthy();
    expect(xNeedsPayment({ ...onFree, plan: "payAsYouGo" })).toBeFalsy();
    expect(xNeedsPayment({ ...onFree, bills: false })).toBeFalsy();
    expect(xNeedsPayment(null)).toBeFalsy();
  });
});

describe("a run", () => {
  const run = runOf("workspace-1", [
    { instance: "mastodon.social", platform: "mastodon" },
    { platform: "facebook" },
    { platform: "youtube" },
  ]);

  it("goes step by step, keeping each outcome", () => {
    expect(nextStep(run)?.platform).toBe("mastodon");
    expect(stepAfterNext(run)?.platform).toBe("facebook");

    const after = recorded(
      recorded(run, "mastodon", { _tag: "connected", handles: ["@a"] }),
      "facebook",
      { _tag: "connected", handles: ["Page one", "Page two"] }
    );

    expect(connectedCount(after)).toBe(3);

    const done = recorded(after, "youtube", {
      _tag: "failed",
      error: "denied",
    });

    expect(isDone(done)).toBeTruthy();
    expect(failedCount(done)).toBe(1);
  });

  it("reads a skipped step connected once its sign-in finished anyway", () => {
    const skipped = recorded(run, "mastodon", { _tag: "skipped" });

    const after = amended(skipped, "mastodon", {
      _tag: "connected",
      handles: ["@a"],
    });

    expect(after.outcomes).toStrictEqual([
      { _tag: "connected", handles: ["@a"] },
    ]);
    expect(amended(run, "mastodon", { _tag: "skipped" })).toBe(run);
  });

  it("ignores a sign-in that is not the next step's", () => {
    expect(recorded(run, "youtube", { _tag: "skipped" })).toBe(run);
  });

  it("starts each step with its server and its way in, as the connect route takes them", () => {
    expect(
      startOf({ instance: "mastodon.social", platform: "mastodon" })
    ).toStrictEqual({ login: undefined, server: "mastodon.social" });
    expect(
      startOf({ login: "linkedinPage", platform: "linkedin" })
    ).toStrictEqual({ login: "linkedinPage", server: undefined });
    expect(startOf({ platform: "youtube" })).toStrictEqual({
      login: undefined,
      server: undefined,
    });
  });

  it("keeps the refusals it expects, any other as unknown", () => {
    expect(runErrorOf("planLimit")).toBe("planLimit");
    expect(runErrorOf("invalidInstance")).toBe("invalidInstance");
  });
});

describe(platformsNamed, () => {
  it("reads the platforms a list names, leaving out other words", () => {
    expect(
      platformsNamed(" facebook, instagram ,threads,,myspace")
    ).toStrictEqual(["facebook", "instagram", "threads"]);
    expect(platformsNamed("")).toStrictEqual([]);
  });
});
