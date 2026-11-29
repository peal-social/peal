import { UserId } from "peal-domain-shared/User.id";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// The values one audit log is made of. The actor and the object ids come
// from packages/peal-server's event and object-ids rules.

/** What was asked: a command of a member-facing Api, as `<api>.<Command>` (`shortlinks.ChooseShortLinkDefault`). */
export const Operation = Schema.String.check(Schema.isPattern(/^[\w.:/-]{1,200}$/u));

/** How it ended: `succeeded`, the tag of the rejection that refused it, or `failed` for a fault of the server's. */
export const Outcome = Schema.String.check(Schema.isPattern(/^[A-Za-z]\w{0,99}$/u));

/**
 * Who asked: a member, or a key. A member whose account was closed since is
 * no longer named (`userId` null): the log stays, as the workspace's.
 */
export const AuditLogActor = Schema.Union([
  Schema.TaggedStruct("user", { userId: Schema.NullOr(UserId) }),
  Schema.TaggedStruct("apiKey", { apiKeyId: Schema.NonEmptyString }),
]);
export type AuditLogActor = typeof AuditLogActor.Type;

/**
 * The surface the call came through, as the server's entry route says it:
 * the public API (`api`), the Domain protocol the CLI speaks (`rpc`), the
 * MCP endpoint (`mcp`), or the server's own code (`internal`). Persisted
 * names: add, never rename.
 */
export const Surface = Schema.Literals(["api", "rpc", "mcp", "internal"]);
export type Surface = typeof Surface.Type;

const objectIdName = /^[A-Za-z]\w{0,63}$/u;
const objectIdValue = /^[\w-]{1,128}$/u;

/** The ids a command named, by its input's field names (`postId`). */
export const ObjectIds = Schema.Record(
  Schema.String.check(Schema.isPattern(objectIdName)),
  Schema.String.check(Schema.isPattern(objectIdValue)),
);
export type ObjectIds = typeof ObjectIds.Type;

const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/u;

/**
 * The ids among what a command named: UUIDs, in lower case. Anything else is
 * left out, as a field holds whatever its sender wrote, and so is the
 * workspace's id, which a log keeps apart.
 */
export const objectIdsOf = (named: Readonly<Record<string, unknown>>): ObjectIds =>
  Object.fromEntries(
    Object.entries(named).flatMap(([name, value]) =>
      typeof value === "string" && name !== "workspaceId" && objectIdName.test(name) && uuid.test(value.toLowerCase())
        ? [[name, value.toLowerCase()]]
        : [],
    ),
  );

/** The lower case UUID a value is, if it is one. */
export const uuidOf = (value: string): Option.Option<string> =>
  uuid.test(value.toLowerCase()) ? Option.some(value.toLowerCase()) : Option.none();
