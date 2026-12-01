import { Cause, Exit, Option, Schema } from "effect";
import { maxEndpoints } from "peal-domain-webhooks/Limits";

import type { RouteRefusal } from "#webhooks/issue.ts";

// Why a webhook action failed, as the Webhooks.errors catalogue explains
// it, from the webhooks model's refusals: by the Api or by the server's
// routes, each with its fields.

/** A failure the catalogue explains without anything more. */
export const WebhookErrorKeySchema = Schema.Literals([
  "deliveryNotFound",
  "deliveryPending",
  "endpointDisabled",
  "forbidden",
  "headerValuesRequired",
  "headersRefused",
  "lost",
  "notConfigured",
  "notFound",
  "tooManySends",
  "unknown",
]);

export type WebhookErrorKey = typeof WebhookErrorKeySchema.Type;

export type WebhookError =
  | { readonly key: WebhookErrorKey }
  // The workspace has as many endpoints as it may: `allowed`.
  | { readonly allowed: number; readonly key: "tooMany" }
  | { readonly key: "urlRefused"; readonly reason: string };

// The model's refusals that need nothing more to be explained, by tag.
const reasons = new Map<string, WebhookErrorKey>([
  ["DeliveryNotFound", "deliveryNotFound"],
  ["DeliveryPending", "deliveryPending"],
  ["EndpointNotEnabled", "endpointDisabled"],
  ["EndpointNotFound", "notFound"],
  ["HeaderValuesRequired", "headerValuesRequired"],
  ["HeadersRefused", "headersRefused"],
  ["MissingPermission", "forbidden"],
  // The API's own, which the webhook routes answer for a missing permission.
  ["Forbidden", "forbidden"],
  ["NotConfigured", "notConfigured"],
  ["TooManySends", "tooManySends"],
  ["UnknownOutcome", "lost"],
]);

const Refusal = Schema.Struct({
  _tag: Schema.String,
  allowed: Schema.optionalKey(Schema.Number),
  problem: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
});

const decodeRefusal = Schema.decodeUnknownOption(Refusal);

/** Explains a refusal, by its tag and what it carries. */
export const explainRefusal = (refusal: typeof Refusal.Type): WebhookError => {
  if (refusal._tag === "TooManyEndpoints") {
    return { allowed: refusal.allowed ?? maxEndpoints, key: "tooMany" };
  }

  if (refusal._tag === "InvalidUrl" || refusal._tag === "UrlNotDeliverable") {
    return {
      key: "urlRefused",
      reason: refusal.problem ?? refusal.reason ?? "other",
    };
  }

  return { key: reasons.get(refusal._tag) ?? "unknown" };
};

/** Explains a refusal the server's routes answered: its tag and fields. */
export const webhookErrorOfRefusal = ({
  code,
  ...fields
}: RouteRefusal): WebhookError => explainRefusal({ ...fields, _tag: code });

/**
 * How a webhook call ended, for the catalogue to explain, or none if it
 * worked. Anything but the model's own refusals, such as the server being
 * down, is unknown.
 */
export const webhookErrorOf = <A, E>(
  exit: Exit.Exit<A, E>
): Option.Option<WebhookError> =>
  Exit.isSuccess(exit)
    ? Option.none()
    : Option.some(
        Cause.findErrorOption(exit.cause).pipe(
          Option.flatMap(decodeRefusal),
          Option.map(explainRefusal),
          Option.getOrElse((): WebhookError => ({ key: "unknown" }))
        )
      );
