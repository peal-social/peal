import { surfaceHeader } from "peal-domain-shared/Audit.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Effect from "effect/Effect";
import * as HttpApiError from "effect/http-api/HttpApiError";
import * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import { Authenticator } from "../Auth/Authenticator.ts";
import { Forbidden, InvalidDateRange, ShortLinkNotFound, Unauthenticated } from "peal-contract/Errors";

/**
 * The models' rejections and middleware errors, as the contract writes
 * them, for `Effect.catchTags`. An RpcClientError or a ConsistencyTimeout is
 * the server's fault, as a database error is today: a defect.
 */
export const Unauthorized = () => Effect.fail(new Unauthenticated({ code: "unauthenticated" }));
/**
 * A workspace the request names that does not exist, or that the caller is
 * not in: the same answer for both. The contract has no 404 for it yet, so
 * it is the contract's `wrongWorkspace`.
 */
export const WorkspaceNotFound = () => Effect.fail(new Forbidden({ code: "forbidden", reason: "wrongWorkspace" }));
/** The workspace requires two-step verification the caller's account lacks; said in the message. */
export const SecondStepRequired = () =>
  Effect.fail(
    new Forbidden({
      code: "second_step_required",
      message: "This workspace requires two-step verification: turn it on for your account, then sign in again.",
    }),
  );
export const MissingPermission = ({ permission }: { readonly permission: string }) =>
  Effect.fail(new Forbidden({ code: "forbidden", reason: "missingPermission", permission }));
export const InvalidClickRange = ({ maxDays }: { readonly maxDays: number }) =>
  Effect.fail(
    new InvalidDateRange({
      code: "invalid_date_range",
      message: `The range of days ends before it starts, or spans more than ${maxDays} days.`,
    }),
  );
export const InvalidCursor = () => Effect.fail(new HttpApiError.BadRequest());
export const NotFound = () => Effect.fail(new ShortLinkNotFound({ code: "short_link_not_found" }));
export const RpcClientError = (error: unknown) => Effect.die(error);
export const ConsistencyTimeout = (error: unknown) => Effect.die(error);

/**
 * The workspace a request acts in: its `Peal-Workspace` header, else the
 * credential's own (an API key's). No credential Peal accepts is a 401
 * before anything else, as the contract's Authentication middleware
 * answers. The model's own session judges the call again.
 */
export const workspaceOf = Effect.fn(function* (headers: Headers.Headers, asked: string | undefined) {
  const authenticator = yield* Authenticator;
  const actor = yield* authenticator
    .authenticate(headers, { write: false })
    .pipe(Effect.catchTags({ Unauthorized, WorkspaceNotFound, SecondStepRequired }));
  const workspaceId = Option.fromUndefinedOr(asked).pipe(
    Option.orElse(() => (actor._tag === "Member" ? Option.some(actor.workspaceId) : Option.none())),
  );
  if (Option.isNone(workspaceId)) return yield* new Forbidden({ code: "forbidden", reason: "wrongWorkspace" });
  return WorkspaceId.make(workspaceId.value);
});

/**
 * The headers a call into a model carries from an entry route: the
 * request's, with the surface set to the route's own. Whatever a client sent
 * in that header is replaced, so a caller cannot choose what the audit log
 * says.
 */
export const atSurface = (surface: "api" | "rpc" | "mcp", headers: Headers.Headers): Headers.Headers =>
  Headers.set(headers, surfaceHeader, surface);
