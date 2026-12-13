import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { orderConsentVersion } from "peal-contract/billing-plans";
import { PortalFlow } from "peal-domain-billing/Customer/OpenPortal.command";
import { surfaceHeader } from "peal-domain-shared/Audit.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Auth } from "../Auth/Auth.ts";
import { trustedOriginsOf } from "../Auth/AuthSettings.ts";
import { billingWebhookDuration, billingWebhooks } from "../DomainMetrics.ts";
import { randomUuid } from "../RandomIds.ts";
import { openCheckout, openPortal } from "./Checkout.ts";
import { receiveEvent, receiveThinEvent } from "./StripeEvents.ts";
import { type StripeSettings, stripeSettings } from "./StripeSettings.ts";

/** The most a delivery's body may hold: a subscription with its items is well within it. */
const deliveryLimit = 512 * 1024;

const json = <T>(status: number, body: T) => HttpServerResponse.jsonUnsafe(body, { status });

/** The status each refusal is answered with; anything else from the provider is 503, so the web app may try again. */
const statusOf = new Map<string, number>([
  ["Unauthorized", 401],
  ["NotSignedIn", 401],
  ["MissingPermission", 403],
  ["PersonRequired", 403],
  ["SecondStepRequired", 403],
  ["WorkspaceNotFound", 404],
  ["NotBillingWorkspace", 409],
  ["AlreadySubscribed", 409],
  ["BillingOff", 409],
  ["NoProviderCustomer", 409],
]);

const refused = (cause: unknown) => {
  const tag =
    Predicate.hasProperty(cause, "_tag") && Predicate.isString(cause._tag) ? cause._tag : "Unknown";
  const status = statusOf.get(tag);
  return json(status ?? 503, {
    _tag: status === undefined ? "ProviderUnavailable" : tag,
  });
};

/** One delivery of the provider's events: its raw body and its signature, answered as `receive` says. */
const delivery = <R>(
  kind: "standard" | "thin",
  receive: (
    payload: string,
    signature: string | undefined,
  ) => Effect.Effect<{ readonly status: number; readonly outcome: string }, never, R>,
) =>
  Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis;
    yield* Effect.annotateCurrentSpan({ "peal.critical": "true" });
    const request = yield* HttpServerRequest;
    const payload = yield* request.text.pipe(Effect.orElseSucceed(() => ""));
    if (payload.length > deliveryLimit) {
      yield* Metric.update(
        Metric.withAttributes(billingWebhooks, { kind, outcome: "rejected" }),
        1,
      );
      return json(413, { outcome: "tooLarge" });
    }
    const answered = yield* receive(payload, request.headers["stripe-signature"]);
    const ended = yield* Clock.currentTimeMillis;
    let outcome: "ok" | "failed" | "rejected";
    if (answered.status >= 200 && answered.status < 300) {
      outcome = "ok";
    } else if (answered.status >= 500) {
      outcome = "failed";
    } else {
      outcome = "rejected";
    }
    yield* Effect.all(
      [
        Metric.update(Metric.withAttributes(billingWebhooks, { kind, outcome }), 1),
        Metric.update(
          Metric.withAttributes(billingWebhookDuration, { kind }),
          Math.max(0, ended - started) / 1000,
        ),
      ],
      { concurrency: 1, discard: true },
    );

    return json(answered.status, { outcome: answered.outcome });
  });

const CheckoutBody = Schema.Struct({
  customerId: WorkspaceId,
  consentVersion: Schema.String,
  successUrl: Schema.String,
  cancelUrl: Schema.String,
  locale: Schema.optionalKey(Schema.Literals(["en", "fr"])),
});

const PortalBody = Schema.Struct({
  customerId: WorkspaceId,
  flow: PortalFlow,
  returnUrl: Schema.String,
});

/** A return address the provider may send the browser to: one of the server's, or of an origin it trusts. */
const trusted = (origins: ReadonlyArray<string>, url: string) => {
  const parsed = URL.canParse(url) ? new URL(url) : undefined;
  return parsed !== undefined && origins.includes(parsed.origin)
    ? Option.some(parsed.href)
    : Option.none();
};

/** The caller's headers, as a call into the model carries them: the `api` surface for the audit log. */
const callerHeaders = (headers: Headers.Headers) =>
  Headers.set(Headers.remove(headers, surfaceHeader), surfaceHeader, "api");

const routesWith = (settings: StripeSettings) =>
  HttpRouter.addAll([
    HttpRouter.route(
      "POST",
      "/api/stripe/events",
      delivery("standard", (payload, signature) => receiveEvent(settings, payload, signature)),
    ),
    HttpRouter.route(
      "POST",
      "/api/stripe/events/thin",
      delivery("thin", (payload, signature) => receiveThinEvent(settings, payload, signature)),
    ),
    HttpRouter.route(
      "POST",
      "/api/billing/checkout",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        const auth = yield* Auth;
        const body = yield* request.json.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(CheckoutBody)),
          Effect.option,
        );
        if (Option.isNone(body)) return json(400, { _tag: "InvalidRequest" });
        if (body.value.consentVersion !== orderConsentVersion)
          return json(409, { _tag: "ConsentOutdated", consentVersion: orderConsentVersion });
        const origins = trustedOriginsOf(auth.settings);
        const successUrl = trusted(origins, body.value.successUrl);
        const cancelUrl = trusted(origins, body.value.cancelUrl);
        if (Option.isNone(successUrl) || Option.isNone(cancelUrl))
          return json(400, { _tag: "UntrustedReturnUrl" });
        return yield* openCheckout(settings, {
          headers: callerHeaders(request.headers),
          customerId: body.value.customerId,
          orderId: yield* randomUuid,
          consentVersion: body.value.consentVersion,
          successUrl: successUrl.value,
          cancelUrl: cancelUrl.value,
          locale: body.value.locale,
          nowMs: yield* Clock.currentTimeMillis,
        }).pipe(
          Effect.map((session) => json(201, session)),
          Effect.catch((error) => Effect.succeed(refused(error))),
        );
      }),
    ),
    HttpRouter.route(
      "POST",
      "/api/billing/portal",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        const auth = yield* Auth;
        const body = yield* request.json.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(PortalBody)),
          Effect.option,
        );
        if (Option.isNone(body)) return json(400, { _tag: "InvalidRequest" });
        const returnUrl = trusted(trustedOriginsOf(auth.settings), body.value.returnUrl);
        if (Option.isNone(returnUrl)) return json(400, { _tag: "UntrustedReturnUrl" });
        return yield* openPortal(settings, {
          headers: callerHeaders(request.headers),
          customerId: body.value.customerId,
          flow: body.value.flow,
          returnUrl: returnUrl.value,
        }).pipe(
          Effect.map((session) => json(200, session)),
          Effect.catch((error) => error.pipe(refused, Effect.succeed)),
        );
      }),
    ),
  ]);

/**
 * Billing's routes on the payment provider: its webhook
 * (`POST /api/stripe/events`), its event destination of the meters'
 * errors (`POST /api/stripe/events/thin`), and the two the web app calls,
 * `POST /api/billing/checkout` `{ customerId, consentVersion, successUrl,
 * cancelUrl, locale? }` (201 `{ url }`) and `POST /api/billing/portal`
 * `{ customerId, flow, returnUrl }` (200 `{ url }`). The member's session
 * and permission are the model's to judge, through the member Api with
 * the caller's own headers. On a server that does not bill there are no
 * such routes: each answers 404.
 *
 * The webhook is verified here, on the server, with the SDK's verifier:
 * Alchemy's `consumeEvents` needs a host that serves webhooks
 * (`alchemy/WebhookHost`), which only a Cloudflare Worker provides at this
 * commit, and the server runs as a container on a swarm.
 */
export const BillingRoutes = Layer.unwrap(
  Effect.map(stripeSettings, (settings) =>
    Option.match(settings, { onNone: () => Layer.empty, onSome: routesWith }),
  ),
).pipe(Layer.orDie);
