import { Option, Schema } from "effect";
import { SetDetails } from "peal-domain-publishing/Set/CreateSocialAccountSet.command";

import type { ChannelOptions, SocialChannel } from "#posts/shapes.ts";
import { fieldsOf, valuesOf } from "#posts/target-options.ts";
import type { ValuesByChannel } from "#posts/target-options.ts";

// What a channel set selects in the composer, and what a selection saves
// as a set.

/** A channel set as its card reads it: its channels, and their options. */
export interface ChannelSet {
  readonly id: string;
  readonly name: string;
  readonly channelIds: readonly string[];
  readonly options: readonly ChannelOptions[];
}

/** What a set is saved with. */
export interface ChannelSetDetails {
  readonly name: string;
  readonly channelIds: readonly string[];
  readonly options: readonly ChannelOptions[];
}

/**
 * A set's channels that are still connected, in the workspace's order: a
 * channel the roster no longer holds is not.
 */
export const connectedChannels = (
  set: Pick<ChannelSet, "channelIds">,
  channels: readonly SocialChannel[]
): readonly SocialChannel[] =>
  channels.filter(({ id }) => set.channelIds.includes(id));

/** A set's channels that are no longer connected. */
export const missingChannels = (
  set: Pick<ChannelSet, "channelIds">,
  channels: readonly SocialChannel[]
): readonly string[] => {
  const connected = new Set(
    connectedChannels(set, channels).map(({ id }) => id)
  );

  return set.channelIds.filter((id) => !connected.has(id));
};

/** What choosing a set does to a post being written. */
export interface AppliedSet {
  /** The set's connected channels, which the post now goes to. */
  readonly channelIds: readonly string[];
  /** How many of the set's channels are no longer connected. */
  readonly dropped: number;
  /** The options the set keeps, as the options fields hold them. */
  readonly values: ValuesByChannel;
}

/**
 * The channels a set selects and the options it fills, among the
 * workspace's channels: those disconnected since the set was saved are
 * left out, and counted.
 */
export const appliedSet = (
  set: ChannelSet,
  channels: readonly SocialChannel[]
): AppliedSet => {
  const connected = connectedChannels(set, channels);

  return {
    channelIds: connected.map(({ id }) => id),
    dropped: missingChannels(set, channels).length,
    values: Object.fromEntries(
      connected.flatMap(({ id, platform }) => {
        const kept = set.options.find(({ channelId }) => channelId === id);

        return kept === undefined || fieldsOf(platform).length === 0
          ? []
          : [[id, valuesOf(platform, kept.options)]];
      })
    ),
  };
};

const decodeDetails = Schema.decodeUnknownOption(Schema.Struct(SetDetails));

/**
 * What saving a selection under a name sends, if the model would take it:
 * a name, one channel at least, and the options of the channels chosen.
 */
export const channelSetDetailsOf = (
  name: string,
  channelIds: readonly string[],
  options: readonly ChannelOptions[]
): Option.Option<ChannelSetDetails> => {
  const kept = options.filter(({ channelId }) =>
    channelIds.includes(channelId)
  );

  return decodeDetails({
    name: name.trim(),
    options: kept.map((chosen) => ({
      options: chosen.options,
      socialAccountId: chosen.channelId,
    })),
    socialAccountIds: channelIds,
  }).pipe(
    Option.map((details) => ({
      channelIds: details.socialAccountIds,
      name: details.name,
      options: details.options.map((saved) => ({
        channelId: saved.socialAccountId,
        options: saved.options,
      })),
    }))
  );
};

/** The channels a set's form starts with: those still connected. */
export const editableChannelIds = (
  set: ChannelSet,
  channels: readonly SocialChannel[]
): readonly string[] => connectedChannels(set, channels).map(({ id }) => id);

/** The ids with one channel chosen or not, in the workspace's order. */
export const withChannel = (
  channelIds: readonly string[],
  channels: readonly SocialChannel[],
  channelId: string,
  chosen: boolean
): readonly string[] =>
  channels.flatMap(({ id }) => {
    const kept = id === channelId ? chosen : channelIds.includes(id);

    return kept ? [id] : [];
  });
