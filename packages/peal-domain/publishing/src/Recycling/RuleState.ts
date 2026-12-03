import type * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Starter } from "../Post/Behalf.ts";
import { QueueId } from "../Queue/Slot.id.ts";
import { TimeZone } from "../Schedule/TimeZone.ts";
import type { RecyclingChanged } from "./ChangeRecycling.command.ts";
import type { RecyclingEnded } from "./EndRecycling.command.ts";
import { Ending, Interval } from "./Interval.ts";
import type { OccurrenceDue } from "./MakeOccurrence.command.ts";
import type { RecyclingPaused } from "./PauseRecycling.command.ts";
import type { OccurrenceMade } from "./RecordOccurrence.command.ts";
import type { RecyclingResumed } from "./ResumeRecycling.command.ts";
import type { RecyclingStarted } from "./StartRecycling.command.ts";
import { Variants } from "./Variant.ts";

/**
 * Why a rule ended: it made every occurrence it was asked for
 * (`completed`), a member stopped it (`stopped`), or the next one could
 * not be made: its source is gone (`sourceGone`), whoever started it can
 * no longer schedule (`starterGone`), none of its social accounts is left
 * (`noSocialAccounts`), the platforms refuse what it would say
 * (`contentRejected`), the month has no room in the plan (`planLimit`),
 * its queue was removed (`queueGone`) or has no free time (`queueFull`),
 * or its source was cancelled or taken back to draft (`sourceWithdrawn`).
 * The old server's stored spellings. Stored: add, never rename or remove.
 */
export const EndReason = Schema.Literals([
  "completed",
  "stopped",
  "sourceGone",
  "starterGone",
  "noSocialAccounts",
  "contentRejected",
  "planLimit",
  "queueGone",
  "queueFull",
  "sourceWithdrawn",
]);
export type EndReason = typeof EndReason.Type;

/** The reasons a rule may be resumed after: what a member can put right without starting over. */
export const resumableReasons: ReadonlyArray<EndReason> = [
  "contentRejected",
  "noSocialAccounts",
  "planLimit",
  "queueFull",
  "sourceWithdrawn",
];

/** Where a rule is: making occurrences, paused by a member, or ended. */
export const RuleStatus = Schema.Union([
  Schema.TaggedStruct("Active", {}),
  Schema.TaggedStruct("Paused", { pausedAt: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Ended", { endedAt: Schema.DateTimeUtc, reason: EndReason }),
]);
export type RuleStatus = typeof RuleStatus.Type;

export const Kept = Schema.TaggedStruct("Kept", {
  workspaceId: WorkspaceId,
  sourcePostId: PostId,
  // The source's time, which every due instant is counted from, and its zone.
  anchorAt: Schema.DateTimeUtc,
  timeZone: TimeZone,
  interval: Interval,
  ending: Ending,
  variants: Variants,
  queueId: Schema.NullOr(QueueId),
  starter: Starter,
  // The occurrences made, the source as the first.
  made: Schema.Int,
  // The latest occurrence's time: the next is made once it has passed.
  lastDueAt: Schema.DateTimeUtc,
  nextDueAt: Schema.NullOr(Schema.DateTimeUtc),
  // The occurrence being made, between its deadline and its post.
  due: Schema.NullOr(Schema.Struct({ occurrence: Schema.Int, dueAt: Schema.DateTimeUtc })),
  resumptions: Schema.Int,
  status: RuleStatus,
});
export type Kept = typeof Kept.Type;

export const RuleState = Schema.Union([Schema.TaggedStruct("Absent", {}), Kept]);
export type RuleState = typeof RuleState.Type;

const kept = (s: RuleState, f: (rule: Kept) => RuleState): RuleState =>
  s._tag === "Kept" ? f(s) : s;

// Folding a rule's events. The aggregate and its view share these.
export const ruleFold = {
  RecyclingStarted: (_: RuleState, e: RecyclingStarted): RuleState => ({
    _tag: "Kept",
    workspaceId: e.workspaceId,
    sourcePostId: e.sourcePostId,
    anchorAt: e.anchorAt,
    timeZone: e.timeZone,
    interval: e.interval,
    ending: e.ending,
    variants: e.variants,
    queueId: e.queueId,
    starter: e.starter,
    made: 1,
    lastDueAt: e.anchorAt,
    nextDueAt: e.nextDueAt,
    due: null,
    resumptions: 0,
    status: { _tag: "Active" },
  }),
  RecyclingChanged: (s: RuleState, e: RecyclingChanged): RuleState =>
    kept(s, (rule) => ({ ...rule, ending: e.ending, variants: e.variants })),
  RecyclingPaused: (s: RuleState, _: RecyclingPaused, at: DateTime.Utc): RuleState =>
    kept(s, (rule) => ({ ...rule, due: null, status: { _tag: "Paused", pausedAt: at } })),
  RecyclingResumed: (s: RuleState, e: RecyclingResumed): RuleState =>
    kept(s, (rule) => ({
      ...rule,
      nextDueAt: e.nextDueAt,
      variants: e.variants,
      due: null,
      resumptions: rule.status._tag === "Ended" ? rule.resumptions + 1 : rule.resumptions,
      status: { _tag: "Active" },
    })),
  OccurrenceDue: (s: RuleState, e: OccurrenceDue): RuleState =>
    kept(s, (rule) => ({ ...rule, due: { occurrence: e.occurrence, dueAt: e.dueAt } })),
  OccurrenceMade: (s: RuleState, e: OccurrenceMade): RuleState =>
    kept(s, (rule) => ({
      ...rule,
      made: e.occurrence,
      lastDueAt: e.at,
      nextDueAt: e.nextDueAt,
      due: null,
    })),
  RecyclingEnded: (s: RuleState, e: RecyclingEnded, at: DateTime.Utc): RuleState =>
    kept(s, (rule) => ({
      ...rule,
      nextDueAt: null,
      due: null,
      status: { _tag: "Ended", endedAt: at, reason: e.reason },
    })),
};
