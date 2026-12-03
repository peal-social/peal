import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { SubscribableType } from "../Event/Catalogue.ts";
import type { EventType } from "../Event/Catalogue.ts";
import { maxSocialAccountFilter, maxDescriptionLength } from "../Limits.ts";
import { EndpointId } from "./Endpoint.id.ts";
import { Url } from "./Url.ts";

/**
 * Why an endpoint is disabled: a member disabled it (`manual`), every
 * attempt failed for `disableAfterFailingFor` (`failing`), or the receiver
 * answered 410 Gone (`gone`), which asks for no more deliveries.
 */
export const DisabledReason = Schema.Literals(["manual", "failing", "gone"]);
export type DisabledReason = typeof DisabledReason.Type;

export const Status = Schema.Union([
  Schema.TaggedStruct("Enabled", {}),
  Schema.TaggedStruct("Disabled", { reason: DisabledReason, at: Schema.DateTimeUtc }),
]);
export type Status = typeof Status.Type;

/** What a member says an endpoint is for. May be empty. */
export const Description = Schema.String.check(Schema.isMaxLength(maxDescriptionLength));

/** The events an endpoint hears: one type at least. */
export const EventTypes = Schema.NonEmptyArray(SubscribableType);

/**
 * The social accounts an endpoint listens to: none means every one. Checked for
 * shape only: an id that names no social account of the workspace matches
 * nothing, and the filter outlives the social accounts it names.
 */
export const SocialAccountFilter = Schema.Array(SocialAccountId).check(
  Schema.isMaxLength(maxSocialAccountFilter),
);

/**
 * An endpoint as its workspace's members see it: never its secret, nor a
 * header's value.
 */
export const Listing = Schema.Struct({
  endpointId: EndpointId,
  url: Url,
  description: Schema.String,
  eventTypes: Schema.Array(SubscribableType),
  socialAccountIds: Schema.Array(SocialAccountId),
  headerNames: Schema.Array(Schema.String),
  status: Status,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type Listing = typeof Listing.Type;

/** Each type once, in the catalogue's order. */
export const typesOnce = (
  types: ReadonlyArray<SubscribableType>,
): ReadonlyArray<SubscribableType> =>
  SubscribableType.literals.filter((type) => types.includes(type));

/** Each id once, in the order given. */
export const once = <A>(values: ReadonlyArray<A>): ReadonlyArray<A> => [...new Set(values)];

/**
 * Whether an endpoint is sent an event: while it is enabled, those of the
 * types it subscribes to and, when it names social accounts, about one of them.
 * An event about no social account (`concerns` null: a file, a boost) passes the
 * social account filter. A test goes to the endpoint it was asked for, whatever
 * it subscribes to, and is never published to the others.
 */
export const wants = (
  listing: Pick<Listing, "status" | "eventTypes" | "socialAccountIds">,
  type: EventType,
  concerns: ReadonlyArray<string> | null,
): boolean =>
  listing.status._tag === "Enabled" &&
  type !== "webhook.test" &&
  listing.eventTypes.includes(type) &&
  (listing.socialAccountIds.length === 0 ||
    concerns === null ||
    concerns.some((socialAccountId) =>
      listing.socialAccountIds.some((listened) => listened === socialAccountId),
    ));
