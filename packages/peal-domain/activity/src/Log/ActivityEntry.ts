import { UserId } from "peal-kernel/User.id";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// The values an entry of the log is made of, from
// packages/peal-server/src/activity/domain/activity-event.ts and object-ids.ts.

/**
 * What was asked for: an endpoint of the API, as `group.endpoint`
 * (`links.setDefault`), or a tool of the MCP endpoint, as `mcp.<tool>`.
 * A name, never a value anyone wrote.
 */
export const Operation = Schema.String.check(Schema.isPattern(/^[\w.:/-]{1,200}$/u));

/**
 * Who asked: a member, or a key. A member whose account was closed since is
 * no longer named (`userId` null): the entry stays, as the workspace's.
 */
export const ActivityActor = Schema.Union([
  Schema.TaggedStruct("user", { userId: Schema.NullOr(UserId) }),
  Schema.TaggedStruct("apiKey", { apiKeyId: Schema.NonEmptyString }),
]);
export type ActivityActor = typeof ActivityActor.Type;

/** How the request authenticated. Persisted names: add, never rename. */
export const ActivityVia = Schema.Literals(["session", "apiKey", "oauth", "mcp", "partnerKey", "connectLink"]);
export type ActivityVia = typeof ActivityVia.Type;

/** The API key or the OAuth client a request came through, with the name it had then. */
export const ActivityApplication = Schema.Struct({ id: Schema.NonEmptyString, name: Schema.NullOr(Schema.String) });

const objectIdName = /^[A-Za-z]\w{0,63}$/u;
const objectIdValue = /^[\w-]{1,128}$/u;

/** The ids a request's path named, by the name the route gives them (`postId`). */
export const ObjectIds = Schema.Record(
  Schema.String.check(Schema.isPattern(objectIdName)),
  Schema.String.check(Schema.isPattern(objectIdValue)),
);
export type ObjectIds = typeof ObjectIds.Type;

const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/u;

// An id as Peal issues them, in lower case. (Today's rule also keeps a
// platform's name; the platform list is another context's and is left out.)
const idOf = (value: string): Option.Option<string> => {
  const lowered = value.toLowerCase();
  return uuid.test(lowered) ? Option.some(lowered) : Option.none();
};

/**
 * The ids among what a request named: UUIDs, in lower case. Anything else is
 * left out, as a path holds whatever its sender typed, and so is the
 * workspace's id, which an entry keeps apart.
 */
export const objectIdsOf = (named: Readonly<Record<string, string | undefined>>): ObjectIds =>
  Object.fromEntries(
    Object.entries(named).flatMap(([name, value]) =>
      value !== undefined && name !== "workspaceId" && objectIdName.test(name)
        ? Option.match(idOf(value), { onNone: () => [], onSome: (id) => [[name, id]] })
        : [],
    ),
  );
