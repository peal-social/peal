import { DateTime, Option, Schema } from "effect";
import {
  maxQueueNameLength,
  QueueSocialAccounts,
  Week,
} from "peal-domain-publishing/Queue/CreateQueue.command";
import { horizonDays } from "peal-domain-publishing/Queue/Queue.aggregate";
import type { Kept } from "peal-domain-publishing/Queue/Queue.aggregate";
import { nameOf } from "peal-domain-publishing/Saved/Name.id";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import type { TimeZone as Zone } from "peal-domain-publishing/Schedule/TimeZone";
import { firstInstant, Weekday } from "peal-domain-publishing/Schedule/Week";
import type { WeeklyTime } from "peal-domain-publishing/Schedule/Week";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

// A workspace's queue as its pages read it, from the publishing model's
// `Timetable` and the workspace's default (`Shelf`); its week as its form
// holds it; and its coming times, worked out in the browser from the
// times its posts hold, by the model's own rule (`firstInstant`).

/** How far ahead a queue looks for a free time, in days. */
export { horizonDays as queueHorizonDays } from "peal-domain-publishing/Queue/Queue.aggregate";

/** The days of the week, from Monday. */
export const weekdays: readonly Weekday[] = Weekday.literals;

/** A time of a queue's week: a day and a time of day, `HH:mm`. */
export interface QueueSlot {
  readonly day: Weekday;
  readonly time: string;
}

/** A time of the queue a post holds. */
export interface HeldSlot {
  readonly at: DateTime.Utc;
  readonly postId: string;
}

/** A workspace's queue. */
export interface Queue {
  readonly id: string;
  readonly name: string;
  readonly slots: readonly QueueSlot[];
  readonly timeZone: string;
  readonly channelIds: readonly string[];
  readonly isDefault: boolean;
  readonly held: readonly HeldSlot[];
}

/** What a queue's form saves. */
export interface QueueDetails {
  readonly name: string;
  readonly week: readonly WeeklyTime[];
  readonly timeZone: Zone;
  readonly socialAccountIds: readonly SocialAccountId[];
  readonly isDefault: boolean;
}

/** A queue as its form holds it. */
export interface QueueDraft {
  readonly channelIds: readonly string[];
  readonly isDefault: boolean;
  readonly name: string;
  readonly slots: readonly QueueSlot[];
  readonly timeZone: string;
}

const pad = (value: number) => String(value).padStart(2, "0");

/** A week's time as the form shows it. */
export const slotOf = ({ day, time }: WeeklyTime): QueueSlot => ({
  day,
  time: `${pad(time.hour)}:${pad(time.minute)}`,
});

/** A form's time as the model keeps it. */
const weeklyOf = ({ day, time }: QueueSlot): WeeklyTime => {
  const [hour = 0, minute = 0] = time.split(":").map(Number);

  return { day, time: { hour, minute } };
};

/** The queue as its pages read it, from the model's timetable. */
export const queueOf = (
  id: string,
  kept: Kept,
  defaultQueue: string | null
): Queue => ({
  channelIds: kept.socialAccountIds,
  held: kept.held,
  id,
  isDefault: defaultQueue === id,
  name: kept.name,
  slots: kept.week.map(slotOf),
  timeZone: kept.timeZone,
});

const sameSlot = (left: QueueSlot, right: QueueSlot) =>
  left.day === right.day && left.time === right.time;

/** The slots by day of the week, from Monday, then by time. */
export const slotsInWeek = (
  slots: readonly QueueSlot[]
): readonly QueueSlot[] =>
  slots.toSorted(
    (left, right) =>
      weekdays.indexOf(left.day) - weekdays.indexOf(right.day) ||
      left.time.localeCompare(right.time)
  );

/** The slots with one more, kept once and in the week's order. */
export const withSlot = (
  slots: readonly QueueSlot[],
  slot: QueueSlot
): readonly QueueSlot[] =>
  slots.some((kept) => sameSlot(kept, slot))
    ? slots
    : slotsInWeek([...slots, slot]);

/** The slots without one. */
export const withoutSlot = (
  slots: readonly QueueSlot[],
  slot: QueueSlot
): readonly QueueSlot[] => slots.filter((kept) => !sameSlot(kept, slot));

const DetailsSchema = Schema.Struct({
  isDefault: Schema.Boolean,
  name: nameOf(maxQueueNameLength),
  socialAccountIds: QueueSocialAccounts,
  timeZone: TimeZone,
  week: Week,
});

const decodeDetails = Schema.decodeUnknownOption(DetailsSchema);

/** The queue as the model takes it, once the form holds one it may save. */
export const queueDetailsOf = (
  draft: QueueDraft
): Option.Option<QueueDetails> =>
  draft.slots.every(({ time }) => /^\d{2}:\d{2}$/u.test(time))
    ? decodeDetails({
        isDefault: draft.isDefault,
        name: draft.name.trim(),
        socialAccountIds: draft.channelIds,
        timeZone: draft.timeZone,
        week: draft.slots.map(weeklyOf),
      })
    : Option.none();

/** The queue's channels no longer among the workspace's. */
export const unavailableOf = (
  queue: Pick<Queue, "channelIds">,
  channels: readonly { readonly id: string }[]
): readonly string[] =>
  queue.channelIds.filter(
    (id) => !channels.some((channel) => channel.id === id)
  );

/**
 * A queue's form, from the queue: without its channels disconnected
 * since, which saving could not keep.
 */
export const queueDraftOf = (
  queue: Queue,
  channels: readonly { readonly id: string }[]
): QueueDraft => {
  const gone = unavailableOf(queue, channels);

  return {
    channelIds: queue.channelIds.filter((id) => !gone.includes(id)),
    isDefault: queue.isDefault,
    name: queue.name,
    slots: queue.slots,
    timeZone: queue.timeZone,
  };
};

/** The queue a post is added to unless the member picks another. */
export const defaultQueueOf = (
  queues: readonly Queue[]
): Option.Option<Queue> =>
  Option.fromUndefinedOr(
    queues.find(({ isDefault }) => isDefault) ?? queues[0]
  );

const timetableOf = ({
  slots,
  timeZone,
}: Pick<QueueDraft, "slots" | "timeZone">) =>
  `${timeZone}|${slotsInWeek(slots)
    .map(({ day, time }) => `${day}@${time}`)
    .join(",")}`;

/**
 * Whether saving the queue as `saved` gives it other instants: other
 * slots, or another zone. Its waiting posts keep their times.
 */
export const timetableChanged = (
  queue: Pick<Queue, "slots" | "timeZone">,
  saved: Pick<QueueDraft, "slots" | "timeZone">
): boolean => timetableOf(queue) !== timetableOf(saved);

/** A queue's coming times, each free or held, and where a post added now goes. */
export interface QueuePreview {
  readonly slots: readonly {
    readonly at: DateTime.Utc;
    readonly postId: string | null;
  }[];
  /** The time a post added now would take, if one is free. */
  readonly nextFree: DateTime.Utc | null;
  /** Why none is free: a week without times, or every time held. */
  readonly noRoom: "noSlots" | "full" | null;
}

const decodeZone = Schema.decodeUnknownOption(TimeZone);

const holderOf = (queue: Queue, at: DateTime.Utc): string | null =>
  queue.held.find((held) => DateTime.Equivalence(held.at, at))?.postId ?? null;

/**
 * The queue's next `count` times after `now`, each with the post that
 * holds it, and the first free one within the horizon, as the model
 * places a post added at `now`: advice, as the time is decided then.
 */
export const previewOf = (
  queue: Queue,
  now: DateTime.Utc,
  count: number
): QueuePreview => {
  const zone = decodeZone(queue.timeZone);

  if (Option.isNone(zone) || queue.slots.length === 0) {
    return { nextFree: null, noRoom: "noSlots", slots: [] };
  }

  const week = queue.slots.map(weeklyOf);
  const until = DateTime.add(now, { days: horizonDays });
  const slots: { at: DateTime.Utc; postId: string | null }[] = [];
  let after = now;

  while (slots.length < count) {
    const at = firstInstant(week, zone.value, after, until, () => true);

    if (at === undefined) {
      break;
    }

    slots.push({ at, postId: holderOf(queue, at) });
    after = at;
  }

  const nextFree =
    firstInstant(
      week,
      zone.value,
      now,
      until,
      (at) => holderOf(queue, at) === null
    ) ?? null;

  return { nextFree, noRoom: nextFree === null ? "full" : null, slots };
};
