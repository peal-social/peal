import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";
import { CurrentActor } from "./CurrentActor.context.ts";
import { SecondStepRequired } from "./SecondStepRequired.rejection.ts";
import { WorkspaceNotFound } from "./WorkspaceNotFound.rejection.ts";

/**
 * The header a request names the workspace it acts in with. The workspace
 * never comes from the path: this header, else the credential's own (an API
 * key belongs to one workspace).
 */
export const workspaceHeader = "peal-workspace";

/** The request carries no session Peal accepts. */
export class Unauthorized extends Schema.TaggedError<
  Unauthorized,
  { readonly brand: unique symbol }
>()("Unauthorized", {}, { httpApiStatus: 401, description: "The request carries no session." }) {}

/**
 * Authenticates a request and provides who makes it as the
 * {@link CurrentActor}. Authorization is each command's `decide`, each
 * view's `validate` and each query's handler. The server implements it over
 * Better Auth: a bearer credential (an API key) first, never falling back to
 * the cookie when one is presented; else the session cookie, read fresh and
 * from a trusted origin for a command. A workspace the request names that
 * does not exist, or that the caller is not a member of, fails with
 * WorkspaceNotFound either way; a member whose account lacks the second
 * step the workspace requires fails with SecondStepRequired. Code that has already authenticated
 * its caller provides a Layer of its own that trusts it, as
 * `clientInProcess` documents.
 */
export class Session extends RpcMiddleware.Service<Session, { provides: CurrentActor }>()(
  "Peal/Session",
  { error: Schema.Union([Unauthorized, WorkspaceNotFound, SecondStepRequired]) },
) {}
