import { Story } from "@alchemy.run/domain/Story";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { BoostFailed } from "../src/Boost/BoostFailed.event.ts";
import type { Outcome, Step } from "../src/Boost/BoostState.ts";
import type { FailureReason } from "../src/Boost/BoostState.ts";
import { CommitmentAdjusted } from "../src/Ceiling/CommitmentAdjusted.event.ts";
import { CallStarted } from "../src/Placement/CallStarted.event.ts";
import { AccountChecked } from "../src/Placement/CheckAccount.command.ts";
import { CallEnded } from "../src/Placement/EndCall.command.ts";
import { type AccountFacts, Network, type ObjectKind } from "../src/Placement/Network.external.ts";
import { Placement } from "../src/Placement/Placement.saga.ts";
import { Posts } from "../src/Placement/Posts.external.ts";
import {
  adAccount,
  allowed,
  boost,
  boostId,
  ceiling,
  committed,
  connected,
  eur,
  metaAccount,
  now,
  postId,
  request,
  requested,
  targetId,
  ws,
} from "./fixtures.ts";

// What a placement sends and records, step by step, for boost 1: a lifetime
// budget of 6,000 in December against a ceiling of 10,000.

export const asked = request(1, 6_000);
export const one = boost(1);

/** The account connected, spending allowed, and boost 1 asked and counted: what the request left. */
export const askedBoost = [
  Story.clock(now),
  Story.given(adAccount, connected()),
  Story.given(ceiling, allowed(10_000), committed(1, 6_000)),
  Story.given(one, requested(asked, 6_000)),
] as const;

/** Run the placement, as `Dispatch` starts it, or as the engine runs it again after a crash. */
export const place = Story.start(Placement, boostId(1), {});

export const facts = (changes: Partial<AccountFacts> = {}): AccountFacts => ({
  currency: eur,
  status: "active",
  spendCap: null,
  amountSpent: null,
  ...changes,
});

export const noCap = AccountChecked.make({ cap: { spendCap: null, amountSpent: null } });

/** Publishing holds the post for the boost. */
export const held = [
  Story.call(Posts.hold, { boostId: boostId(1), workspaceId: ws, postId, targetId }),
  Story.succeed(Posts.hold, {
    platform: "facebook",
    platformPostId: "page-post-synthetic",
    socialAccountId: SocialAccountId.make("social-account-facebook"),
  }),
] as const;

/** The network describes the account. */
export const described = (value: AccountFacts = facts()) =>
  [
    Story.call(Network.describe, { networkAccountId: metaAccount }),
    Story.succeed(Network.describe, value),
  ] as const;

/** The post is held and the account read, as every attempt starts; the first time, the check is recorded. */
export const opened = (first = true) =>
  [...held, ...described(), ...(first ? [Story.then(one, noCap)] : [])] as const;

export const started = (seq: number, step: Step) => CallStarted.make({ seq, step });
export const ended = (seq: number, outcome: Outcome) => CallEnded.make({ seq, outcome });
export const done = (objectId: string | null): Outcome => ({ _tag: "Done", objectId });
export const found = (objectId: string | null): Outcome => ({ _tag: "Found", objectId });

/** Make one object: recorded, sent, made. */
export const made = (
  seq: number,
  step: Step,
  object: ObjectKind,
  objectId: string,
  parentId: string | null,
) =>
  [
    Story.call(Network.create, {
      networkAccountId: metaAccount,
      boostId: boostId(1),
      object,
      parentId,
    }),
    Story.succeed(Network.create, { objectId }),
    Story.then(one, started(seq, step), ended(seq, done(objectId))),
  ] as const;

/** Turn one object on: recorded, sent, done. */
export const turnedOn = (seq: number, step: Step, objectId: string) =>
  [
    Story.call(Network.setRunning, { networkAccountId: metaAccount, objectId, running: true }),
    Story.succeed(Network.setRunning, undefined),
    Story.then(one, started(seq, step), ended(seq, done(objectId))),
  ] as const;

/** Campaign, ad set and ad made, the ad and the ad set turned on: calls 1 to 5. */
export const builtFrom = (seq = 1) =>
  [
    ...made(seq, "createCampaign", "campaign", "campaign-1", null),
    ...made(seq + 1, "createAdSet", "adSet", "adset-1", "campaign-1"),
    ...made(seq + 2, "createAd", "ad", "ad-1", "adset-1"),
    ...turnedOn(seq + 3, "activateAd", "ad-1"),
    ...turnedOn(seq + 4, "activateAdSet", "adset-1"),
  ] as const;

/** The history of a boost whose objects are made and turned on, all but the campaign: calls 1 to 5. */
export const builtHistory = [
  noCap,
  started(1, "createCampaign"),
  ended(1, done("campaign-1")),
  started(2, "createAdSet"),
  ended(2, done("adset-1")),
  started(3, "createAd"),
  ended(3, done("ad-1")),
  started(4, "activateAd"),
  ended(4, done("ad-1")),
  started(5, "activateAdSet"),
  ended(5, done("adset-1")),
] as const;

/** A failed boost's commitment is let go (unless the step that failed it did), and its post too. */
export const letGo = (alreadyLetGo = false) =>
  [
    ...(alreadyLetGo
      ? []
      : [
          Story.then(
            ceiling,
            CommitmentAdjusted.make({ boostId: boostId(1), committed: 0, standing: "closed" }),
          ),
        ]),
    Story.call(Posts.release, { boostId: boostId(1) }),
    Story.succeed(Posts.release, undefined),
  ] as const;

export const boostFailed = (reason: FailureReason, code: string | null = null) =>
  BoostFailed.make({ reason, code });

/**
 * The id the engine gives the `n`th command a saga's step sends when the
 * step names none: the saga's name in its model, its run's key, the step's
 * name and the command's position, counted again on every run of the step.
 */
export const stepCommandId = (saga: string, key: string, step: string, n: number) =>
  `Ads/${saga}/${key}/${step}/${n}`;
