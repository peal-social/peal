import { Option } from "effect";
import type { Ability } from "peal-domain-publishing/Rules/Abilities.query";
import type { LiveAbility } from "#posts/live-post.ts";

/** The key of some channels' abilities: their workspace, then their ids. */
export const abilitiesKey = (workspaceId: string, channelIds: readonly string[]): string =>
  `${workspaceId} ${[...new Set(channelIds)].toSorted().join(",")}`;

/** A channel's ability, among those read; none when it was not answered. */
export const abilityOf = (
  abilities: readonly Ability[],
  channelId: string,
): Option.Option<Ability> =>
  Option.fromUndefinedOr(abilities.find(({ socialAccountId }) => socialAccountId === channelId));

/** What a live post's page offers on a channel, from its ability. */
export const liveAbilityOf = (ability: Option.Option<Ability>): Option.Option<LiveAbility> =>
  ability.pipe(Option.map(({ edit, remove }) => ({ edit, unpublish: remove })));

/** Whether the parts after the first go out on a channel: some, by its ability. */
export const takesParts = (ability: Option.Option<Ability>): Option.Option<boolean> =>
  ability.pipe(Option.map(({ parts }) => parts > 0));
