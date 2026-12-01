import { Cause, Exit, Option, Schema } from "effect";

// Why a channel action failed, as the channels page's catalogue words it
// (`ChannelsPage.errors`): the social accounts model's refusals, the
// connect routes' (a platform's, the server's, `RouteRefused` with the
// route's kind), and the session's, by their tag and, for a platform's
// refusal of a sign-in, its reason.

/** The message explaining why a channel action failed. */
export type ChannelErrorKey =
  | "accountMismatch"
  | "appPasswordRefused"
  | "authorizationFailed"
  | "connectLimited"
  | "denied"
  | "forbidden"
  | "instanceNotAllowed"
  | "invalidInstance"
  | "invalidState"
  | "noAccounts"
  | "notConfigured"
  | "notFound"
  | "planLimit"
  | "platformNotSupported"
  | "unknown"
  | "unreachable"
  | "xPaymentMethod";

const SignInReasonSchema = Schema.Literals([
  "credentialsRefused",
  "denied",
  "failed",
  "invalidServer",
  "serverNotAllowed",
]);

// A platform's refusal of a sign-in, by its reason.
const signInRefusals = {
  credentialsRefused: "appPasswordRefused",
  denied: "denied",
  failed: "authorizationFailed",
  invalidServer: "invalidInstance",
  serverNotAllowed: "instanceNotAllowed",
} as const satisfies Record<typeof SignInReasonSchema.Type, ChannelErrorKey>;

const RefusalTagSchema = Schema.Literals([
  "AccountNotFound",
  "ConnectLimited",
  "InvalidConnectState",
  "LimitReached",
  "MissingPermission",
  "NotConnectable",
  "NotOffered",
  "NotSupported",
  "PaymentRequired",
  "PersonRequired",
  "PlatformUnavailable",
  "RateLimited",
  "ReconnectMismatch",
  "SecondStepRequired",
  "Unavailable",
]);

// Every other refusal, by its tag.
const refusals = {
  AccountNotFound: "notFound",
  ConnectLimited: "connectLimited",
  InvalidConnectState: "invalidState",
  LimitReached: "planLimit",
  MissingPermission: "forbidden",
  NotConnectable: "notConfigured",
  NotOffered: "invalidState",
  NotSupported: "platformNotSupported",
  PaymentRequired: "xPaymentMethod",
  PersonRequired: "forbidden",
  PlatformUnavailable: "unreachable",
  RateLimited: "unreachable",
  ReconnectMismatch: "accountMismatch",
  SecondStepRequired: "forbidden",
  Unavailable: "unreachable",
} as const satisfies Record<typeof RefusalTagSchema.Type, ChannelErrorKey>;

const decodeReason = Schema.decodeUnknownOption(SignInReasonSchema);

const decodeTag = Schema.decodeUnknownOption(RefusalTagSchema);

/** The words for a refusal of this kind, with the reason a sign-in's refusal carries. */
export const channelErrorOf = (
  kind: string,
  reason?: string
): ChannelErrorKey =>
  kind === "SignInRefused"
    ? Option.match(decodeReason(reason), {
        onNone: () => "authorizationFailed",
        onSome: (known) => signInRefusals[known],
      })
    : Option.match(decodeTag(kind), {
        onNone: () => "unknown",
        onSome: (known) => refusals[known],
      });

const FailureSchema = Schema.Struct({
  _tag: Schema.String,
  /** A connect route's refusal names its kind apart from its own tag. */
  kind: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
});

const decodeFailure = Schema.decodeUnknownOption(FailureSchema);

/** The message key for what a call ended with, or none if it worked. */
export const failureOf = <A, E>(
  exit: Exit.Exit<A, E>
): Option.Option<ChannelErrorKey> =>
  Exit.isFailure(exit)
    ? Option.some(
        Cause.findErrorOption(exit.cause).pipe(
          Option.flatMap(decodeFailure),
          Option.match({
            onNone: (): ChannelErrorKey => "unknown",
            onSome: ({ _tag, kind, reason }) =>
              channelErrorOf(kind ?? _tag, reason),
          })
        )
      )
    : Option.none();
