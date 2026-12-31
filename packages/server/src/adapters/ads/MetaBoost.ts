import {
  createAdAccountAdcreatives,
  createAdAccountAds,
  createAdAccountAdsets,
  createAdAccountCampaigns,
  listAdAccountCampaigns,
  listAdSetAds,
  listCampaignAdsets,
  listUserAccounts,
  updateCampaign,
} from "@distilled.cloud/meta-business/meta-business";
import type { MetaBoostSpec } from "@peal/shared/Ads";
import {
  decodeMetaBoostSpec,
  metaBoostTargetRef,
  minorUnitsToMetaAmount,
  parseMetaBoostTargetRef,
} from "@peal/shared/Ads";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { ApplyAdChangeInput } from "./AdAdapter.ts";
import {
  AdAdapterError,
  beforeWriting,
  parseProposedDailyBudgetCents,
  requireAdCurrency,
} from "./AdAdapter.ts";
import type { MetaAdsConnection } from "./MetaAdsConnection.ts";
import { readMeta, readOwnMetaCampaign, writeMeta } from "./MetaAdsConnection.ts";

const PAGE_SIZE = 200;
const DAY_MS = 86_400_000;
const MAX_NAME_LABEL_LENGTH = 140;
const PAGE_ACCESS_HINT =
  "Reconnect your Meta Ads account and allow access to the Page the post is on.";

/** Meta adds other advertisers' ads and product tiles to a creative that doesn't opt out of them. */
const SHOWN_ALONE = {
  contextual_multi_ads: { enroll_status: "OPT_OUT" },
  degrees_of_freedom_spec: {
    creative_features_spec: {
      product_extensions: { action_metadata: { type: "MANUAL" }, enroll_status: "OPT_OUT" },
    },
  },
};

/** What a boost without a `MetaBoostSpec` reaches, until someone pauses it. */
const DEFAULT_TARGETING: MetaBoostSpec["targeting"] = {
  ageMax: 65,
  ageMin: 18,
  countries: ["US"],
};

const invalidBoost = (reason: string) =>
  new AdAdapterError({ kind: "invalid_request", network: "meta", nothingWritten: true, reason });

const missingId = (kind: string) =>
  new AdAdapterError({
    kind: "unknown",
    network: "meta",
    reason: `Meta returned no id for the ${kind} it was asked to create`,
  });

const isId = Schema.is(Schema.NonEmptyString);

/** The id of what a write created. Without one, nobody can tell whether Meta created it. */
const requireId = (
  kind: string,
  created: { readonly id?: unknown },
): Effect.Effect<string, AdAdapterError> =>
  isId(created.id) ? Effect.succeed(created.id) : Effect.fail(missingId(kind));

/** What the owner approved: the spec, as long as it is about the post the Change Sheet names. */
const approvedSpec = ({
  specJson,
  targetRef,
}: ApplyAdChangeInput): Effect.Effect<Option.Option<MetaBoostSpec>, AdAdapterError> => {
  if (specJson === undefined) {
    return Effect.succeedNone;
  }

  const maybeSpec = decodeMetaBoostSpec(specJson);
  if (Option.isNone(maybeSpec)) {
    return Effect.fail(invalidBoost("This boost's audience and schedule can't be read."));
  }

  return metaBoostTargetRef(maybeSpec.value) === targetRef
    ? Effect.succeed(maybeSpec)
    : Effect.fail(invalidBoost(`This boost's details are about another post than "${targetRef}".`));
};

/** The Facebook Page an Instagram account is linked to. Its ads run as that Page. */
const resolveLinkedFacebookPageId = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  instagramAccountId: string,
) {
  const maybePage = yield* readMeta(
    connection,
    listUserAccounts
      .pages({ fields: ["id", "instagram_business_account{id}"], limit: 100, user_id: "me" })
      .pipe(
        Stream.flatMap((page) => Stream.fromIterable(page.data ?? [])),
        Stream.filter((page) => page.instagram_business_account?.id === instagramAccountId),
        Stream.runHead,
      ),
  );
  const pageId = Number(Option.getOrUndefined(maybePage)?.id);

  if (!Number.isSafeInteger(pageId)) {
    return yield* new AdAdapterError({
      kind: "permission_denied",
      network: "meta",
      reason: `No Facebook Page linked to Instagram account "${instagramAccountId}" can be reached. ${PAGE_ACCESS_HINT}`,
    });
  }

  return pageId;
});

const resolveCreative = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  targetRef: string,
) {
  const maybePost = parseMetaBoostTargetRef(targetRef);
  if (Option.isNone(maybePost)) {
    return yield* invalidBoost(
      `"${targetRef}" names no published post. Use "<page id>_<post id>" for Facebook or "ig:<account id>:<media id>" for Instagram.`,
    );
  }

  const { platform, platformAccountId, platformPostId } = maybePost.value;
  if (platform === "facebook") {
    return { ...SHOWN_ALONE, object_story_id: platformPostId };
  }

  const pageId = yield* resolveLinkedFacebookPageId(connection, platformAccountId);

  return {
    ...SHOWN_ALONE,
    instagram_user_id: platformAccountId,
    object_id: pageId,
    source_instagram_media_id: platformPostId,
  };
});

/** Counts the days from now when the start has passed: an approval can come long after a proposal. */
const scheduleOf = (
  { durationDays, startTimeIso }: Pick<MetaBoostSpec, "durationDays" | "startTimeIso">,
  nowMs: number,
) => {
  const startMs = Date.parse(startTimeIso);
  const startsLater = startMs > nowMs;
  const endMs = (startsLater ? startMs : nowMs) + durationDays * DAY_MS;

  return {
    end_time: DateTime.formatIso(DateTime.makeUnsafe(endMs)),
    ...(startsLater ? { start_time: DateTime.formatIso(DateTime.makeUnsafe(startMs)) } : {}),
  };
};

const MAX_RECOVERY_PAGES = 30;
const IGNORED_RECOVERY_STATUSES: ReadonlySet<string> = new Set(["ARCHIVED", "DELETED"]);

/** The first listed object with this name, stopping after `MAX_RECOVERY_PAGES`. */
const findIdByName = <E, R>(
  pages: Stream.Stream<
    {
      readonly data?: readonly {
        readonly id?: string | undefined;
        readonly name?: string | undefined;
      }[];
    },
    E,
    R
  >,
  name: string,
) =>
  pages.pipe(
    Stream.take(MAX_RECOVERY_PAGES),
    Stream.flatMap((page) => Stream.fromIterable(page.data ?? [])),
    Stream.filter((object) => object.name === name),
    Stream.map((object) => object.id),
    Stream.filter(isId),
    Stream.runHead,
  );

/** What an earlier run of the same boost already created, from the campaign down to the ad. */
const findEarlierBoost = Effect.fnUntraced(function* (connection: MetaAdsConnection, name: string) {
  const fields = ["id", "name"];
  const maybeCampaign = yield* readMeta(
    connection,
    listAdAccountCampaigns
      .pages({
        ad_account_id: connection.accountNodeId,
        fields: ["id", "name", "status"],
        limit: PAGE_SIZE,
      })
      .pipe(
        Stream.take(MAX_RECOVERY_PAGES),
        Stream.flatMap((page) => Stream.fromIterable(page.data ?? [])),
        Stream.filter(
          (campaign) =>
            campaign.name === name &&
            isId(campaign.id) &&
            !IGNORED_RECOVERY_STATUSES.has(campaign.status ?? ""),
        ),
        Stream.runHead,
      ),
  );
  if (Option.isSome(maybeCampaign) && maybeCampaign.value.status !== "PAUSED") {
    return yield* new AdAdapterError({
      kind: "invalid_request",
      network: "meta",
      nothingWritten: true,
      reason: `Refusing to attach a boost ad set to existing Meta campaign "${maybeCampaign.value.id ?? ""}" because its status is "${maybeCampaign.value.status ?? "unknown"}" instead of PAUSED`,
    });
  }

  const maybeCampaignId = Option.flatMap(maybeCampaign, (campaign) =>
    isId(campaign.id) ? Option.some(campaign.id) : Option.none(),
  );
  const maybeAdSetId = yield* Option.match(maybeCampaignId, {
    onNone: () => Effect.succeedNone,
    onSome: (campaignId) =>
      readMeta(
        connection,
        findIdByName(
          listCampaignAdsets.pages({ campaign_id: campaignId, fields, limit: PAGE_SIZE }),
          name,
        ),
      ),
  });
  const maybeAdId = yield* Option.match(maybeAdSetId, {
    onNone: () => Effect.succeedNone,
    onSome: (adSetId) =>
      readMeta(
        connection,
        findIdByName(listAdSetAds.pages({ ad_set_id: adSetId, fields, limit: PAGE_SIZE }), name),
      ),
  });

  return { maybeAdId, maybeAdSetId, maybeCampaignId };
});

const NOTHING_CREATED = {
  maybeAdId: Option.none<string>(),
  maybeAdSetId: Option.none<string>(),
  maybeCampaignId: Option.none<string>(),
};

/** Settles everything a boost needs before Meta is asked to create anything. */
const planBoost = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  input: ApplyAdChangeInput,
) {
  const currency = yield* requireAdCurrency("meta", input.credentials.currency);
  const dailyBudgetCents = yield* parseProposedDailyBudgetCents(
    "meta",
    input.proposedDailyBudgetCents,
    input.proposedValue,
  );
  const maybeSpec = yield* approvedSpec(input);
  const creative = yield* resolveCreative(connection, input.targetRef);
  const nowMs = yield* Clock.currentTimeMillis;

  const spec = Option.getOrUndefined(maybeSpec);
  const label = (spec?.campaignName ?? input.proposedValue).slice(0, MAX_NAME_LABEL_LENGTH);
  const name = input.proposalId === undefined ? label : `${label} [peal:${input.proposalId}]`;
  const { ageMax, ageMin, countries } = spec?.targeting ?? DEFAULT_TARGETING;
  // Only recover an earlier run when the campaign name carries the unique `[peal:<proposalId>]`
  // marker, so an unrelated campaign sharing `label` can never be reused or deleted.
  const earlier =
    input.mayHaveRunBefore === true && input.proposalId !== undefined
      ? yield* findEarlierBoost(connection, name)
      : NOTHING_CREATED;

  return {
    adSet: {
      daily_budget: minorUnitsToMetaAmount(dailyBudgetCents, currency),
      ...(spec?.dsaBeneficiary !== undefined ? { dsa_beneficiary: spec.dsaBeneficiary } : {}),
      ...(spec?.dsaPayor !== undefined ? { dsa_payor: spec.dsaPayor } : {}),
      ...(spec !== undefined ? scheduleOf(spec, nowMs) : {}),
      targeting: {
        age_max: ageMax,
        age_min: ageMin,
        geo_locations: { countries: [...countries] },
        // Meta widens the audience beyond what the owner approved unless it is told not to.
        targeting_automation: { advantage_audience: 0 },
      },
    },
    creative,
    earlier,
    name,
  };
});

type BoostPlan = Effect.Success<ReturnType<typeof planBoost>>;

/**
 * Takes the campaign back when Meta refuses a later part of the boost, so nothing is left of it.
 * Without a clear answer it stays: the part Meta may have created is found by its name later.
 */
const removingRefusedCampaign =
  (connection: MetaAdsConnection, campaignId: string) =>
  <A>(part: Effect.Effect<A, AdAdapterError>): Effect.Effect<A, AdAdapterError> =>
    Effect.catchIf(
      part,
      (error) => error.nothingWritten === true,
      (error) =>
        Effect.matchEffect(
          writeMeta(connection, updateCampaign({ campaign_id: campaignId, status: "DELETED" })),
          {
            onFailure: () =>
              Effect.fail(
                new AdAdapterError({
                  kind: error.kind,
                  network: "meta",
                  reason: `${error.reason} The paused campaign "${campaignId}" could not be removed.`,
                }),
              ),
            onSuccess: () => Effect.fail(error),
          },
        ),
    );

const createCampaign = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  { name }: BoostPlan,
) {
  const campaign = yield* writeMeta(
    connection,
    createAdAccountCampaigns({
      ad_account_id: connection.accountNodeId,
      buying_type: "AUCTION",
      // Meta requires an answer when the budget is on the ad set.
      is_adset_budget_sharing_enabled: false,
      name,
      objective: "OUTCOME_ENGAGEMENT",
      special_ad_categories: [],
      status: "PAUSED",
    }),
  );

  return yield* requireId("campaign", campaign);
});

const createAdSet = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  { adSet, name }: BoostPlan,
  campaignId: string,
) {
  const created = yield* writeMeta(
    connection,
    createAdAccountAdsets({
      ...adSet,
      ad_account_id: connection.accountNodeId,
      bid_strategy: "LOWEST_COST_WITHOUT_CAP",
      billing_event: "IMPRESSIONS",
      campaign_id: campaignId,
      name,
      optimization_goal: "POST_ENGAGEMENT",
      // Its paused campaign keeps it from spending, and resuming that one starts all of the boost.
      status: "ACTIVE",
    }),
  );

  return yield* requireId("ad set", created);
});

const createAd = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  { creative, name }: BoostPlan,
  adSetId: string,
) {
  const createdCreative = yield* writeMeta(
    connection,
    createAdAccountAdcreatives({ ...creative, ad_account_id: connection.accountNodeId, name }),
  );
  const creativeId = yield* requireId("creative", createdCreative);
  const ad = yield* writeMeta(
    connection,
    createAdAccountAds({
      ad_account_id: connection.accountNodeId,
      adset_id: adSetId,
      creative: { creative_id: creativeId },
      name,
      status: "ACTIVE",
    }),
  );

  return yield* requireId("ad", ad);
});

/** Reads a new campaign back. One that isn't paused could spend before an owner resumed it. */
export const verifyPausedMetaCampaign = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  campaignId: string,
) {
  const campaign = yield* readOwnMetaCampaign(connection, campaignId);
  if (campaign.status !== "PAUSED") {
    return yield* new AdAdapterError({
      kind: "unknown",
      network: "meta",
      reason: `Post-write live verification mismatch: expected new campaign "${campaignId}" to be "PAUSED", got "${campaign.status ?? ""}"`,
    });
  }

  return {
    liveVerifiedValue: `${campaignId}:PAUSED`,
    previousValueSnapshot: `delete:${campaignId}`,
  };
});

/**
 * Boosts a published Facebook or Instagram post: a paused campaign, with an ad set and an ad that
 * start as soon as an owner resumes it.
 */
export const createMetaBoost = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  input: ApplyAdChangeInput,
) {
  const plan = yield* beforeWriting(planBoost(connection, input));
  const { maybeAdId, maybeAdSetId, maybeCampaignId } = plan.earlier;

  const campaignId = yield* Option.match(maybeCampaignId, {
    onNone: () => createCampaign(connection, plan),
    onSome: Effect.succeed,
  });
  const orRemoved = removingRefusedCampaign(connection, campaignId);
  const adSetId = yield* Option.match(maybeAdSetId, {
    onNone: () => orRemoved(createAdSet(connection, plan, campaignId)),
    onSome: Effect.succeed,
  });
  yield* Option.match(maybeAdId, {
    onNone: () => orRemoved(createAd(connection, plan, adSetId)),
    onSome: Effect.succeed,
  });

  return yield* verifyPausedMetaCampaign(connection, campaignId);
});
