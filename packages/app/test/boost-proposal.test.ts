import { assert, describe, it } from "@effect/vitest";
import { decodeMetaBoostSpec } from "@peal/shared/Ads";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import { withPublishedMetaTargets } from "../src/api/DomainRpcClient.ts";
import {
  defaultBoostBudget,
  emptyBoostDraft,
  evaluateBoostDraft,
} from "../src/features/ads/BoostDraft.ts";
import type { PublishedMetaTarget } from "../src/state/BoostTargets.ts";
import { boostBlockerOf, publishedMetaTargetsOf } from "../src/state/BoostTargets.ts";
import { makeInitialWorkspaceSnapshot } from "../src/state/WorkspaceData.ts";

const account = {
  currency: "USD",
  currentMonthSpendCents: 0,
  dailyBudgetCapCents: 10_000,
  id: "ad_meta",
  monthlySpendCeilingCents: 100_000,
  name: "Synthetic Meta Ads",
  network: "meta" as const,
  status: "writesApproved" as const,
};

const facebook: PublishedMetaTarget = {
  platform: "facebook",
  platformAccountId: "1001",
  platformPostId: "2002",
  socialAccountId: "sa_fb",
};

const instagram: PublishedMetaTarget = {
  platform: "instagram",
  platformAccountId: "3003",
  platformPostId: "4004",
  socialAccountId: "sa_ig",
};

const nowMs = Date.UTC(2026, 11, 30, 12);

const evaluate = (
  draft: Partial<typeof emptyBoostDraft> = {},
  {
    dailyBudgetCapCents = account.dailyBudgetCapCents,
    targets = [facebook, instagram],
  }: {
    readonly dailyBudgetCapCents?: number;
    readonly targets?: readonly PublishedMetaTarget[];
  } = {},
) =>
  evaluateBoostDraft(
    { ...emptyBoostDraft, ...draft },
    {
      account: { ...account, dailyBudgetCapCents },
      nowMs,
      post: { publishedMetaTargets: targets, title: "Launch Reel" },
    },
  );

/** The fields with something wrong. */
const wrongFields = ({ errors }: ReturnType<typeof evaluate>): readonly string[] =>
  Object.keys(Record.filter(errors, (error) => error !== null));

describe("where a post can be boosted", () => {
  const connections = [{ externalAccountId: "1001", id: "sa_fb" }, { id: "sa_old" }];

  it("is every Facebook or Instagram account it went out on", () => {
    const targets = publishedMetaTargetsOf(
      [
        {
          platform: "facebook",
          platformPostId: "2002",
          socialAccountId: "sa_fb",
          status: "published",
        },
        { platform: "instagram", socialAccountId: "sa_ig", status: "failed" },
        {
          platform: "linkedin",
          platformPostId: "9",
          socialAccountId: "sa_li",
          status: "published",
        },
      ],
      connections,
    );

    assert.deepStrictEqual(targets, [facebook]);
    assert.isNull(boostBlockerOf(targets));
  });

  it("is known for a Facebook post from its id alone, and not for an Instagram one", () => {
    const targets = publishedMetaTargetsOf(
      [
        {
          platform: "facebook",
          platformPostId: "1001_2002",
          socialAccountId: "sa_old",
          status: "published",
        },
        {
          platform: "instagram",
          platformPostId: "4004",
          socialAccountId: "sa_old",
          status: "published",
        },
      ],
      connections,
    );

    assert.deepStrictEqual(
      targets.map(({ platformAccountId }) => platformAccountId),
      ["1001", null],
    );
  });

  it("is added to a post when the workspace loads", () => {
    const [post] = makeInitialWorkspaceSnapshot().workspaces.flatMap(({ posts }) => posts);
    assert.isDefined(post);
    const [loaded] = withPublishedMetaTargets([post], {
      connections: [
        {
          expiresInDays: null,
          externalAccountId: "3003",
          handle: "@northstar",
          health: "connected",
          id: "sa_ig",
          name: "Northstar",
          platform: "instagram",
          xAnalyticsOptIn: false,
        },
      ],
      postsById: {
        [post.id]: {
          previewText: "",
          scheduledAt: null,
          status: "published",
          targets: [
            {
              platform: "instagram",
              platformPostId: "4004",
              socialAccountId: "sa_ig",
              status: "published",
            },
          ],
        },
      },
    });

    assert.deepStrictEqual(loaded?.publishedMetaTargets, [instagram]);
  });

  it("says what is missing otherwise", () => {
    assert.include(boostBlockerOf([]) ?? "", "Publish this post to Facebook or Instagram first");
    assert.include(boostBlockerOf([{ ...instagram, platformAccountId: null }]) ?? "", "Reconnect");
    assert.include(boostBlockerOf([{ ...instagram, platformPostId: null }]) ?? "", "Meta ID");
  });
});

describe("the boost form", () => {
  it("names the real post, audience and days the server checks", () => {
    const evaluation = evaluate({
      ageMin: "25",
      countries: "us, ca",
      dailyBudget: "49.50",
      durationDays: "14",
    });

    assert.deepStrictEqual(wrongFields(evaluation), []);
    const plan = Option.getOrThrow(evaluation.maybePlan);
    assert.strictEqual(plan.targetRef, "1001_2002");
    assert.strictEqual(plan.dailyBudgetCents, 4950);
    assert.deepStrictEqual(Option.getOrThrow(decodeMetaBoostSpec(plan.specJson)), {
      campaignName: "Boost: Launch Reel",
      durationDays: 14,
      endTimeIso: "2027-01-13T12:00:00.000Z",
      platform: "facebook",
      platformAccountId: "1001",
      platformPostId: "2002",
      startTimeIso: "2026-12-30T12:00:00.000Z",
      targeting: { ageMax: 65, ageMin: 25, countries: ["US", "CA"] },
    });
  });

  it("boosts the account someone picks", () => {
    const { maybePlan } = evaluate({ socialAccountId: "sa_ig" });

    assert.strictEqual(Option.getOrThrow(maybePlan).targetRef, "ig:3003:4004");
  });

  it("asks who an ad is for and who pays as soon as one country is in the EU or EEA", () => {
    const missing = evaluate({ countries: "US, NO" });
    assert.deepStrictEqual(wrongFields(missing), ["dsaBeneficiary", "dsaPayor"]);
    assert.isTrue(Option.isNone(missing.maybePlan));

    const { maybePlan } = evaluate({
      countries: "US, NO",
      dsaBeneficiary: " Northstar ",
      dsaPayor: "Northstar Holding",
    });
    assert.deepInclude(Option.getOrThrow(maybePlan).spec, {
      dsaBeneficiary: "Northstar",
      dsaPayor: "Northstar Holding",
    });

    // Typed for France, then left out for the US: it doesn't go along.
    const { maybePlan: usOnly } = evaluate({ dsaBeneficiary: "Northstar", dsaPayor: "Northstar" });
    assert.notProperty(Option.getOrThrow(usOnly).spec, "dsaBeneficiary");
  });

  it("holds the budget to the account's maximum", () => {
    assert.deepStrictEqual(wrongFields(evaluate({ dailyBudget: "100" })), []);
    assert.include(evaluate({ dailyBudget: "100.01" }).errors.dailyBudget ?? "", "$100");
    assert.include(evaluate({ dailyBudget: "0" }).errors.dailyBudget ?? "", "above 0");
    assert.include(
      evaluate({}, { dailyBudgetCapCents: 0 }).errors.dailyBudget ?? "",
      "under Accounts first",
    );
  });

  it("refuses days, ages and countries Meta doesn't take", () => {
    for (const durationDays of ["0", "91", "7.5", ""]) {
      assert.include(wrongFields(evaluate({ durationDays })), "durationDays");
    }
    assert.include(wrongFields(evaluate({ ageMin: "17" })), "ageMin");
    assert.include(wrongFields(evaluate({ ageMax: "66" })), "ageMax");
    assert.include(evaluate({ ageMax: "30", ageMin: "31" }).errors.ageMin ?? "", "oldest age");
    assert.include(evaluate({ countries: "France" }).errors.countries ?? "", "FRANCE");
    assert.include(wrongFields(evaluate({ countries: " , " })), "countries");
    assert.deepStrictEqual(wrongFields(evaluate({ countries: "UK US" })), []);
  });

  it("has nothing to send for a post that isn't on Meta", () => {
    assert.isTrue(Option.isNone(evaluate({}, { targets: [] }).maybePlan));
  });

  it("starts from an amount that fits the currency", () => {
    assert.strictEqual(defaultBoostBudget("EUR"), "50");
    assert.strictEqual(defaultBoostBudget("JPY"), "5000");
  });
});
