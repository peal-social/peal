import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { RequestMail } from "peal-domain-billing/Contract/RequestMail.external";
import { type Letterhead, type RenderedEmail, renderAccountEmail } from "peal-emails";
import { Mailer } from "../Mail/Mailer.ts";
import { mailIdentityConfig } from "../Mail/MailSettings.ts";
import { appLinksAt } from "../Notifications/AppLinks.ts";
import { publicUrlConfig } from "../PublicUrl.ts";
import { RequestLinks } from "./RequestLinks.ts";

/**
 * Billing's `RequestMail`: the acknowledgement of a form's request, written
 * in its sender's language with peal-emails (`ContractRequestAcknowledged`)
 * and sent through the server's mailer, to the address they gave, under a
 * key made from the request and what it says, so a run again sends it
 * once. One that waits for its link carries the link to the web app's
 * `/contract-request` page with the request's signed token; any other links
 * to the web app. A mail that does not leave fails the run, which the
 * policy tries again.
 */
export const RequestMailLive = RequestMail.toLayer(
  Effect.gen(function* () {
    const mailer = yield* Mailer;
    const signer = yield* RequestLinks;
    const publicUrl = yield* publicUrlConfig;
    const identity = yield* mailIdentityConfig;
    const links = appLinksAt(publicUrl);
    return {
      acknowledge: (request) =>
        Effect.gen(function* () {
          const { locale } = request.sender;
          const letterhead: Letterhead = {
            assetsUrl: links.assets,
            identity: Option.getOrNull(identity[locale]),
          };
          const url =
            request.outcome === "confirm"
              ? links.page(
                  `/contract-request?token=${encodeURIComponent(yield* signer.tokenOf(request.requestId))}`,
                  locale,
                )
              : links.page("/", locale);
          const rendered = yield* Effect.promise((): Promise<RenderedEmail> =>
            renderAccountEmail(
              {
                _tag: "ContractRequestAcknowledged",
                to: request.sender.email,
                locale,
                url,
                contract: request.sender.contract ?? "",
                desiredAt: request.desiredAt,
                effectiveAt: request.effectiveAt,
                kind: request.kind,
                name: request.sender.name,
                outcome: request.outcome,
                receivedAt: request.receivedAt,
                refunded: request.refunded,
              },
              letterhead,
            ),
          );
          yield* mailer
            .send({
              to: request.sender.email,
              subject: rendered.subject,
              text: rendered.text,
              html: rendered.html,
              idempotencyKey: `contract-request-${request.requestId}-${request.outcome}`,
            })
            .pipe(Effect.orDie);
          return {};
        }).pipe(
          Effect.withSpan("Peal.Billing.acknowledgeRequest", {
            attributes: { "peal.billing.outcome": request.outcome },
          }),
        ),
    };
  }),
);
