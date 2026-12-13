import * as Context from "effect/Context";
import { Mac } from "effect/crypto";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import { Base64Url } from "effect/encoding";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { ContractRequestId } from "peal-domain-billing/Contract/ContractRequest.id";
import { RecipientKey } from "peal-domain-billing/Contract/Sender";
import { linkSecretOr } from "../PublicUrl.ts";

/**
 * The token of the link emailed to a form's sender, which applies their
 * request: signed with the server's secret for that request alone. It says
 * nothing of whether it still works: the request's own state does (it
 * waits for its link, for 30 days, and only once).
 */
export class RequestLinks extends Context.Service<
  RequestLinks,
  {
    readonly tokenOf: (requestId: ContractRequestId) => Effect.Effect<string>;
    /** The request a token was signed for; none for any other string. */
    readonly read: (token: string) => Effect.Effect<Option.Option<ContractRequestId>>;
    /**
     * Whom a form's acknowledgements go to, as the billing model counts
     * them: a keyed pseudonym of the address, the same whatever its case.
     */
    readonly recipientOf: (email: string) => Effect.Effect<RecipientKey>;
  }
>()("Peal/Billing/RequestLinks") {}

const encoder = new TextEncoder();

// The label the tokens' key is derived with, apart from any other use of
// the secret, and what each tag signs, apart from anything else.
const keyLabel = "peal-contract-request-link-key-v1";
const purpose = "peal-contract-request-link-v1:";
const recipientPurpose = "peal-contract-request-recipient-v1:";

const decodeId = Schema.decodeUnknownOption(ContractRequestId);

/**
 * Tokens written `<request>.<tag>`, the tag the HMAC-SHA256 of the request's
 * id with a key derived from the server's secret (`BETTER_AUTH_SECRET`, else
 * `fallback`, the in-memory entry's), in base64url. Changing the secret
 * revokes every link.
 */
export const RequestLinksLive = (fallback: Redacted.Redacted<string>) =>
  Layer.effect(
    RequestLinks,
    Effect.gen(function* () {
      const secret = yield* linkSecretOr(fallback);
      const mac = yield* Mac.Mac;
      const key = yield* Mac.key(Mac.hmacSha256, encoder.encode(Redacted.value(secret))).pipe(
        Effect.flatMap((root) => mac.sign(root, encoder.encode(keyLabel))),
        Effect.flatMap((derived) => Mac.key(Mac.hmacSha256, derived)),
        Effect.orDie,
      );

      const signed = (requestId: string) => encoder.encode(`${purpose}${requestId}`);
      return RequestLinks.of({
        recipientOf: (email) =>
          mac.sign(key, encoder.encode(`${recipientPurpose}${email.trim().toLowerCase()}`)).pipe(
            Effect.map((tag) => RecipientKey.make(Base64Url.encode(tag))),
            Effect.orDie,
          ),
        tokenOf: (requestId) =>
          mac.sign(key, signed(requestId)).pipe(
            Effect.map((tag) => `${requestId}.${Base64Url.encode(tag)}`),
            Effect.orDie,
          ),
        read: (token) => {
          const parts = token.split(".");
          const [id, written] = parts;
          const found = Option.all({
            requestId: decodeId(id),
            tag: Option.fromUndefinedOr(written).pipe(
              Option.filter((tag) => tag !== ""),
              Option.flatMap((tag) => Result.getSuccess(Base64Url.decode(tag))),
            ),
          }).pipe(Option.filter(() => parts.length === 2));
          return Option.match(found, {
            onNone: () => Effect.succeedNone,
            onSome: ({ requestId, tag }) =>
              mac.verify(key, tag, signed(requestId)).pipe(
                Effect.map((valid) => (valid ? Option.some(requestId) : Option.none())),
                Effect.orElseSucceed(() => Option.none()),
              ),
          });
        },
      });
    }),
  ).pipe(Layer.provide(Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))));
