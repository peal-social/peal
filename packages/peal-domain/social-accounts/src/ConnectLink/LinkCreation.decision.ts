import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { connectSocialAccounts } from "../Permissions.ts";
import { isChat, type SocialPlatform } from "../Platform.ts";
import { ConnectLink } from "./ConnectLink.aggregate.ts";
import {
  CreateLink,
  LinkCreated,
  LinkSlotTaken,
  NotSupported,
  TooManyLinks,
} from "./CreateLink.command.ts";
import { LinkSlots } from "./LinkSlots.aggregate.ts";
import { CurrentReturnOrigins } from "./ReturnOrigins.context.ts";
import { ReturnUrlRefused } from "./ReturnUrlRefused.rejection.ts";
import { allowsReturnTo, lifetimeOf, maxPending } from "./Rules.ts";

/** Each platform once, where it first came. */
const eachOnce = (
  platforms: readonly [SocialPlatform, ...Array<SocialPlatform>],
): readonly [SocialPlatform, ...Array<SocialPlatform>] => {
  const [first, ...rest] = platforms;
  return [first, ...new Set(rest.filter((platform) => platform !== first))];
};

/**
 * Make a link and take one of its workspace's places for links waiting,
 * together: two links made at once cannot pass the limit. Each platform is
 * kept once, where it first came. A `returnUrl` must be on one of the
 * origins the workspace's partner registered (`CurrentReturnOrigins`).
 */
export class LinkCreation extends Domain.Decision(CreateLink, {
  reads: { link: ConnectLink, slots: LinkSlots },
  keyOf: (cmd) => ({ link: cmd.linkId, slots: cmd.workspaceId }),
  decide: Effect.fn(function* ({ link, slots }, cmd, { now }) {
    const actor = yield* memberWith(connectSocialAccounts, cmd.workspaceId);
    const chat = cmd.platforms.find(isChat);
    if (chat !== undefined) return yield* NotSupported.make({ platform: chat });
    if (cmd.returnUrl !== null) {
      const returnOrigins = yield* CurrentReturnOrigins;
      if (!allowsReturnTo(returnOrigins, cmd.returnUrl)) {
        return yield* ReturnUrlRefused.make({ returnUrl: cmd.returnUrl });
      }
    }
    // A token's digest is never drawn twice; this is the same command again.
    if (link.state._tag !== "Absent") return [];
    if (slots.state.pending.length >= maxPending)
      return yield* TooManyLinks.make({ max: maxPending });

    return [
      link.record(
        LinkCreated.make({
          workspaceId: cmd.workspaceId,
          platforms: eachOnce(cmd.platforms),
          accountId: cmd.accountId,
          login: cmd.login,
          expiresAt: DateTime.makeUnsafe(DateTime.toEpochMillis(now) + lifetimeOf(cmd.hours)),
          returnUrl: cmd.returnUrl,
          locale: cmd.locale,
          createdBy: actor.userId,
        }),
      ),
      slots.record(LinkSlotTaken.make({ linkId: link.id })),
    ];
  }),
  reply: ({ link }) => {
    const [state] = Array.isArray(link) ? link : [link];
    return {
      expiresAt:
        state !== undefined && state._tag !== "Absent" ? state.expiresAt : DateTime.makeUnsafe(0),
    };
  },
}) {}
