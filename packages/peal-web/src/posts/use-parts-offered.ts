import { useAtomValue } from "@effect/atom-react";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  abilitiesAtom,
  abilitiesKey,
  abilityOf,
  takesParts,
} from "#posts/abilities.ts";
import type { SocialChannel } from "#posts/shapes.ts";

// Until the model answers, as the platform's rules say: never on a
// LinkedIn profile, which takes no comment.
const byRules = ({
  login,
  platform,
}: Pick<SocialChannel, "login" | "platform">): boolean =>
  platform !== "linkedin" || login === "linkedinPage";

/**
 * Whether the parts after a post's first go out on a channel, as the
 * publishing model answers it (`Abilities`: the platform's rules, by the
 * way the account came in, and what this server sends); by the rules alone
 * while it has not answered. Scheduling checks them again.
 */
export const usePartsOffered = (
  workspaceId: string,
  channelIds: readonly string[]
): ((channel: Pick<SocialChannel, "id" | "login" | "platform">) => boolean) => {
  const abilities = useAtomValue(
    abilitiesAtom(abilitiesKey(workspaceId, channelIds))
  );

  return (channel) =>
    AsyncResult.isSuccess(abilities)
      ? Option.getOrElse(
          takesParts(abilityOf(abilities.value, channel.id)),
          () => byRules(channel)
        )
      : byRules(channel);
};
