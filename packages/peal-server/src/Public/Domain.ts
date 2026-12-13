import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import {
  Forbidden,
  InvalidRequest,
  Unauthenticated,
  WorkspaceHeaderRequired,
  WorkspaceNotFound,
} from "peal-contract/Errors";
import { surfaceHeader } from "peal-domain-shared/Audit.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Authenticator } from "../Auth/Authenticator.ts";
import * as Hashes from "../Hashes.ts";
import { randomUuid } from "../RandomIds.ts";

// What every handler of the public API shares: who is asking and in which
// workspace, the headers a call into a model carries, the ids and command
// ids an idempotency key gives, and how a model's rejections become the
// contract's errors.

/** The errors the session and the permission guards answer, as the contract writes them. */
export type CommonError = Unauthenticated | Forbidden | WorkspaceHeaderRequired | WorkspaceNotFound;

const common = (error: { readonly _tag: string }): Effect.Effect<never, CommonError> | undefined =>
  Match.value(error._tag).pipe(
    Match.withReturnType<Effect.Effect<never, CommonError> | undefined>(),
    Match.whenOr("Unauthorized", "NotSignedIn", () => Effect.fail(Unauthenticated.make({}))),
    Match.when("WorkspaceNotFound", () => Effect.fail(WorkspaceNotFound.make({}))),
    Match.when("SecondStepRequired", () =>
      Effect.fail(
        Forbidden.make({
          reason: "secondStepRequired",
          message:
            "This workspace requires two-step verification: turn it on for your account, then sign in again.",
        }),
      ),
    ),
    Match.when("MissingPermission", () =>
      Effect.fail(
        Forbidden.make({
          reason: "missingPermission",
          permission:
            (
              error as {
                readonly permission?: string;
              }
            ).permission ?? "",
        }),
      ),
    ),
    Match.when("PersonRequired", () =>
      Effect.fail(
        Forbidden.make({
          reason: "personRequired",
          message:
            "Only a person in their own session may do this: not an API key, an application, or staff acting as them.",
        }),
      ),
    ),
    Match.orElse(() => undefined),
  );

type ErrorClass = (new (props: any) => { readonly _tag: string }) & {
  readonly fields: Schema.Struct.Fields;
};
type Mapping = ErrorClass | ((rejection: any) => { readonly _tag: string });
type Produced<M> = M extends new (props: never) => infer I
  ? I
  : M extends (rejection: never) => infer O
    ? O
    : never;

/**
 * A model's rejections, by tag, as the contract's errors: a contract
 * class takes the rejection's fields it shares, a function builds what it
 * likes. The session's refusals and a missing permission are answered
 * alike everywhere. Anything else (an RPC client's failure, a consistency
 * timeout, a rejection the endpoint does not declare) is the server's
 * fault: a defect, answered 500 and recorded.
 */
export const answer =
  <const Map extends globalThis.Record<string, Mapping>>(map: Map) =>
  <A, E, R>(
    self: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, Produced<Map[keyof Map]> | CommonError, R> =>
    Effect.catch(self, (error): Effect.Effect<never, Produced<Map[keyof Map]> | CommonError> => {
      const tagged = error as { readonly _tag?: unknown };
      if (!Predicate.isString(tagged._tag)) return Effect.die(error);
      const mapping = map[tagged._tag];
      if (mapping !== undefined) {
        if ("fields" in mapping) {
          const fieldNames = new Set(Object.keys(mapping.fields));
          const props = Predicate.isObject(error)
            ? Record.filter(error, (_, key) => key !== "_tag" && fieldNames.has(key))
            : {};
          return Effect.fail(new mapping(props) as Produced<Map[keyof Map]>);
        }
        return Effect.fail((mapping as (rejection: E) => Produced<Map[keyof Map]>)(error));
      }
      return common(tagged as { readonly _tag: string }) ?? Effect.die(error);
    });

/**
 * The workspace a request acts in: its `Peal-Workspace` header, else the
 * credential's own (an API key's). No credential Peal accepts is a 401
 * before anything else; an unbound credential that omits `Peal-Workspace` is
 * a 400 `WorkspaceHeaderRequired`; a workspace the caller is not a member of,
 * or that does not exist, is the contract's 404 `WorkspaceNotFound`. The
 * model's own session judges the call again.
 */
export const workspaceOf = Effect.fn(function* (
  headers: Headers.Headers,
  asked: string | undefined,
) {
  return (yield* callerOf(headers, asked, { write: false })).workspaceId;
});

/**
 * The caller and the workspace the request acts in, as `workspaceOf` says,
 * from one authentication: `write` for a route that changes something,
 * which a read-only credential is refused.
 */
export const callerOf = Effect.fn(function* (
  headers: Headers.Headers,
  asked: string | undefined,
  options: { readonly write: boolean },
) {
  const authenticator = yield* Authenticator;
  const actor = yield* authenticator.authenticate(headers, options).pipe(answer({}));
  const trimmedAsked = asked?.trim();
  const workspaceId = Option.fromUndefinedOr(trimmedAsked === "" ? undefined : trimmedAsked).pipe(
    Option.orElse(() => (actor._tag === "Member" ? Option.some(actor.workspaceId) : Option.none())),
  );
  if (Option.isNone(workspaceId)) {
    return yield* WorkspaceHeaderRequired.make({});
  }

  return { actor, workspaceId: WorkspaceId.make(workspaceId.value) };
});

/**
 * The headers a call into a model carries from an entry route: the
 * request's, with the surface set to the route's own. Whatever a client sent
 * in that header is replaced, so a caller cannot choose what the audit log
 * says.
 */
export const atSurface = (
  surface: "api" | "rpc" | "mcp",
  headers: Headers.Headers,
): Headers.Headers => Headers.set(headers, surfaceHeader, surface);

const digest = (...parts: ReadonlyArray<string>): Effect.Effect<string> =>
  Hashes.sha256Hex(parts.join("\u0000"));

/** A JSON text of a value with its keys sorted, so two equal requests read the same. */
export const canonical = <T>(value: T): string =>
  JSON.stringify(value, (_, inner) =>
    Predicate.isObject(inner)
      ? Record.fromEntries(Record.toEntries(inner).toSorted(([a], [b]) => a.localeCompare(b)))
      : inner,
  );

/**
 * What an `Idempotency-Key` gives a request that changes something:
 *
 * - `commandId`, the id the model keeps the command's receipt under (30
 *   days): drawn from the workspace, operation, optional target entity
 *   (`within`) and key — never the request payload — so retrying with the
 *   same payload replays the stored receipt, while reusing the key with a
 *   different payload hits the same `commandId` and is rejected as
 *   `CommandIdReused` (answered `409 IdempotencyKeyReused`).
 * - `idOf(kind)`, the id of what the request creates: drawn from the key,
 *   so the same key with another request names the same thing, which the
 *   model refuses as existing (answered `IdempotencyKeyReused`). Without a
 *   key, a fresh id each time.
 *
 * A request that acts on something that exists (an edit gives a post its
 * targets) names it in `within`, and the ids it draws are that thing's own:
 * one key on requests about two posts never gives both the same target,
 * whose run of `SendTarget`, keyed by its id, would go once for one of
 * them only.
 */
export const idempotency = <T>(
  workspaceId: string,
  operation: string,
  key: string | undefined,
  _request: T,
  within?: string,
): Effect.Effect<{
  readonly commandId: string | undefined;
  readonly idOf: (kind: string) => Effect.Effect<string>;
}> => {
  let digestEffect: Effect.Effect<string | undefined>;
  if (key === undefined) {
    digestEffect = Effect.undefined;
  } else if (within === undefined) {
    digestEffect = digest(workspaceId, operation, key);
  } else {
    digestEffect = digest(workspaceId, operation, within, key);
  }
  return Effect.map(digestEffect, (commandDigest) => ({
    commandId: commandDigest === undefined ? undefined : `api-${commandDigest}`,
    idOf: (kind) =>
      key === undefined
        ? randomUuid
        : Effect.map(
            within === undefined
              ? digest(workspaceId, operation, kind, key)
              : digest(workspaceId, operation, within, kind, key),
            uuidOf,
          ),
  }));
};

/** A UUID-shaped id from a digest's first 32 hex digits. */
const uuidOf = (hex: string): string =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;

/**
 * Decodes what a request sent with a model's own schema, where the contract
 * keeps it loose (a time zone): a value the model refuses is the contract's
 * `InvalidRequest`, with its place under `body`. A platform's options already
 * decode with the model's own union in the contract; decoding them again here
 * changes nothing and gives the handler the model's type.
 */
export const decodeWith =
  <S extends Schema.Top>(schema: S, path: ReadonlyArray<string | number> = ["body"]) =>
  <T>(value: T): Effect.Effect<S["Type"], InvalidRequest, S["DecodingServices"]> =>
    Schema.decodeUnknownEffect(schema)(value).pipe(
      Effect.mapError((error) => {
        const issues = issuesOf(error, path);
        const first = issues[0];
        return InvalidRequest.make({
          issues,
          ...(first === undefined ? {} : { field: first.path.join(".") }),
        });
      }),
    );

const formatter = SchemaIssue.makeFormatterStandardSchemaV1();

/** A schema error's issues, each with its place from `path` down, 20 at most. */
export const issuesOf = (error: Schema.SchemaError, path: ReadonlyArray<string | number>) =>
  formatter(error.issue)
    .issues.slice(0, 20)
    .map((issue) => ({
      message: issue.message,
      path: [
        ...path,
        ...(issue.path ?? []).map((segment) => {
          const key: PropertyKey =
            Predicate.isObjectKeyword(segment) && "key" in segment ? segment.key : segment;
          return Predicate.isNumber(key) ? key : String(key);
        }),
      ],
    }));
