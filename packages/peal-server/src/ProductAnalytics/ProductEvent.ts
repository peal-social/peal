import * as Schema from "effect/Schema";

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
    (properties: Readonly<Record<string, unknown>>) => Object.keys(properties).every(isPropertyKey),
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

/**
 * Something that happened, for product analytics: who it is about (a
 * user's id, or `workspace:<id>` for a workspace's service identity), its
 * name, and its properties, each an id, an enum, a count or a flag.
 */
export const ProductEvent = Schema.Struct({
  distinctId: ProductAnalyticsToken,
  name: EventName,
  properties: Properties,
  groups: Schema.optionalKey(Groups),
});

export type ProductEvent = typeof ProductEvent.Type;

/** The distinct id of a workspace's service identity. */
export const workspaceSubject = (workspaceId: string) => `workspace:${workspaceId}`;
