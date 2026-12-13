import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Addressee } from "peal-domain-access/Invitation/Addressee.context";
import { Addressing } from "peal-domain-access/Invitation/Addressing.middleware";
import { Invitee } from "peal-domain-access/Invitation/Invitee";
import { InviteeAddresses } from "./InviteeAddresses.ts";

const Named = Schema.Struct({
  input: Schema.Struct({ invitee: Schema.Struct({ subject: Schema.String, box: Schema.String }) }),
});
const namedOf = Schema.decodeUnknownOption(Named);

/**
 * The access model's {@link Addressing}: the keyed digest of the plain
 * address an `Invite` brings, read before the model seals it. An address
 * that did not come plain (already sealed, or missing) has no digest, and
 * the model refuses the invitation.
 */
export const AddressingLive = Layer.effect(
  Addressing,
  Effect.gen(function* () {
    const addresses = yield* InviteeAddresses;
    const vault = yield* Domain.Vault;

    return (effect, { payload }) =>
      Effect.gen(function* () {
        const named = namedOf(payload);
        const invitee = Option.map(named, ({ input }) => input.invitee);
        // A plain box opens without a key: nothing is sealed or kept here.
        // A box sealed already opens only under a key the invitation's new
        // id has not got: no digest, and the model refuses it.
        const email = Option.isNone(invitee)
          ? Option.none<string>()
          : yield* vault
              .open(Invitee, invitee.value)
              .pipe(Effect.orElseSucceed(() => Option.none<string>()));
        const digest = Option.isNone(email) ? null : yield* addresses.digestOf(email.value);
        return yield* Effect.provideService(effect, Addressee, { digest });
      });
  }),
);
