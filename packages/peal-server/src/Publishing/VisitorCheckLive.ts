import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { Visitor } from "peal-domain-publishing/Review/Visitor.context";
import { VisitorCheck } from "peal-domain-publishing/Review/VisitorCheck.middleware";
import { secretOrStandIn } from "../DeployStandIns.ts";
import * as Hashes from "../Hashes.ts";
import { randomHex } from "../RandomIds.ts";

/**
 * The visitor's address, as the server's proxy reports it: the first of
 * the headers `AUTH_IP_HEADERS` names (`x-forwarded-for` by default; the
 * tunnel's `cf-connecting-ip` on a server), the first address of the list.
 * None when the request carries none.
 */
const addressOf = (headers: Headers.Headers, names: ReadonlyArray<string>): string | undefined => {
  for (const name of names) {
    const value = headers[name.toLowerCase()]?.split(",")[0]?.trim();
    if (value !== undefined && value !== "") return value;
  }
  return undefined;
};

/**
 * The publishing model's `VisitorCheck`, in front of every command of the
 * `publishing-visitor` Api: the address of the request, kept only as its
 * HMAC-SHA-256 under the server's salt (`PEAL_VISITOR_SALT`, else one drawn
 * when the process starts, so a deployed stage sets it for its counts to
 * hold across processes). The address is never stored, logged or sent on.
 *
 * Not built yet: the captcha. The old server checked a Turnstile token on
 * a visitor's write where it had captcha keys; this lets every write in to
 * the model's own limits (`VisitorWindow`).
 */
export const VisitorCheckLive = Layer.effect(
  VisitorCheck,
  Effect.gen(function* () {
    const configured = yield* secretOrStandIn("PEAL_VISITOR_SALT");
    const salt = Option.isSome(configured)
      ? Redacted.value(configured.value)
      : yield* randomHex(32);
    const names = (yield* Config.String("AUTH_IP_HEADERS").pipe(
      Config.withDefault("x-forwarded-for"),
    ))
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name !== "");

    return (effect, { headers }) =>
      Effect.provideServiceEffect(
        effect,
        Visitor,
        Effect.map(
          Hashes.hmacSha256Hex(salt, addressOf(headers, names) ?? "unknown"),
          (addressDigest) => ({ addressDigest }),
        ),
      );
  }),
).pipe(Layer.orDie);
