import * as Schema from "effect/Schema";
import { PostHogSessionId, ProductSurface, TraceId } from "./Correlation.ts";

// What product analytics may say of what people do in Peal: ids, enums
// Peal chose (operations, reasons, plans), numbers and booleans. Never a
// text someone wrote, a name, an address, a URL or anything a platform
// answered. Event and property names are persisted for whoever queries
// them: add, never rename.

/**
 * A free string an event may carry (an id, an operation, a reason, a day):
 * 1 to 120 of letters, digits and `_.:/-`. No space, `@`, `?`, `=`, `&` or
 * `#`, so an address, a sentence or a URL's query cannot pass.
 */
export const ProductAnalyticsToken = Schema.String.check(
  Schema.isBetweenLength(1, 120),
  Schema.isPattern(/^[A-Za-z0-9_.:/-]+$/u),
);

/**
 * An internal deduplication seed hashed into an RFC 4122 UUID before anything
 * leaves the server (`deterministicEventUuid`): never transmitted on the wire,
 * so long or `#`-delimited domain event keys (such as Meta inbox delivery ids)
 * deduplicate cleanly instead of dropping the event.
 */
export const EventDeduplicationKey = Schema.String.check(Schema.isBetweenLength(1, 512));

/** An event's name: lowercase snake case, such as `post_published`. */
export const EventName = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,63}$/u));

/** Words no property key may hold, as a key that holds one would carry what it names. */
export const refusedKeyWords: ReadonlySet<string> = new Set([
  "address",
  "content",
  "email",
  "ip",
  "mail",
  "message",
  "name",
  "password",
  "phone",
  "secret",
  "text",
  "token",
  "uri",
  "url",
]);

/** Whether a property's key may leave: lowercase snake case, and none of {@link refusedKeyWords}. */
export const isPropertyKey = (key: string) =>
  /^[a-z][a-z0-9_]{0,63}$/u.test(key) && !key.split("_").some((word) => refusedKeyWords.has(word));

/** A property's value: a token, a finite number or a boolean. */
export const PropertyValue = Schema.Union([ProductAnalyticsToken, Schema.Finite, Schema.Boolean]);

/**
 * An event's properties. The keys are checked on the whole record, as a
 * record's key schema is not checked when it decodes.
 */
export const Properties = Schema.Record(Schema.String, PropertyValue).check(
  Schema.makeFilter(
    (properties: Readonly<Record<string, typeof PropertyValue.Type>>) =>
      Object.keys(properties).every(isPropertyKey),
    {
      expected: "snake_case keys naming no address, name, text, URL or secret",
    },
  ),
);

/** The groups an event is linked to, by their ids. */
export const Groups = Schema.Struct({
  workspace: Schema.optionalKey(ProductAnalyticsToken),
  billing_account: Schema.optionalKey(ProductAnalyticsToken),
});

/** Group types managed in PostHog for Peal. */
export const GroupType = Schema.Literals(["workspace", "billing_account"]);
export type GroupType = typeof GroupType.Type;

/**
 * Something that happened, for product analytics: who it is about (a
 * user's id, or `workspace:<id>` for a workspace's service identity), its
 * name, its properties (ids, enums, counts, flags), optional group links,
 * and optional correlation spine fields (`eventId` for deterministic UUID
 * deduplication, consented `sessionId` for PostHog `$session_id`, `traceId`
 * for Axiom correlation, `commandId`, and `surface`).
 */
export const ProductEvent = Schema.Struct({
  distinctId: ProductAnalyticsToken,
  name: EventName,
  properties: Properties,
  groups: Schema.optionalKey(Groups),
  eventId: Schema.optionalKey(EventDeduplicationKey),
  sessionId: Schema.optionalKey(PostHogSessionId),
  traceId: Schema.optionalKey(TraceId),
  commandId: Schema.optionalKey(ProductAnalyticsToken),
  surface: Schema.optionalKey(ProductSurface),
});

export type ProductEvent = typeof ProductEvent.Type;

/**
 * A non-PII `$groupidentify` update for a `workspace` or `billing_account`.
 * Uses the exact same strict {@link Properties} validation on `properties`
 * so names, emails, URLs, and free text can never enter group profiles.
 */
export const GroupIdentifyEvent = Schema.Struct({
  groupType: GroupType,
  groupKey: ProductAnalyticsToken,
  properties: Properties,
  eventId: Schema.optionalKey(EventDeduplicationKey),
  traceId: Schema.optionalKey(TraceId),
});

export type GroupIdentifyEvent = typeof GroupIdentifyEvent.Type;

/** The distinct id of a workspace's service identity. */
export const workspaceSubject = (workspaceId: string) => `workspace:${workspaceId}`;

/** The distinct id of a billing account's service identity. */
export const billingAccountSubject = (billingAccountId: string) =>
  `billing_account:${billingAccountId}`;
