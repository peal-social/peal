import type { PealApi, pealMcpExpose } from "@peal/domain";
import type { ApiErrorCode } from "@peal/shared/Errors";
import type * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";

export interface McpErrorHint {
  readonly code: ApiErrorCode;
  readonly hint: string;
  readonly isError: true;
  readonly retryable: boolean;
}

type AdviceByCode = { readonly [Code in ApiErrorCode]?: string };

const adviceByCode: AdviceByCode = {
  FORBIDDEN_SCOPE: "Tell the user why. The same call gets the same answer.",
  HUMAN_SESSION_REQUIRED:
    "Ask a person to approve it in the Peal app instead of trying again over MCP.",
  RATE_LIMITED: "Wait for the time in Retry-After, then try again.",
  UNAUTHORIZED: "Ask the user to connect Peal again.",
};

const retryableCodes: ReadonlySet<ApiErrorCode> = new Set(["RATE_LIMITED", "UPSTREAM_UNAVAILABLE"]);

/** What an agent can do about an error, so it neither guesses nor retries what only a person may do. */
export const formatMcpErrorHint = (code: ApiErrorCode, message: string): McpErrorHint => {
  const advice = adviceByCode[code];

  return {
    code,
    hint: advice === undefined ? message : `${message} ${advice}`,
    isError: true,
    retryable: retryableCodes.has(code),
  };
};

type McpToolId = (typeof pealMcpExpose)[number];
type PealClient = Effect.Success<typeof PealApi.clientInProcess>;
type CommandFailure = Effect.Error<ReturnType<PealClient[Exclude<McpToolId, `${string}.get`>]>>;
type McpViewOf<Id> = Id extends `${infer View}.get` ? View : never;
type ReadFailure = Effect.Error<ReturnType<PealClient[McpViewOf<McpToolId>]["get"]>>;

type EncodedFailure<Failure> = Failure extends unknown
  ? Omit<Failure, typeof Symbol.iterator>
  : never;

/** `RpcClientError` isn't one of them: the tools call Peal in process, and declare no such failure. */
type ToolFailure = EncodedFailure<
  Exclude<CommandFailure | ReadFailure, { readonly _tag: "RpcClientError" }>
>;

type FailureHints = {
  readonly [Tag in ToolFailure["_tag"]]: (
    failure: Extract<ToolFailure, { readonly _tag: Tag }>,
  ) => McpErrorHint;
};

const becauseOf =
  (code: ApiErrorCode) =>
  ({ reason }: { readonly reason: string }) =>
    formatMcpErrorHint(code, reason);

const always = (code: ApiErrorCode, message: string) => () => formatMcpErrorHint(code, message);

const sharedFailureHints = {
  CommandIdReused: always(
    "IDEMPOTENCY_KEY_CONFLICT",
    "This commandId was used for a different change. Send this one with a new commandId.",
  ),
  EmptyPostParts: always("INVALID_REQUEST", "A post needs at least one part."),
  EmptyPostTargets: always("INVALID_REQUEST", "A post needs at least one target."),
  Forbidden: becauseOf("FORBIDDEN_SCOPE"),
  HumanSessionRequired: ({ action }) =>
    formatMcpErrorHint("HUMAN_SESSION_REQUIRED", `Peal doesn't let an agent ${action}.`),
  MediaAlreadyDeleted: always(
    "CONFLICT",
    "This file was deleted. Upload it again under a new mediaId.",
  ),
  MediaAlreadyExists: always(
    "CONFLICT",
    "This mediaId is taken. If you were trying again, the first call worked. Otherwise start a new upload.",
  ),
  MediaCheckUnavailable: becauseOf("UPSTREAM_UNAVAILABLE"),
  MediaFileMissing: becauseOf("INVALID_REQUEST"),
  MediaNotFound: always(
    "NOT_FOUND",
    "This workspace has no file with that mediaId. Reserve the upload first.",
  ),
  NotSignedIn: always("UNAUTHORIZED", "Peal doesn't know who is asking."),
  PostAlreadyExists: always(
    "CONFLICT",
    "This postId is taken. If you were trying again, the first call worked. Otherwise update that post, or pick a new postId.",
  ),
  PostCannotSchedule: always(
    "CONFLICT",
    "This post is being published, is published or was cancelled, or its delivery isn't confirmed. Read its status first.",
  ),
  PostContentChanged: becauseOf("CONFLICT"),
  PostNotEditable: always(
    "CONFLICT",
    "This post is being published, is published or was cancelled. Create a new one.",
  ),
  PostNotFound: always(
    "NOT_FOUND",
    "This workspace has no post with that postId. Read its posts to find the right one.",
  ),
  PostOptionNotSent: becauseOf("INVALID_REQUEST"),
  PostValidationFailed: becauseOf("INVALID_REQUEST"),
  ProposalAlreadyExists: always(
    "CONFLICT",
    "This proposalId is taken. If you were trying again, the first call worked. Otherwise pick a new proposalId.",
  ),
  ReviewBatchAlreadyExists: always(
    "CONFLICT",
    "This reviewBatchId is taken. If you were trying again, the first call worked. Its link is shown only once, so create another batch if you need one.",
  ),
  ReviewBatchEmpty: always("INVALID_REQUEST", "A review batch needs at least one post."),
  ShareLinkExpiryOutOfRange: becauseOf("INVALID_REQUEST"),
  SignInCheckUnavailable: becauseOf("UPSTREAM_UNAVAILABLE"),
  WorkspaceListFull: becauseOf("CONFLICT"),
  WorkspacePostsFull: becauseOf("CONFLICT"),
} satisfies Omit<FailureHints, "ConsistencyTimeout">;

const readFailureHints: FailureHints = {
  ...sharedFailureHints,
  ConsistencyTimeout: always(
    "UPSTREAM_UNAVAILABLE",
    "This list hasn't caught up with the latest changes. Read it again in a moment.",
  ),
};

const commandFailureHints: FailureHints = {
  ...sharedFailureHints,
  // The change is committed: only the wait for the views ran out.
  ConsistencyTimeout: () => ({
    ...formatMcpErrorHint(
      "UPSTREAM_UNAVAILABLE",
      "The change is saved, but the lists haven't caught up. Read them in a moment, and don't send the change again.",
    ),
    retryable: false,
  }),
};

const isToolFailure = (failure: unknown): failure is ToolFailure =>
  Predicate.hasProperty(failure, "_tag") &&
  Predicate.isString(failure._tag) &&
  Object.hasOwn(readFailureHints, failure._tag);

const addHint = (failure: ToolFailure, failureHints: FailureHints) => ({
  ...failure,
  ...Match.valueTags(failure, failureHints),
});

/** Encodes a tool's failure with an `McpErrorHint`, next to the failure's own fields. */
export const withErrorHints = <Failure extends Schema.Top>(
  failureSchema: Failure,
  kind: "Command" | "Read",
) => {
  const failureHints = kind === "Read" ? readFailureHints : commandFailureHints;

  return failureSchema.pipe(
    Schema.encodeTo(Schema.Unknown, {
      decode: SchemaGetter.passthrough({ strict: false }),
      encode: SchemaGetter.transform((failure) =>
        isToolFailure(failure) ? addHint(failure, failureHints) : failure,
      ),
    }),
  );
};
