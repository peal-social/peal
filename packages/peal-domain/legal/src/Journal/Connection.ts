import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * How the connection signed in: the kinds of `Credential` the session
 * accepts (`Agent`: the web app's agent, acting in the person's session for
 * one of their conversations). Persisted names: add, never rename.
 */
export const SignedInWith = Schema.Literals(["Session", "ApiKey", "OAuth", "PartnerKey", "Agent"]);
export type SignedInWith = typeof SignedInWith.Type;

/**
 * One connection that created, changed or deleted content (décret
 * n° 2021-1362, art. 5): one request a command of a content model answered
 * without refusing it. Never what it carried.
 */
export const Connection = Schema.Struct({
  /** The request's id, so a request journaled twice is kept once. */
  id: Schema.NonEmptyString,
  at: Schema.DateTimeUtc,
  /** The address it came from, in full (IPv6 too), when the server could tell. */
  address: Schema.NullOr(Schema.String),
  /** The protocol it reached Peal over: `https`, or `http` on a local server. */
  protocol: Schema.Literals(["https", "http"]),
  signedInWith: SignedInWith,
  /** The API or partner key it signed in with. */
  keyId: Schema.NullOr(Schema.String),
  /** The person behind it; null for a key, which belongs to its workspace. */
  userId: Schema.NullOr(UserId),
  /** The staff member acting as that person, when one was. */
  impersonatedBy: Schema.NullOr(UserId),
  /** The workspace the content is in. */
  workspaceId: Schema.NullOr(WorkspaceId),
});
export type Connection = typeof Connection.Type;
