import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import type { ListInput } from "#posts/post-list-filter.ts";

// What the calendar shows once the viewer chose tags, channels or queues:
// the model's list filters, the calendar reads only what they hold.

/**
 * The tags, channels and queues the viewer chose; none of a kind is all
 * of it.
 */
export interface CalendarFilter {
  readonly channelIds: readonly string[];
  readonly queueIds: readonly string[];
  readonly tagIds: readonly string[];
}

export const noFilter: CalendarFilter = {
  channelIds: [],
  queueIds: [],
  tagIds: [],
};

/** Whether the viewer chose anything. */
export const isFiltering = ({
  channelIds,
  queueIds,
  tagIds,
}: CalendarFilter): boolean =>
  channelIds.length > 0 || queueIds.length > 0 || tagIds.length > 0;

/**
 * What the model's list is asked for the filter: a post with one of the
 * chosen tags, when some are chosen, going to one of the chosen channels
 * (one taken off it no longer counts), when some are, and given its time
 * by one of the chosen queues, when some are.
 */
export const listFilterOf = ({
  channelIds,
  queueIds,
  tagIds,
}: CalendarFilter): ListInput => {
  const input: { -readonly [K in keyof ListInput]: ListInput[K] } = {};

  if (channelIds.length > 0) {
    input.socialAccountIds = channelIds.map((id) => SocialAccountId.make(id));
  }

  if (queueIds.length > 0) {
    input.queueIds = queueIds.map((id) => QueueId.make(id));
  }

  if (tagIds.length > 0) {
    input.tagIds = tagIds.map((id) => TagId.make(id));
  }

  return input;
};

/** The ids with one chosen or not, each once. */
export const withChoice = (
  ids: readonly string[],
  id: string,
  chosen: boolean
): readonly string[] => {
  const others = ids.filter((other) => other !== id);

  return chosen ? [...others, id] : others;
};

/**
 * The filter without the tags, channels and queues the workspace no
 * longer has:
 * one deleted or disconnected since it was chosen would hide every post,
 * with nothing left to untick.
 */
export const knownFilter = (
  filter: CalendarFilter,
  known: {
    readonly channelIds: readonly string[];
    readonly queueIds: readonly string[];
    readonly tagIds: readonly string[];
  }
): CalendarFilter => ({
  channelIds: filter.channelIds.filter((id) => known.channelIds.includes(id)),
  queueIds: filter.queueIds.filter((id) => known.queueIds.includes(id)),
  tagIds: filter.tagIds.filter((id) => known.tagIds.includes(id)),
});
