import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { connectSocialAccounts } from "../Permissions.ts";
import { ConnectLinkId } from "./ConnectLink.id.ts";
import { LinkSlots } from "./LinkSlots.aggregate.ts";

/**
 * A workspace's connect links waiting to be used, by id, oldest first: 100
 * at most. Where each stands is its `LinkStatus`: this lists them, as the
 * public API's list of connect links reads them. Needs
 * social-accounts:connect.
 */
export class PendingLinks extends Domain.View(
  "PendingLinks",
  {
    from: [LinkSlots],
    key: LinkSlots,
    middleware: [Session],
    rejects: [MissingPermission],
    state: Schema.Struct({ pending: Schema.Array(ConnectLinkId) }),
    initial: { pending: [] },
    evolve: {
      LinkSlotTaken: (s, e) =>
        s.pending.includes(e.linkId) ? s : { pending: [...s.pending, e.linkId] },
      LinkSlotReleased: (s, e) => ({ pending: s.pending.filter((id) => id !== e.linkId) }),
    },
  },
  {
    description:
      "A workspace's connect links waiting to be used, by id. Needs social-accounts:connect.",
  },
) {}

/** A member of that workspace with social-accounts:connect. */
export const PendingLinksLive = PendingLinks.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(connectSocialAccounts, request.key.id);
    }),
  ),
);
