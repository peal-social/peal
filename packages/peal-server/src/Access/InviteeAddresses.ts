import * as Context from "effect/Context";
import { Mac } from "effect/crypto";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import { Base64Url } from "effect/encoding";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { AddressDigest } from "peal-domain-access/Invitation/AddressDigest.id";
import { normalized } from "peal-domain-access/Invitation/Invitation.id";
import { linkSecretOr } from "../PublicUrl.ts";

/**
 * An address as the access model compares invitations by: a keyed digest
 * of it in lower case, never the address. The invitation routes, the
 * sign-up gate and `Addressing` compute it the same way.
 */
export class InviteeAddresses extends Context.Service<
  InviteeAddresses,
  { readonly digestOf: (email: string) => Effect.Effect<AddressDigest> }
>()("Peal/Access/InviteeAddresses") {}

const encoder = new TextEncoder();

// The label the digests' key is derived with, apart from any other use of
// the secret, and what each digest signs, apart from anything else.
const keyLabel = "peal-invitee-address-key-v1";
const purpose = "peal-invitee-address-v1:";

/**
 * Digests as the HMAC-SHA256 of the address in lower case with a key
 * derived from the server's secret (`BETTER_AUTH_SECRET`, which the stacks
 * already generate, else `fallback`, the in-memory entry's), in base64url.
 * Changing the secret leaves every pending invitation unmatched: its
 * invitee is invited again.
 */
export const InviteeAddressesLive = (fallback: Redacted.Redacted<string>) =>
  Layer.effect(
    InviteeAddresses,
    Effect.gen(function* () {
      const secret = yield* linkSecretOr(fallback);
      const mac = yield* Mac.Mac;
      const key = yield* Mac.key(Mac.hmacSha256, encoder.encode(Redacted.value(secret))).pipe(
        Effect.flatMap((root) => mac.sign(root, encoder.encode(keyLabel))),
        Effect.flatMap((derived) => Mac.key(Mac.hmacSha256, derived)),
        Effect.orDie,
      );

      return InviteeAddresses.of({
        digestOf: (email) =>
          mac.sign(key, encoder.encode(`${purpose}${normalized(email)}`)).pipe(
            Effect.map((tag) => AddressDigest.make(Base64Url.encode(tag))),
            Effect.orDie,
          ),
      });
    }),
  ).pipe(Layer.provide(Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))));
