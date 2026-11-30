import * as Schema from "effect/Schema";
import { UserId } from "./User.id.ts";

/**
 * How a person signed in to make a request: the authentication kind the
 * `Session` middleware accepted. A model reads it when a rule depends on how
 * the caller came, never to authenticate them again.
 *
 * - `Session`: a browser's session cookie. `impersonatedBy` is the staff
 *   member acting as the person; `secondFactor` whether the account has
 *   two-step verification on.
 * - `ApiKey`: one of the workspace's API keys, acting for the member who
 *   made it, within what that member may still do.
 * - `OAuth`: an access token an application holds (the command line, an MCP
 *   client), named by its client id.
 * - `PartnerKey`: a partner account's key, in a workspace the partner owns.
 * - `Agent`: the web app's agent, in the session of one of the person's
 *   conversations (`conversationId`), acting as them with what their role
 *   holds now, never in person: what only the person decides (approving a
 *   change the agent asked for) refuses it.
 */
export const Credential = Schema.Union([
  Schema.TaggedStruct("Session", {
    impersonatedBy: Schema.optionalKey(UserId),
    secondFactor: Schema.Boolean,
  }),
  Schema.TaggedStruct("ApiKey", { keyId: Schema.String }),
  Schema.TaggedStruct("OAuth", { clientId: Schema.String }),
  Schema.TaggedStruct("PartnerKey", { keyId: Schema.String, partnerId: Schema.String }),
  Schema.TaggedStruct("Agent", { conversationId: Schema.String }),
]);
export type Credential = typeof Credential.Type;

/** The authentication kinds an actor can come from. */
export type CredentialKind = Credential["_tag"];

/**
 * Whether the credential is the person themself in their own session: a
 * session cookie, not staff acting as them. What only a person decides (a
 * workspace's security, an ad account's authorization) needs this.
 */
export const isInPerson = (credential: Credential | undefined): boolean =>
  credential?._tag === "Session" && credential.impersonatedBy === undefined;
