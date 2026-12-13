import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AdAccountId } from "../AdAccount/AdAccount.id.ts";
import { Month } from "../Ceiling/Month.ts";
import { Amount, Currency } from "../Money.ts";
import { TimeZone } from "../TimeZone.ts";
import { Budget } from "./Budget.ts";
import { Targeting } from "./Targeting.ts";

/**
 * Why a boost failed, with nothing spent: each is found before the network
 * is told to run the ad, or the placement gave up. The old server's names,
 * kept: add one, never rename one.
 */
export const FailureReason = Schema.Literals([
  "accountUnusable",
  "accountSpendCap",
  "ceilingExceeded",
  "spendingOff",
  "currencyMismatch",
  "budgetTooLow",
  "postNotPromotable",
  "permissionMissing",
  "reconnectNeeded",
  "networkUnavailable",
  "refused",
  "spendingUnavailable",
  "runOver",
]);
export type FailureReason = typeof FailureReason.Type;

/**
 * Where a boost stands:
 *
 * - `Requested`: accepted and counted against the ceiling; its campaign is
 *   being made, paused, and spends nothing yet.
 * - `Active`: the network was told to run it, and confirmed.
 * - `Paused`: a member paused it; it can run again.
 * - `Unconfirmed`: Peal told the network to run it and could not read back
 *   whether it does. It may be spending: it stays counted, is told to the
 *   owners, and Peal never touches it again; a person settles it.
 * - `Completed`: its end passed.
 * - `Stopped`: a member stopped it for good.
 * - `Failed`: it could not be made, and nothing ran.
 *
 * "Active", "paused" and "completed" are the words of the APIs compared.
 */
export const Status = Schema.Union([
  Schema.TaggedStruct("Requested", {}),
  Schema.TaggedStruct("Active", { since: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Paused", { since: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Unconfirmed", { since: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Completed", { at: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Stopped", { at: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Failed", {
    at: Schema.DateTimeUtc,
    reason: FailureReason,
    code: Schema.NullOr(Schema.String),
  }),
]);
export type Status = typeof Status.Type;

/** A status by its name alone, as replies give it. */
export const StatusName = Schema.Literals([
  "Requested",
  "Active",
  "Paused",
  "Unconfirmed",
  "Completed",
  "Stopped",
  "Failed",
]);
export type StatusName = typeof StatusName.Type;

/**
 * The requests a boost is made of, in the order they are sent. The three
 * `create` steps make objects that are paused and spend nothing; the
 * `activate` steps turn them on from the innermost out, and only the last,
 * `activateCampaign`, starts spending. `pause` holds the campaign, and
 * everything under it; `resume` turns a paused one back on, and spends.
 * Persisted: add one, never rename one.
 */
export const Step = Schema.Literals([
  "createCampaign",
  "createAdSet",
  "createAd",
  "activateAd",
  "activateAdSet",
  "activateCampaign",
  "pause",
  "resume",
]);
export type Step = typeof Step.Type;

/**
 * How a call ended:
 *
 * - `Done`: the network confirmed it.
 * - `Refused`: the network answered that nothing changed (`code` is its
 *   code, never its message, which may quote what was sent).
 * - `Found`: no answer came, and looking it up found it done.
 * - `Absent`: no answer came, and looking it up found it not done.
 * - `Unknown`: no answer came, and looking it up could not tell.
 */
export const Outcome = Schema.Union([
  Schema.TaggedStruct("Done", { objectId: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("Refused", { kind: Schema.String, code: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("Found", { objectId: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Unknown", {}),
]);
export type Outcome = typeof Outcome.Type;

/**
 * One request that changes something at the network, recorded before it
 * leaves (its `outcome` null until it ends). A call without an outcome is
 * one cut short: it is looked up before anything else is sent.
 */
export const Call = Schema.Struct({
  seq: Schema.Int,
  step: Step,
  startedAt: Schema.DateTimeUtc,
  outcome: Schema.NullOr(Outcome),
});
export type Call = typeof Call.Type;

/** The objects a boost made at its network, as each is learnt. */
export const Objects = Schema.Struct({
  campaignId: Schema.NullOr(Schema.String),
  adSetId: Schema.NullOr(Schema.String),
  adId: Schema.NullOr(Schema.String),
});
export type Objects = typeof Objects.Type;
export const noObjects: Objects = { campaignId: null, adSetId: null, adId: null };

/** What the network said of the account just before the boost ran: its own cap, and what it spent against it. */
export const Cap = Schema.Struct({
  spendCap: Schema.NullOr(Amount),
  amountSpent: Schema.NullOr(Amount),
});
export type Cap = typeof Cap.Type;

/** The boost as it was asked, and what it commits. */
export const Order = Schema.Struct({
  workspaceId: WorkspaceId,
  adAccountId: AdAccountId,
  postId: PostId,
  targetId: PostTargetId,
  budget: Budget,
  currency: Currency,
  startsAt: Schema.DateTimeUtc,
  endsAt: Schema.DateTimeUtc,
  months: Schema.Array(Month),
  targeting: Targeting,
  beneficiary: Schema.NullOr(Schema.String),
  payer: Schema.NullOr(Schema.String),
  requestedBy: Schema.String,
  /** The account's time zone, which the run's days and months are counted in. */
  timeZone: TimeZone,
});
export type Order = typeof Order.Type;

/** A boost: never asked, or asked with where it stands. */
export const BoostState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Asked", {
    order: Order,
    /** The most it can cost, counted against the ceiling. It only ever goes down. */
    committed: Amount,
    status: Status,
    objects: Objects,
    calls: Schema.Array(Call),
    cap: Schema.NullOr(Cap),
    /** When a member asked to stop it while it runs, until the network confirms or cannot. */
    stopAsked: Schema.NullOr(Schema.DateTimeUtc),
    /** When a member asked to pause it while it runs, until the network confirms or cannot. */
    pauseAsked: Schema.NullOr(Schema.DateTimeUtc),
    /** When a member asked to resume it while paused, until the ceiling refuses or the network answers. */
    resumeAsked: Schema.NullOr(Schema.DateTimeUtc),
    activatedAt: Schema.NullOr(Schema.DateTimeUtc),
  }),
]);
export type BoostState = typeof BoostState.Type;
export type Asked = Extract<BoostState, { readonly _tag: "Asked" }>;

/** The last call of a step, if any. */
export const lastCallOf = (s: Asked, step: Step): Call | undefined =>
  s.calls.findLast((call) => call.step === step);

/** The call under way, if one is: recorded, not ended. */
export const callInFlight = (s: Asked): Call | undefined =>
  s.calls.find((call) => call.outcome === null);

/** Whether the boost is over for good. */
export const isOver = (status: Status): boolean =>
  status._tag === "Completed" || status._tag === "Stopped" || status._tag === "Failed";

/** The standing the ceiling keeps for a boost: `open` while running, unconfirmed, or with a resume call in flight. */
export const standingOf = (s: Asked): "open" | "paused" | "closed" => {
  if (isOver(s.status)) return "closed";
  if (s.status._tag === "Paused" && callInFlight(s)?.step !== "resume") return "paused";
  return "open";
};

/** The object a step makes, or turns on. */
export const objectOf = (objects: Objects, step: Step): string | null => {
  if (
    step === "createCampaign" ||
    step === "activateCampaign" ||
    step === "pause" ||
    step === "resume"
  ) {
    return objects.campaignId;
  }
  if (step === "createAdSet" || step === "activateAdSet") return objects.adSetId;
  return objects.adId;
};
