import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parseUrl } from "peal-domain-webhooks/Endpoint/Url";
import { Reachable, UrlNotDeliverable } from "peal-domain-webhooks/Reachable.middleware";
import { OutboundGuard } from "../Outbound/OutboundGuard.ts";

const Named = Schema.Struct({ input: Schema.Struct({ url: Schema.optionalKey(Schema.String) }) });
const urlOf = Schema.decodeUnknownOption(Named);

/**
 * The model's `Reachable` middleware: the address a command gives an
 * endpoint is checked by the outbound guard before the decision. Its host
 * must resolve (`unknownHost`), every address must be public or the host
 * allowed by the operator (`notPublic`), and it must not be Peal's own
 * origin (`ownServer`). A lookup that fails for now passes: the
 * `Receivers` adapter checks again before every request. An address the
 * model's own rules refuse (not HTTPS, credentials, too long) passes too,
 * for the decision to say why.
 */
export const ReachableLive = Layer.effect(
  Reachable,
  Effect.gen(function* () {
    const guard = yield* OutboundGuard;

    return (effect, { payload }) => {
      const given = Option.flatMap(urlOf(payload), ({ input }) =>
        Option.fromUndefinedOr(input.url),
      );
      const parsed = Option.flatMap(given, (url) => {
        const result = parseUrl(url);
        return result._tag === "Url" ? Option.some(new URL(result.url)) : Option.none();
      });
      if (Option.isNone(parsed)) return effect;
      return guard.check(parsed.value).pipe(
        Effect.catchTag("OutboundRefused", (refused) =>
          Match.value(refused.reason).pipe(
            Match.whenOr("ownServer", "notPublic", "unknownHost", (reason) =>
              Effect.fail(UrlNotDeliverable.make({ reason })),
            ),
            Match.whenOr("lookupFailed", "notHttps", () => Effect.void),
            Match.exhaustive,
          ),
        ),
        Effect.andThen(effect),
      );
    };
  }),
);
