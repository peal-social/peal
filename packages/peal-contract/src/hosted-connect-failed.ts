import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export const HostedConnectFailureSchema = Schema.Literals([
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
  "linkExpired",
  "linkCompleted",
  "linkRevoked",
  "tooManyAttempts",
  "planLimit",
  "channelGone",
  "platformUnreachable",
  "platformNotOffered",
]).annotate({
  description:
    "Why a hosted connect page connected nothing: one of the reasons of `ConnectFailureReason`, as when a member connects an account themselves, or one of a link's own. `linkExpired`, `linkCompleted`, `linkRevoked`: the link is over. `tooManyAttempts`: its sign-in was started as many times as a link allows. `planLimit`: the workspace's plan has no room for one more channel. `channelGone`: the channel it was to reconnect was disconnected. `platformUnreachable`: the platform did not answer for now. `platformNotOffered`: the link does not connect this platform, or connected it already.",
  identifier: "HostedConnectFailure",
});

export type HostedConnectFailure = typeof HostedConnectFailureSchema.Type;

export class HostedConnectFailed extends Schema.TaggedError<HostedConnectFailed>()(
  "HostedConnectFailed",
  {
    ...errorEnvelope,
    reason: HostedConnectFailureSchema.annotateKey({
      description: "Why nothing was connected.",
    }),
    returnTo: Schema.NullOr(Schema.String).annotateKey({
      description:
        "Where the page may send the browser back; null when the link has no return address.",
    }),
  },
  {
    description:
      "Nothing was connected; `reason` says why. A link that is not over can be tried again.",
    httpApiStatus: 422,
  }
) {}
