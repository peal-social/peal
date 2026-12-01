import { Option, Schema } from "effect";
import type { DateTime } from "effect";
import {
  dueAt,
  isWithinEnding,
  maxInterval,
} from "peal-domain-publishing/Recycling/Interval";
import type {
  Ending,
  Interval,
  Unit,
} from "peal-domain-publishing/Recycling/Interval";
import type {
  EndReason,
  Kept,
} from "peal-domain-publishing/Recycling/RuleState";
import { resumableReasons } from "peal-domain-publishing/Recycling/RuleState";
import { variantFor } from "peal-domain-publishing/Recycling/Variant";
import type { Variant } from "peal-domain-publishing/Recycling/Variant";

// A recycling rule as its pages read it, from the publishing model's
// `RecyclingCard`; what the repeat form holds, and the rule it asks for:
// plain values the views and the tests read without the model's client.

/** How a rule ends, as the form asks it. */
export const EndingChoiceSchema = Schema.Literals(["count", "until", "never"]);

export type EndingChoice = typeof EndingChoiceSchema.Type;

/** Why a rule ended, as the catalogue names it. */
export type EndedReason = Exclude<EndReason, "noSocialAccounts"> | "noChannels";

/** One of a rule's next posts: when, its place, and the variant it says. */
export interface Coming {
  readonly at: DateTime.Utc;
  readonly occurrence: number;
  /** The variant's number, from 1; none for the source's text. */
  readonly variant: number | null;
}

/** A recycling rule of the workspace. */
export interface RecyclingRule {
  readonly id: string;
  readonly sourcePostId: string;
  readonly every: Interval;
  /** How many posts it makes, its source counted; none for no count. */
  readonly count: number | null;
  /** Its last day, `YYYY-MM-DD`; none for no date. */
  readonly until: string | null;
  readonly made: number;
  readonly status: "active" | "paused" | "ended";
  readonly endedReason: EndedReason | null;
  readonly variants: readonly { readonly text: string }[];
  readonly queueId: string | null;
  /** Its next posts while it is active, as far as the model foresees. */
  readonly coming: readonly Coming[];
}

const pad = (value: number, width = 2) => String(value).padStart(width, "0");

/** How many of a rule's next posts its line shows. */
export const comingShown = 3;

// The next posts of an active rule: their times from the source's, the
// ending respected, and the variant whose turn each is.
const comingOf = (kept: Kept): readonly Coming[] => {
  if (kept.status._tag !== "Active") {
    return [];
  }

  const coming: Coming[] = [];

  for (
    let occurrence = kept.made + 1;
    coming.length < comingShown;
    occurrence += 1
  ) {
    const at = dueAt(
      kept.interval,
      kept.anchorAt,
      kept.timeZone,
      occurrence - 1
    );

    if (!isWithinEnding(kept.ending, kept.timeZone, occurrence, at)) {
      break;
    }

    const variant = variantFor(kept.variants, occurrence);

    coming.push({
      at,
      occurrence,
      variant:
        variant === undefined ? null : kept.variants.indexOf(variant) + 1,
    });
  }

  return coming;
};

const statuses = {
  Active: "active",
  Ended: "ended",
  Paused: "paused",
} as const;

// Why it ended, as the catalogue names it: a social account is a channel.
const endedReasonOf = (status: Kept["status"]): EndedReason | null => {
  if (status._tag !== "Ended") {
    return null;
  }

  return status.reason === "noSocialAccounts" ? "noChannels" : status.reason;
};

/** The rule as its pages read it, from the model's card. */
export const ruleOf = (id: string, kept: Kept): RecyclingRule => {
  const { ending, status } = kept;
  const { until } = ending;

  return {
    coming: comingOf(kept),
    count: kept.ending.count,
    endedReason: endedReasonOf(status),
    every: kept.interval,
    id,
    made: kept.made,
    queueId: kept.queueId,
    sourcePostId: kept.sourcePostId,
    status: statuses[status._tag],

    until:
      until === null
        ? null
        : `${pad(until.year, 4)}-${pad(until.month)}-${pad(until.day)}`,
    variants: kept.variants.map(({ text }) => ({ text })),
  };
};

/** A variant being written, under a key of its own while it is. */
export interface DraftVariant {
  readonly key: number;
  readonly text: string;
}

/** What the repeat form holds while it is written. */
export interface RepeatDraft {
  readonly count: number;
  readonly ending: EndingChoice;
  readonly every: number;
  /** A queue's id, or "" for the post's own time each interval. */
  readonly queueId: string;
  readonly unit: Unit;
  readonly until: string;
  readonly variants: readonly DraftVariant[];
}

/** A weekly rule, three posts in all, no variant. */
export const freshRepeat: RepeatDraft = {
  count: 3,
  ending: "count",
  every: 1,
  queueId: "",
  unit: "weeks",
  until: "",
  variants: [],
};

/** The interval, kept within what its unit allows. */
export const intervalOf = ({ every, unit }: RepeatDraft): Interval => ({
  count: Math.min(Math.max(Math.round(every), 1), maxInterval[unit]),
  unit,
});

/** What the form asks the model to start. */
export interface RuleRequest {
  readonly interval: Interval;
  readonly ending: Ending;
  readonly variants: readonly Variant[];
  readonly queueId: string | null;
}

// A day the form holds, `YYYY-MM-DD`, as the model keeps it.
const localDateOf = (day: string) => {
  const [year = 0, month = 0, date = 0] = day.split("-").map(Number);

  return { day: date, month, year };
};

/**
 * The rule the form asks the model to start on the post; none while it is
 * to end on a date left empty, which would start a rule with no ending.
 */
export const ruleRequestOf = (
  draft: RepeatDraft
): Option.Option<RuleRequest> => {
  if (draft.ending === "until" && !/^\d{4}-\d{2}-\d{2}$/u.test(draft.until)) {
    return Option.none();
  }

  return Option.some({
    ending: {
      count: draft.ending === "count" ? draft.count : null,
      until: draft.ending === "until" ? localDateOf(draft.until) : null,
    },
    interval: intervalOf(draft),
    queueId: draft.queueId === "" ? null : draft.queueId,
    variants: draft.variants
      .map(({ text }) => text.trim())
      .filter((text) => text !== "")
      .map((text) => ({ overrides: [], text })),
  });
};

/** The rule that repeats the post and goes on, if one does. */
export const ruleOfSource = (
  rules: readonly RecyclingRule[],
  postId: string
): RecyclingRule | undefined =>
  rules.find(
    ({ sourcePostId, status }) => sourcePostId === postId && status !== "ended"
  );

/** Whether the rule can be resumed, as the model decides it. */
export const isResumable = ({ endedReason, status }: RecyclingRule): boolean =>
  status === "paused" ||
  (status === "ended" &&
    endedReason !== null &&
    resumableReasons.includes(
      endedReason === "noChannels" ? "noSocialAccounts" : endedReason
    ));

/** A key no variant of the draft has yet. */
export const nextVariantKey = ({ variants }: RepeatDraft): number => {
  let highest = 0;

  for (const { key } of variants) {
    highest = Math.max(highest, key);
  }

  return highest + 1;
};

/**
 * Texts with a key each for a list: the text, and how many times it came
 * before, so two equal variants keep apart.
 */
export const keyedTexts = (
  texts: readonly string[]
): readonly { readonly key: string; readonly text: string }[] => {
  const seen = new Map<string, number>();

  return texts.map((text) => {
    const before = seen.get(text) ?? 0;

    seen.set(text, before + 1);

    return { key: `${String(before)}:${text}`, text };
  });
};

/** The rules the recycling page lists: those that go on, then those that ended (the `Shelf`'s). */
export const rulesOnShelf = <A extends string>(
  shelf: {
    readonly recyclingRule: readonly A[];
    readonly endedRecyclingRule: readonly A[];
  } | null
): readonly A[] =>
  shelf === null ? [] : [...shelf.recyclingRule, ...shelf.endedRecyclingRule];
