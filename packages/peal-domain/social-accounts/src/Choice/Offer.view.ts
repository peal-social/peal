import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { InvalidConnectState } from "../Attempt/InvalidConnectState.rejection.ts";
import { Platform } from "../Platform.ts";
import { Choice } from "./Choice.aggregate.ts";
import { Option } from "./Option.ts";

export const OfferState = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Schema.TaggedStruct("Open", {
    platform: Platform,
    offeredTo: UserId,
    expiresAt: Schema.DateTimeUtc,
    options: Schema.Array(Option),
  }),
  Schema.TaggedStruct("Closed", { offeredTo: UserId }),
]);
export type OfferState = typeof OfferState.Type;

/**
 * The accounts a sign-in reached, for the picker the member who signed in
 * sees: each one's platform id, claim and profile, until it is made or runs
 * out. Only that member reads it.
 */
export class Offer extends Domain.View(
  "Offer",
  {
    from: [Choice],
    key: Choice,
    middleware: [Session],
    rejects: [InvalidConnectState],
    state: OfferState,
    initial: { _tag: "Unknown" },
    evolve: {
      ChoiceOffered: (_, e) => ({
        _tag: "Open" as const,
        platform: e.platform,
        offeredTo: e.offeredTo,
        expiresAt: e.expiresAt,
        options: e.options,
      }),
      ChoiceMade: (v) =>
        v._tag === "Open" ? { _tag: "Closed" as const, offeredTo: v.offeredTo } : v,
      ChoiceExpired: (v) =>
        v._tag === "Open" ? { _tag: "Closed" as const, offeredTo: v.offeredTo } : v,
    },
  },
  {
    description:
      "The accounts a sign-in reached, with their handles, names and pictures, for the member who signed in to pick from.",
  },
) {}

/** Only the member it was offered to, and only while it is open. */
export const OfferLive = Offer.toLayer(
  Effect.succeed(
    Effect.fn(function* (_request, offer) {
      const actor = yield* CurrentActor;
      if (offer?._tag !== "Open" || actor._tag !== "Member" || actor.userId !== offer.offeredTo) {
        return yield* InvalidConnectState.make();
      }
    }),
  ),
);
