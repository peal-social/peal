import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Allowance } from "peal-domain-access/Invitation/Allowance.context";
import { Room } from "peal-domain-access/Invitation/Room.middleware";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

type Billing = typeof BillingInternalApi.Client.Service;

/**
 * Billing's internal client, for the access model's `Room`. Access is
 * hosted before billing (billing's member Api needs the session, which
 * reads access), so the room waits for the client, which
 * {@link fillBillingForRoom} hands it once billing is up, in the same build.
 */
export class BillingForRoom extends Context.Service<
  BillingForRoom,
  {
    readonly client: Effect.Effect<Billing>;
    readonly fill: (client: Billing) => Effect.Effect<void>;
  }
>()("Peal/Auth/BillingForRoom") {}

/** An empty slot: one per build, as Layers are shared by reference. */
export const BillingForRoomSlot = Layer.effect(
  BillingForRoom,
  Effect.map(Deferred.make<Billing>(), (slot) =>
    BillingForRoom.of({
      client: Deferred.await(slot),
      fill: (client) => Deferred.succeed(slot, client).pipe(Effect.asVoid),
    }),
  ),
);

/** Hands the room billing's internal client. */
export const fillBillingForRoom = Layer.effectDiscard(
  Effect.gen(function* () {
    const slot = yield* BillingForRoom;
    const billing = yield* BillingInternalApi.Client;
    yield* slot.fill(billing);
  }),
);

const Named = Schema.Struct({ input: Schema.Struct({ workspaceId: WorkspaceId }) });
const namedOf = Schema.decodeUnknownOption(Named);

/**
 * The access model's {@link Room}: how many members the plan of the
 * workspace a command names allows, as billing's `Limits` answers it
 * (`null`, any number, on a server that does not bill and for every plan
 * sold now). A command that names no workspace is allowed any number.
 */
export const RoomLive = Layer.effect(
  Room,
  Effect.gen(function* () {
    const slot = yield* BillingForRoom;

    return (effect, { payload }) =>
      Effect.gen(function* () {
        const named = namedOf(payload);
        if (Option.isNone(named))
          return yield* Effect.provideService(effect, Allowance, { members: null });
        const billing = yield* slot.client;
        const limits = yield* billing
          .Limits({ workspaceId: named.value.input.workspaceId, socialAccounts: 0 })
          .pipe(Effect.orDie);
        return yield* Effect.provideService(effect, Allowance, { members: limits.limits.members });
      });
  }),
);
