import { Effect, Option } from "effect";
import { Atom } from "effect/reactivity";
import type { Ability } from "peal-domain-publishing/Rules/Abilities.query";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import { domainRuntime } from "#api/atoms.ts";
import { inWorkspace, PublishingApi } from "#api/domain.ts";
import type { LiveAbility } from "#posts/live-post.ts";

// What Peal can do with a post on each of the workspace's channels, as
// the publishing model answers it (`Abilities`): how many parts follow
// the first, by the platform's rules and what this server sends, and
// whether a live post can be edited or deleted there.

/** The key of some channels' abilities: their workspace, then their ids. */
export const abilitiesKey = (
  workspaceId: string,
  channelIds: readonly string[]
): string => `${workspaceId} ${[...new Set(channelIds)].toSorted().join(",")}`;

const noAbilities: readonly Ability[] = [];

/** Each channel's abilities, read once per set of channels. */
export const abilitiesAtom = Atom.family((key: string) => {
  const [workspaceId = "", ids = ""] = key.split(" ");

  const socialAccountIds =
    ids === "" ? [] : ids.split(",").map((id) => SocialAccountId.make(id));

  return domainRuntime.atom(
    PublishingApi.Client.pipe(
      Effect.flatMap((publishing) =>
        socialAccountIds.length === 0
          ? Effect.succeed({ accounts: noAbilities })
          : publishing.Abilities({ socialAccountIds }, inWorkspace(workspaceId))
      ),
      Effect.map(({ accounts }) => accounts)
    )
  );
});

/** A channel's ability, among those read; none when it was not answered. */
export const abilityOf = (
  abilities: readonly Ability[],
  channelId: string
): Option.Option<Ability> =>
  Option.fromUndefinedOr(
    abilities.find(({ socialAccountId }) => socialAccountId === channelId)
  );

/** What a live post's page offers on a channel, from its ability. */
export const liveAbilityOf = (
  ability: Option.Option<Ability>
): Option.Option<LiveAbility> =>
  ability.pipe(Option.map(({ edit, remove }) => ({ edit, unpublish: remove })));

/** Whether the parts after the first go out on a channel: some, by its ability. */
export const takesParts = (
  ability: Option.Option<Ability>
): Option.Option<boolean> => ability.pipe(Option.map(({ parts }) => parts > 0));
