import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export const ConnectFailureReasonSchema = Schema.Literals([
  "platformNotSupported",
  "notConfigured",
  "invalidInstance",
  "instanceNotAllowed",
  "invalidHandle",
  "invalidState",
  "denied",
  "authorizationFailed",
  "accountMismatch",
  "noAccounts",
]).annotate({
  description:
    "Why connecting an account did not go through. `platformNotSupported`: this server has no way to connect the platform. `notConfigured`: the server lacks a setting the platform needs, such as the token keyring or the Bluesky client keys. `invalidInstance`: the instance is not the address of a server. `instanceNotAllowed`: the instance is not reachable over HTTPS on a public address, so Peal refuses to call it. `invalidHandle`: the handle or DID names no account. `invalidState`: the connection is unknown, expired, already completed, or was started by someone else; start again. `denied`: the account's owner refused on the platform. `authorizationFailed`: the platform refused to hand over the account. `accountMismatch`: reconnecting signed in to another account than the channel's. `noAccounts`: the sign-in reached no account Peal can post to, such as a Facebook user who manages no Page, or whose Pages have no Instagram professional account linked to them.",
  identifier: "ConnectFailureReason",
});

export type ConnectFailureReason = typeof ConnectFailureReasonSchema.Type;

export class ConnectFailed extends Schema.TaggedError<ConnectFailed>()(
  "ConnectFailed",
  {
    ...errorEnvelope,
    reason: ConnectFailureReasonSchema.annotateKey({
      description: "Why the account was not connected.",
    }),
  },
  {
    description:
      "The account was not connected; `reason` says why. Nothing was saved.",
    httpApiStatus: 422,
  }
) {}
