import * as Schema from "effect/Schema";

/**
 * What every error of the API carries beside its own fields, so a client
 * handles any of them the same way:
 *
 * - `code`: the error's stable name for programs, in snake case
 *   (`post_not_found`). It never changes once published; `_tag` names the
 *   same error for typed clients.
 * - `message`: one or two sentences in English for the person reading a log
 *   or a terminal. Its wording may change: never parse it.
 * - `requestId`: the id of the request, as its `X-Request-Id` header gives
 *   it, to quote when asking for help.
 *
 * The server fills all three on every error it answers (`ErrorCatalogue.ts`
 * says what each code means); they are optional here so that a handler
 * builds an error with its own fields only. Since clients always receive
 * them, the OpenAPI document requires all three and gives `code` as its
 * literal (`ErrorDocument.ts`).
 */
export const errorEnvelope = {
  code: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  requestId: Schema.optionalKey(Schema.String),
};

// The errors any endpoint of a workspace answers.

/** No credentials, or none the server accepts. */
export class Unauthenticated extends Schema.TaggedError<
  Unauthenticated,
  { readonly brand: unique symbol }
>()(
  "Unauthenticated",
  { ...errorEnvelope },
  {
    httpApiStatus: 401,
    description:
      "Send an API key as a bearer token, or sign in: the request has no valid credentials.",
  },
) {}

/** The credentials are valid, but do not allow this. */
export class Forbidden extends Schema.TaggedError<Forbidden, { readonly brand: unique symbol }>()(
  "Forbidden",
  {
    ...errorEnvelope,
    /** The permission the caller lacks (`post:schedule`), when one is the reason. */
    permission: Schema.optionalKey(Schema.String),
    reason: Schema.optionalKey(
      Schema.Literals(["missingPermission", "secondStepRequired", "personRequired"]),
    ),
  },
  {
    httpApiStatus: 403,
    description:
      "The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.",
  },
) {}

/** The credential is not bound to a single workspace, and no `Peal-Workspace` header was sent. */
export class WorkspaceHeaderRequired extends Schema.TaggedError<
  WorkspaceHeaderRequired,
  { readonly brand: unique symbol }
>()(
  "WorkspaceHeaderRequired",
  { ...errorEnvelope },
  {
    httpApiStatus: 400,
    description:
      "This credential is not bound to a single workspace: send the `Peal-Workspace: <workspaceId>` header to choose which workspace the request acts in.",
  },
) {}

/** The workspace the request names does not exist, or the caller is not one of its members. */
export class WorkspaceNotFound extends Schema.TaggedError<
  WorkspaceNotFound,
  { readonly brand: unique symbol }
>()(
  "WorkspaceNotFound",
  { ...errorEnvelope },
  {
    httpApiStatus: 404,
    description:
      "No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.",
  },
) {}

/** How many problems an `InvalidRequest` lists at most. */
export const maxRequestIssues = 20;

/**
 * One thing wrong with a request: where, as a path from the part of the
 * request that holds it (`path`, `query`, `headers` or `body`) down to the
 * value, and what was expected there.
 */
export const RequestIssueSchema = Schema.Struct({
  message: Schema.String,
  path: Schema.Array(Schema.Union([Schema.String, Schema.Finite])),
}).annotate({ identifier: "RequestIssue" });
export type RequestIssue = typeof RequestIssueSchema.Type;

/** The request does not match what the endpoint takes. Nothing was done. */
export class InvalidRequest extends Schema.TaggedError<
  InvalidRequest,
  { readonly brand: unique symbol }
>()(
  "InvalidRequest",
  {
    ...errorEnvelope,
    /** The first problem's place, dotted (`body.targets.0.socialAccountId`). */
    field: Schema.optionalKey(Schema.String),
    issues: Schema.Array(RequestIssueSchema),
  },
  {
    httpApiStatus: 400,
    description:
      "The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.",
  },
) {}

/** A cursor that no page of this list gave. */
export class InvalidCursor extends Schema.TaggedError<
  InvalidCursor,
  { readonly brand: unique symbol }
>()(
  "InvalidCursor",
  { ...errorEnvelope },
  {
    httpApiStatus: 400,
    description: "The cursor is not one this list gave. Start again from the first page.",
  },
) {}

/** The idempotency key came first with another request. */
export class IdempotencyKeyReused extends Schema.TaggedError<
  IdempotencyKeyReused,
  { readonly brand: unique symbol }
>()(
  "IdempotencyKeyReused",
  { ...errorEnvelope },
  {
    httpApiStatus: 409,
    description:
      "This `Idempotency-Key` was already used with a different request payload; nothing was applied. Send the exact same payload under this key, or generate a new `Idempotency-Key` for a different request.",
  },
) {}

/** What the document says of {@link IdempotencyKeyInUse}, where an operation may answer it. */
export const idempotencyKeyInUseDescription =
  "A request with this `Idempotency-Key` and the same payload is still running, or was cut off less than a minute ago, and nothing was done for this one. Send it again under the same key after `retryAfterSeconds` (the `Retry-After` header says the same): once the first one is answered, you get its answer, and a minute after a cut-off it runs as new.";

/** A request under this idempotency key is still running. Nothing was done for this one. */
export class IdempotencyKeyInUse extends Schema.TaggedError<
  IdempotencyKeyInUse,
  { readonly brand: unique symbol }
>()(
  "IdempotencyKeyInUse",
  {
    ...errorEnvelope,
    /** Seconds to wait before sending the request again, as `Retry-After` says too. */
    retryAfterSeconds: Schema.optionalKey(Schema.Int),
  },
  {
    httpApiStatus: 409,
    description: idempotencyKeyInUseDescription,
  },
) {}

/** The caller sent more requests in the last minute than it may. Nothing was done. */
export class RateLimited extends Schema.TaggedError<
  RateLimited,
  { readonly brand: unique symbol }
>()(
  "RateLimited",
  {
    ...errorEnvelope,
    /** How many requests a minute the caller may send. */
    limit: Schema.optionalKey(Schema.Int),
    /** Seconds until the next minute starts, as `Retry-After` says too. */
    retryAfterSeconds: Schema.optionalKey(Schema.Int),
  },
  {
    httpApiStatus: 429,
    description:
      "Rate limit exceeded for this credential; nothing was done. Wait `retryAfterSeconds` seconds (matching the `Retry-After` header) before retrying, reusing the same `Idempotency-Key` for mutating requests. Check `RateLimit-Limit`, `RateLimit-Remaining`, and `RateLimit-Reset` headers on responses.",
  },
) {}

// Short links and audit logs.

export class InvalidDateRange extends Schema.TaggedError<
  InvalidDateRange,
  { readonly brand: unique symbol }
>()(
  "InvalidDateRange",
  { ...errorEnvelope },
  {
    httpApiStatus: 400,
    description:
      "The range of days ends before it starts, or spans more days than the endpoint counts.",
  },
) {}

export class ShortLinkNotFound extends Schema.TaggedError<
  ShortLinkNotFound,
  { readonly brand: unique symbol }
>()(
  "ShortLinkNotFound",
  { ...errorEnvelope },
  { httpApiStatus: 404, description: "The workspace has no short link with this code." },
) {}

// Social accounts and connect links.

export class SocialAccountNotFound extends Schema.TaggedError<
  SocialAccountNotFound,
  { readonly brand: unique symbol }
>()(
  "SocialAccountNotFound",
  { ...errorEnvelope, socialAccountId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No social account of the workspace has this id." },
) {}

export class ConnectLinkNotFound extends Schema.TaggedError<
  ConnectLinkNotFound,
  { readonly brand: unique symbol }
>()(
  "ConnectLinkNotFound",
  { ...errorEnvelope },
  { httpApiStatus: 404, description: "No connect link of the workspace has this id." },
) {}

export class TooManyConnectLinks extends Schema.TaggedError<
  TooManyConnectLinks,
  { readonly brand: unique symbol }
>()(
  "TooManyConnectLinks",
  { ...errorEnvelope, maximum: Schema.optionalKey(Schema.Int) },
  {
    httpApiStatus: 409,
    description: "The workspace has as many connect links waiting as it may: revoke one first.",
  },
) {}

export class PlatformNotSupported extends Schema.TaggedError<
  PlatformNotSupported,
  { readonly brand: unique symbol }
>()(
  "PlatformNotSupported",
  { ...errorEnvelope, platform: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 400, description: "Connect links do not connect this platform." },
) {}

// Media.

export class MediaNotFound extends Schema.TaggedError<
  MediaNotFound,
  { readonly brand: unique symbol }
>()(
  "MediaNotFound",
  { ...errorEnvelope, mediaId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No file of the workspace has this id." },
) {}

export class UnsupportedMediaType extends Schema.TaggedError<
  UnsupportedMediaType,
  { readonly brand: unique symbol }
>()(
  "UnsupportedMediaType",
  { ...errorEnvelope, contentType: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 415, description: "Peal does not store files of this content type." },
) {}

export class MediaTooLarge extends Schema.TaggedError<
  MediaTooLarge,
  { readonly brand: unique symbol }
>()(
  "MediaTooLarge",
  {
    ...errorEnvelope,
    byteSize: Schema.optionalKey(Schema.Int),
    kind: Schema.optionalKey(Schema.String),
    maxByteSize: Schema.optionalKey(Schema.Int),
  },
  {
    httpApiStatus: 413,
    description: "The file is larger than Peal stores for its kind (`maxByteSize`).",
  },
) {}

export class AltTextTooLong extends Schema.TaggedError<
  AltTextTooLong,
  { readonly brand: unique symbol }
>()(
  "AltTextTooLong",
  {
    ...errorEnvelope,
    length: Schema.optionalKey(Schema.Int),
    maxLength: Schema.optionalKey(Schema.Int),
  },
  { httpApiStatus: 400, description: "The description is longer than Peal keeps." },
) {}

export class StorageFull extends Schema.TaggedError<
  StorageFull,
  { readonly brand: unique symbol }
>()(
  "StorageFull",
  {
    ...errorEnvelope,
    allowance: Schema.optionalKey(Schema.Int),
    used: Schema.optionalKey(Schema.Int),
    requested: Schema.optionalKey(Schema.Int),
  },
  {
    httpApiStatus: 402,
    description:
      "The workspace's storage has no room for this file: delete files, or move to a larger plan.",
  },
) {}

export class UploadExpired extends Schema.TaggedError<
  UploadExpired,
  { readonly brand: unique symbol }
>()(
  "UploadExpired",
  { ...errorEnvelope },
  {
    httpApiStatus: 410,
    description: "The upload was not finished in time. Create the file again.",
  },
) {}

export class MediaRejected extends Schema.TaggedError<
  MediaRejected,
  { readonly brand: unique symbol }
>()(
  "MediaRejected",
  {
    ...errorEnvelope,
    reason: Schema.optionalKey(Schema.Literals(["sizeMismatch", "typeMismatch"])),
  },
  {
    httpApiStatus: 422,
    description: "The stored file was not the one declared (`reason`), and was deleted.",
  },
) {}

export class UploadNotPending extends Schema.TaggedError<
  UploadNotPending,
  { readonly brand: unique symbol }
>()(
  "UploadNotPending",
  { ...errorEnvelope, status: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 409, description: "The file is not waiting for its bytes (`status`)." },
) {}

export class PartsNotOpen extends Schema.TaggedError<
  PartsNotOpen,
  { readonly brand: unique symbol }
>()(
  "PartsNotOpen",
  { ...errorEnvelope },
  {
    httpApiStatus: 409,
    description: "The file's parts cannot be signed yet. Ask again in a moment.",
  },
) {}

export class MediaInUse extends Schema.TaggedError<MediaInUse, { readonly brand: unique symbol }>()(
  "MediaInUse",
  { ...errorEnvelope },
  {
    httpApiStatus: 409,
    description:
      "A post or an article on its way shows this file: it cannot be deleted until it went out or was taken off.",
  },
) {}

// Posts.

export class PostNotFound extends Schema.TaggedError<
  PostNotFound,
  { readonly brand: unique symbol }
>()(
  "PostNotFound",
  { ...errorEnvelope, postId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No post of the workspace has this id." },
) {}

export class TargetNotFound extends Schema.TaggedError<
  TargetNotFound,
  { readonly brand: unique symbol }
>()(
  "TargetNotFound",
  { ...errorEnvelope, targetId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "The post has no target with this id." },
) {}

export class InvalidTransition extends Schema.TaggedError<
  InvalidTransition,
  { readonly brand: unique symbol }
>()(
  "InvalidTransition",
  {
    ...errorEnvelope,
    status: Schema.optionalKey(Schema.String),
    action: Schema.optionalKey(Schema.String),
  },
  {
    httpApiStatus: 409,
    description: "Where the post stands (`status`) does not allow this (`action`).",
  },
) {}

export class DuplicateSocialAccount extends Schema.TaggedError<
  DuplicateSocialAccount,
  { readonly brand: unique symbol }
>()(
  "DuplicateSocialAccount",
  { ...errorEnvelope },
  {
    httpApiStatus: 400,
    description: "The post names a social account, or a target id, more than once.",
  },
) {}

export class ContentRejected extends Schema.TaggedError<
  ContentRejected,
  { readonly brand: unique symbol }
>()(
  "ContentRejected",
  {
    ...errorEnvelope,
    violations: Schema.Record(Schema.String, Schema.Unknown).pipe(Schema.Array, Schema.optionalKey),
  },
  {
    httpApiStatus: 422,
    description:
      "Post content violates one or more target platform rules: inspect `violations` (each entry names the rule, part, and social account) and adjust the post before retrying.",
  },
) {}

export class ScheduleInPast extends Schema.TaggedError<
  ScheduleInPast,
  { readonly brand: unique symbol }
>()(
  "ScheduleInPast",
  {
    ...errorEnvelope,
    at: Schema.optionalKey(Schema.DateTimeUtc),
    now: Schema.optionalKey(Schema.DateTimeUtc),
  },
  { httpApiStatus: 422, description: "The time asked for passed more than a minute ago." },
) {}

export class SlotTaken extends Schema.TaggedError<SlotTaken, { readonly brand: unique symbol }>()(
  "SlotTaken",
  { ...errorEnvelope },
  {
    httpApiStatus: 409,
    description: "Another post holds this time of the queue. Pick another time.",
  },
) {}

export class SlotNeedsTime extends Schema.TaggedError<
  SlotNeedsTime,
  { readonly brand: unique symbol }
>()(
  "SlotNeedsTime",
  { ...errorEnvelope },
  {
    httpApiStatus: 422,
    description:
      "A queue's slot is a time: give one, not now. Only a queue has a next free time: name one or set a workspace default queue.",
  },
) {}

export class QueueNotFound extends Schema.TaggedError<
  QueueNotFound,
  { readonly brand: unique symbol }
>()(
  "QueueNotFound",
  { ...errorEnvelope, queueId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No queue of the workspace has this id." },
) {}

export class QueueHasNoRoom extends Schema.TaggedError<
  QueueHasNoRoom,
  { readonly brand: unique symbol }
>()(
  "QueueHasNoRoom",
  { ...errorEnvelope, reason: Schema.optionalKey(Schema.Literals(["noSlots", "full"])) },
  {
    httpApiStatus: 409,
    description: "The queue has no free time within a year: it has no times, or every one is held.",
  },
) {}

export class PlanLimitReached extends Schema.TaggedError<
  PlanLimitReached,
  { readonly brand: unique symbol }
>()(
  "PlanLimitReached",
  {
    ...errorEnvelope,
    month: Schema.optionalKey(Schema.String),
    reason: Schema.optionalKey(Schema.Literals(["monthFull", "overPlan"])),
  },
  {
    httpApiStatus: 402,
    description:
      "The workspace's plan has no room for this post: its month's posts are used up (`monthFull`), or it holds more social accounts or members than it pays for (`overPlan`).",
  },
) {}

export class EmptyPart extends Schema.TaggedError<EmptyPart, { readonly brand: unique symbol }>()(
  "EmptyPart",
  { ...errorEnvelope, part: Schema.optionalKey(Schema.Int) },
  { httpApiStatus: 422, description: "A part of the post has neither text nor file." },
) {}

export class UnknownSocialAccounts extends Schema.TaggedError<
  UnknownSocialAccounts,
  { readonly brand: unique symbol }
>()(
  "UnknownSocialAccounts",
  { ...errorEnvelope, socialAccountIds: Schema.String.pipe(Schema.Array, Schema.optionalKey) },
  {
    httpApiStatus: 422,
    description:
      "The post names social accounts the workspace has not connected, or that take no posts.",
  },
) {}

export class UnknownMedia extends Schema.TaggedError<
  UnknownMedia,
  { readonly brand: unique symbol }
>()(
  "UnknownMedia",
  { ...errorEnvelope, mediaIds: Schema.String.pipe(Schema.Array, Schema.optionalKey) },
  {
    httpApiStatus: 422,
    description: "The post shows files that are not the workspace's, or not ready yet.",
  },
) {}

export class DuplicatePost extends Schema.TaggedError<
  DuplicatePost,
  { readonly brand: unique symbol }
>()(
  "DuplicatePost",
  {
    ...errorEnvelope,
    socialAccountId: Schema.optionalKey(Schema.String),
    postId: Schema.optionalKey(Schema.String),
  },
  {
    httpApiStatus: 409,
    description:
      "Another post (`postId`) already sends the same content to this social account within 23 hours. Retry with `allowDuplicate: true` in the request body to publish it anyway.",
  },
) {}

export class CallInFlight extends Schema.TaggedError<
  CallInFlight,
  { readonly brand: unique symbol }
>()(
  "CallInFlight",
  { ...errorEnvelope },
  {
    httpApiStatus: 409,
    description: "A call to a platform is under way for this post. Try again in a moment.",
  },
) {}

export class LastTargetLeft extends Schema.TaggedError<
  LastTargetLeft,
  { readonly brand: unique symbol }
>()(
  "LastTargetLeft",
  { ...errorEnvelope },
  { httpApiStatus: 409, description: "The post would go out nowhere: cancel it instead." },
) {}

export class ApprovalChanged extends Schema.TaggedError<
  ApprovalChanged,
  { readonly brand: unique symbol }
>()(
  "ApprovalChanged",
  { ...errorEnvelope },
  {
    httpApiStatus: 409,
    description: "The post or its approval request changed since it was read. Read it again.",
  },
) {}

export class NotChangeable extends Schema.TaggedError<
  NotChangeable,
  { readonly brand: unique symbol }
>()(
  "NotChangeable",
  { ...errorEnvelope, reason: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "The live post cannot be changed on this social account now: `reason` says why.",
  },
) {}

export class TooManyTags extends Schema.TaggedError<
  TooManyTags,
  { readonly brand: unique symbol }
>()(
  "TooManyTags",
  { ...errorEnvelope, maximum: Schema.optionalKey(Schema.Int) },
  { httpApiStatus: 422, description: "A post has 10 tags at most, each once." },
) {}

// Queues, tags, signatures and social account sets.

export class TagNotFound extends Schema.TaggedError<
  TagNotFound,
  { readonly brand: unique symbol }
>()(
  "TagNotFound",
  { ...errorEnvelope, tagId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No tag of the workspace has this id." },
) {}

export class SignatureNotFound extends Schema.TaggedError<
  SignatureNotFound,
  { readonly brand: unique symbol }
>()(
  "SignatureNotFound",
  { ...errorEnvelope, signatureId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No signature of the workspace has this id." },
) {}

export class SocialAccountSetNotFound extends Schema.TaggedError<
  SocialAccountSetNotFound,
  { readonly brand: unique symbol }
>()(
  "SocialAccountSetNotFound",
  { ...errorEnvelope, socialAccountSetId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No social account set of the workspace has this id." },
) {}

export class NameInUse extends Schema.TaggedError<NameInUse, { readonly brand: unique symbol }>()(
  "NameInUse",
  { ...errorEnvelope, name: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "Another of the workspace's things of this kind has this name, whatever its case.",
  },
) {}

export class LimitReached extends Schema.TaggedError<
  LimitReached,
  { readonly brand: unique symbol }
>()(
  "LimitReached",
  {
    ...errorEnvelope,
    kind: Schema.optionalKey(Schema.String),
    maximum: Schema.optionalKey(Schema.Int),
  },
  {
    httpApiStatus: 409,
    description: "The workspace keeps as many of these as it may (`maximum`): remove one first.",
  },
) {}

export class OptionsWithoutSocialAccount extends Schema.TaggedError<
  OptionsWithoutSocialAccount,
  { readonly brand: unique symbol }
>()(
  "OptionsWithoutSocialAccount",
  { ...errorEnvelope, socialAccountId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 422,
    description: "The set gives options for a social account it does not hold.",
  },
) {}

// Webhooks.

export class WebhookNotFound extends Schema.TaggedError<
  WebhookNotFound,
  { readonly brand: unique symbol }
>()(
  "WebhookNotFound",
  { ...errorEnvelope, webhookId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No webhook endpoint of the workspace has this id." },
) {}

export class InvalidWebhookUrl extends Schema.TaggedError<
  InvalidWebhookUrl,
  { readonly brand: unique symbol }
>()(
  "InvalidWebhookUrl",
  {
    ...errorEnvelope,
    /** `malformed`: not a URL; `notHttps`: not HTTPS, or a port other than 443; `credentials`: a user name or a password; `tooLong`: over 2,048 characters. */
    problem: Schema.optionalKey(
      Schema.Literals(["malformed", "notHttps", "credentials", "tooLong"]),
    ),
  },
  {
    httpApiStatus: 422,
    description:
      "The address must be an HTTPS URL on the default port, without credentials, of 2,048 characters at most: `problem` says what is wrong.",
  },
) {}

export class WebhookUrlNotDeliverable extends Schema.TaggedError<
  WebhookUrlNotDeliverable,
  { readonly brand: unique symbol }
>()(
  "WebhookUrlNotDeliverable",
  {
    ...errorEnvelope,
    /** `notPublic`: the host is, or resolves to, an address that is not public; `unknownHost`: it does not resolve; `ownServer`: it is Peal itself. */
    reason: Schema.optionalKey(Schema.Literals(["notPublic", "unknownHost", "ownServer"])),
  },
  {
    httpApiStatus: 422,
    description:
      "Peal does not deliver to this address: it leads inside a private network, does not resolve, or is Peal itself (`reason`).",
  },
) {}

export class WebhookHeadersRefused extends Schema.TaggedError<
  WebhookHeadersRefused,
  { readonly brand: unique symbol }
>()(
  "WebhookHeadersRefused",
  { ...errorEnvelope },
  {
    httpApiStatus: 422,
    description:
      "Up to five headers, each named once with an HTTP token that Peal does not set itself; a header kept with a null value must be one the endpoint has.",
  },
) {}

export class WebhookHeaderValuesRequired extends Schema.TaggedError<
  WebhookHeaderValuesRequired,
  { readonly brand: unique symbol }
>()(
  "WebhookHeaderValuesRequired",
  { ...errorEnvelope },
  {
    httpApiStatus: 422,
    description:
      "Give every header again with its value, or `headers: []`. Either the address moves to another origin, or a value sent as null couldn't be kept. Nothing was changed.",
  },
) {}

export class WebhookNotEnabled extends Schema.TaggedError<
  WebhookNotEnabled,
  { readonly brand: unique symbol }
>()(
  "WebhookNotEnabled",
  { ...errorEnvelope, webhookId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 409, description: "The webhook endpoint is disabled: enable it first." },
) {}

export class WebhookAlreadyCreated extends Schema.TaggedError<
  WebhookAlreadyCreated,
  { readonly brand: unique symbol }
>()(
  "WebhookAlreadyCreated",
  { ...errorEnvelope, webhookId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description:
      "A webhook endpoint was created under this `Idempotency-Key` already (`webhookId`), and nothing was made. Its secret was shown in that first answer only: read the endpoint, and rotate its secret if that answer was lost.",
  },
) {}

export class TooManyWebhookTests extends Schema.TaggedError<
  TooManyWebhookTests,
  { readonly brand: unique symbol }
>()(
  "TooManyWebhookTests",
  { ...errorEnvelope, retryAfterSeconds: Schema.optionalKey(Schema.Int) },
  {
    httpApiStatus: 429,
    description:
      "The workspace sent all the test events and resends it may this hour. Try again after `retryAfterSeconds`.",
  },
) {}

/** The workspace a request acts in, by id: optional, as an API key acts in its own. */
export const workspaceHeaders = {
  "peal-workspace": Schema.optionalKey(
    Schema.String.annotate({
      description:
        "The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.",
    }),
  ),
};

/**
 * The headers of a request that changes something: the workspace, and the
 * key that makes a retry apply once.
 */
export const commandHeaders = {
  ...workspaceHeaders,
  "idempotency-key": Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)).annotate({
      description:
        "Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 24 hours of a success (2xx), the operation does not run again: the first answer comes back, status and body, with the header `Peal-Idempotent-Replay: true`, and only to the caller who sent it: the same member, through the same API key or app, with the same permissions. Any other caller's request runs. While the first request still runs, the same one is refused (`409 idempotency_key_in_use`, with `Retry-After`). An answer other than 2xx keeps nothing, so the same request then runs as new. After 24 hours the operation runs again: one that reads the key, such as creating or editing a post, still applies the change once within 30 days, and answers from what is there now. Reused within 30 days with a different request payload on the same operation, it is refused (`409 idempotency_key_reused`). The operations whose answer holds a secret, a value that works once or an address that expires run again rather than give their first answer back, and a few keep nothing for the key: their descriptions say so.",
    }),
  ),
};

/** The errors every endpoint of a workspace answers, beside its own. */
export const workspaceErrors = [
  Unauthenticated,
  Forbidden,
  WorkspaceHeaderRequired,
  WorkspaceNotFound,
] as const;

/** A file to import could not be fetched from its address: nothing was stored. */
export class ImportFailed extends Schema.TaggedError<
  ImportFailed,
  { readonly brand: unique symbol }
>()(
  "ImportFailed",
  {
    ...errorEnvelope,
    /** `refused`: an address Peal does not fetch (not public, not HTTPS); `unreachable`: no answer, or not 200; `tooLarge`: more bytes than its kind takes. */
    reason: Schema.Literals(["refused", "unreachable", "tooLarge"]),
  },
  {
    httpApiStatus: 422,
    description:
      "The file could not be fetched from its address: `reason` says why. Peal fetches public HTTPS addresses only, follows no redirect to a private one, and stops past the size the file's kind takes.",
  },
) {}

// Ads.

export class AdAccountNotFound extends Schema.TaggedError<
  AdAccountNotFound,
  { readonly brand: unique symbol }
>()(
  "AdAccountNotFound",
  { ...errorEnvelope, adAccountId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "The workspace has no connected ad account with this id." },
) {}

export class SpendingUnavailable extends Schema.TaggedError<
  SpendingUnavailable,
  { readonly brand: unique symbol }
>()(
  "SpendingUnavailable",
  { ...errorEnvelope, network: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description:
      "This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only.",
  },
) {}

export class CurrencyMismatch extends Schema.TaggedError<
  CurrencyMismatch,
  { readonly brand: unique symbol }
>()(
  "CurrencyMismatch",
  {
    ...errorEnvelope,
    /** The ad account's ISO 4217 currency code. */
    expected: Schema.optionalKey(Schema.String),
    /** The currency code sent in the request. */
    given: Schema.optionalKey(Schema.String),
  },
  {
    httpApiStatus: 422,
    description:
      "The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted.",
  },
) {}

export class CeilingEmpty extends Schema.TaggedError<
  CeilingEmpty,
  { readonly brand: unique symbol }
>()(
  "CeilingEmpty",
  { ...errorEnvelope },
  {
    httpApiStatus: 422,
    description:
      "The monthly spending ceiling must be greater than zero. To spend nothing, stop spending on the account.",
  },
) {}

export class HeldElsewhere extends Schema.TaggedError<
  HeldElsewhere,
  { readonly brand: unique symbol }
>()(
  "HeldElsewhere",
  { ...errorEnvelope },
  {
    httpApiStatus: 409,
    description:
      "Another workspace holds this ad account's spending at the network. Its owner must stop spending there first.",
  },
) {}

export class BoostsRunning extends Schema.TaggedError<
  BoostsRunning,
  { readonly brand: unique symbol }
>()(
  "BoostsRunning",
  { ...errorEnvelope },
  {
    httpApiStatus: 409,
    description:
      "A boost on this ad account is still running or may run: stop every running (and, for disconnection, paused) boost first.",
  },
) {}

export class BoostNotFound extends Schema.TaggedError<
  BoostNotFound,
  { readonly brand: unique symbol }
>()(
  "BoostNotFound",
  { ...errorEnvelope, boostId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No boost of the workspace has this id." },
) {}

export class InvalidBoost extends Schema.TaggedError<
  InvalidBoost,
  { readonly brand: unique symbol }
>()(
  "InvalidBoost",
  {
    ...errorEnvelope,
    /** Each broken rule, by name (`budgetEmpty`, `endsBeforeStart`, `runTooShort`, `runTooLong`, `startsTooFarAhead`, `ageRange`, `specialCategory`, `beneficiaryRequired`). */
    violations: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  },
  {
    httpApiStatus: 422,
    description:
      "The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed.",
  },
) {}

export class AccountUnusable extends Schema.TaggedError<
  AccountUnusable,
  { readonly brand: unique symbol }
>()(
  "AccountUnusable",
  {
    ...errorEnvelope,
    /** The ad account's current status at its network (`disabled`, `unsettled`, `pendingReview`, `closed`, etc.). */
    status: Schema.optionalKey(Schema.String),
  },
  {
    httpApiStatus: 409,
    description:
      "The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first.",
  },
) {}

export class SpendingOff extends Schema.TaggedError<
  SpendingOff,
  { readonly brand: unique symbol }
>()(
  "SpendingOff",
  { ...errorEnvelope },
  {
    httpApiStatus: 409,
    description:
      "No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first.",
  },
) {}

export class CeilingExceeded extends Schema.TaggedError<
  CeilingExceeded,
  { readonly brand: unique symbol }
>()(
  "CeilingExceeded",
  {
    ...errorEnvelope,
    /** The ad account's monthly spending ceiling, in minor units of its currency. */
    ceiling: Schema.optionalKey(Schema.Struct({ amount: Schema.Int, currency: Schema.String })),
    /** The calendar month (`YYYY-MM`) of the account's time zone where the ceiling would be exceeded. */
    month: Schema.optionalKey(Schema.String),
    /** What existing boosts already commit in `month`, in minor units. */
    committed: Schema.optionalKey(Schema.Int),
    /** What this boost asks to commit in `month`, in minor units. */
    requested: Schema.optionalKey(Schema.Int),
  },
  {
    httpApiStatus: 409,
    description:
      "The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks.",
  },
) {}

export class BoostExists extends Schema.TaggedError<
  BoostExists,
  { readonly brand: unique symbol }
>()(
  "BoostExists",
  { ...errorEnvelope, boostId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "This boost id already names another boost. Use a new boost id.",
  },
) {}

export class ManagedAdsLimitReached extends Schema.TaggedError<
  ManagedAdsLimitReached,
  { readonly brand: unique symbol }
>()(
  "ManagedAdsLimitReached",
  {
    ...errorEnvelope,
    /** Billing's reason why managed ads are paused this month (such as a missing payment method or plan allowance reached). */
    reason: Schema.optionalKey(Schema.String),
    /** When the monthly `managedAds` billing meter resets. */
    resetsAt: Schema.optionalKey(Schema.DateTimeUtc),
  },
  {
    httpApiStatus: 402,
    description:
      "The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.",
  },
) {}

export class PostNotPromotable extends Schema.TaggedError<
  PostNotPromotable,
  { readonly brand: unique symbol }
>()(
  "PostNotPromotable",
  {
    ...errorEnvelope,
    /** `notFound`: post or target not in workspace; `notPublished`: not live on its platform; `platform`: not Facebook or Instagram; `notFeedPost`: stories and reels cannot be boosted. */
    reason: Schema.optionalKey(
      Schema.Literals(["notFound", "notPublished", "platform", "notFeedPost"]),
    ),
  },
  {
    httpApiStatus: 422,
    description:
      "The post target cannot be boosted: `reason` says why (`notFound`, `notPublished`, `platform`, or `notFeedPost`).",
  },
) {}

export class AdObjectNotFound extends Schema.TaggedError<
  AdObjectNotFound,
  { readonly brand: unique symbol }
>()(
  "AdObjectNotFound",
  {
    ...errorEnvelope,
    objectKind: Schema.optionalKey(Schema.String),
    objectId: Schema.optionalKey(Schema.String),
  },
  {
    httpApiStatus: 404,
    description: "No campaign, ad set, ad, creative, audience, lead form, or alert has this id.",
  },
) {}

export class AdNetworkRefused extends Schema.TaggedError<
  AdNetworkRefused,
  { readonly brand: unique symbol }
>()(
  "AdNetworkRefused",
  {
    ...errorEnvelope,
    /** Categorized refusal kind (`budgetTooLow`, `accountUnusable`, `permission`, `postNotPromotable`, `other`). */
    kind: Schema.optionalKey(Schema.String),
    /** The ad network's coded refusal (never raw message text). */
    networkCode: Schema.optionalKey(Schema.String),
  },
  {
    httpApiStatus: 422,
    description:
      "The ad network refused the request with a coded error (`networkCode`). Nothing was spent.",
  },
) {}

export class AdNetworkUnavailable extends Schema.TaggedError<
  AdNetworkUnavailable,
  { readonly brand: unique symbol }
>()(
  "AdNetworkUnavailable",
  {
    ...errorEnvelope,
    networkCode: Schema.optionalKey(Schema.String),
    retryAfterSeconds: Schema.optionalKey(Schema.Int),
  },
  {
    httpApiStatus: 503,
    description:
      "The ad network is temporarily unavailable or rate-limited. When `networkCode` is `outcome_unknown`, the ad network may have acted on the request: read what is there before you send it again. Otherwise nothing was done, and you can send it again later under the same Idempotency-Key.",
  },
) {}

export class AdReconnectNeeded extends Schema.TaggedError<
  AdReconnectNeeded,
  { readonly brand: unique symbol }
>()(
  "AdReconnectNeeded",
  { ...errorEnvelope, adAccountId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description:
      "The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.",
  },
) {}

export class AdOperationUnsupported extends Schema.TaggedError<
  AdOperationUnsupported,
  { readonly brand: unique symbol }
>()(
  "AdOperationUnsupported",
  {
    ...errorEnvelope,
    network: Schema.optionalKey(Schema.String),
    operation: Schema.optionalKey(Schema.String),
  },
  {
    httpApiStatus: 422,
    description: "This ad network does not support the requested operation.",
  },
) {}

// Bulk CSV imports.

export class ImportNotFound extends Schema.TaggedError<
  ImportNotFound,
  { readonly brand: unique symbol }
>()(
  "ImportNotFound",
  { ...errorEnvelope, importId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No bulk import of the workspace has this id." },
) {}

export class ImportUnreadable extends Schema.TaggedError<
  ImportUnreadable,
  { readonly brand: unique symbol }
>()(
  "ImportUnreadable",
  {
    ...errorEnvelope,
    fault: Schema.optionalKey(
      Schema.Struct({
        column: Schema.NullOr(Schema.String),
        problem: Schema.Literals([
          "empty",
          "missingColumn",
          "repeatedColumn",
          "strayQuote",
          "tooManyRows",
          "unknownColumn",
          "unterminatedQuote",
        ]),
      }),
    ),
  },
  {
    httpApiStatus: 400,
    description:
      "The CSV file cannot be read as posts: `fault` names the problem and offending column.",
  },
) {}

export class RowsUnreadable extends Schema.TaggedError<
  RowsUnreadable,
  { readonly brand: unique symbol }
>()(
  "RowsUnreadable",
  {
    ...errorEnvelope,
    rows: Schema.Array(
      Schema.Struct({
        row: Schema.Int,
        problems: Schema.Array(
          Schema.Struct({
            column: Schema.String,
            problem: Schema.Literals(["invalid", "missing"]),
          }),
        ),
        cellCount: Schema.NullOr(Schema.Struct({ expected: Schema.Int, found: Schema.Int })),
      }),
    ).pipe(Schema.optionalKey),
  },
  {
    httpApiStatus: 400,
    description:
      "One or more CSV rows cannot be read: every bad row is listed and nothing was imported.",
  },
) {}

export class RowsRepeat extends Schema.TaggedError<RowsRepeat, { readonly brand: unique symbol }>()(
  "RowsRepeat",
  {
    ...errorEnvelope,
    rows: Schema.Array(
      Schema.Struct({
        row: Schema.Int,
        earlier: Schema.Int,
        socialAccountIds: Schema.Array(Schema.String),
      }),
    ).pipe(Schema.optionalKey),
  },
  {
    httpApiStatus: 409,
    description:
      "One or more CSV rows repeat an earlier row to the same social accounts within the duplicate window: nothing was imported.",
  },
) {}

export class ImportKeyReused extends Schema.TaggedError<
  ImportKeyReused,
  { readonly brand: unique symbol }
>()(
  "ImportKeyReused",
  { ...errorEnvelope, importId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description:
      "This import key already imported a different CSV file: send this file under a new key.",
  },
) {}

// Inbox comments.

export class ThreadNotFound extends Schema.TaggedError<
  ThreadNotFound,
  { readonly brand: unique symbol }
>()(
  "ThreadNotFound",
  {
    ...errorEnvelope,
    postId: Schema.optionalKey(Schema.String),
    threadId: Schema.optionalKey(Schema.String),
  },
  { httpApiStatus: 404, description: "No comment thread of the workspace matches this post." },
) {}

export class CommentNotFound extends Schema.TaggedError<
  CommentNotFound,
  { readonly brand: unique symbol }
>()(
  "CommentNotFound",
  { ...errorEnvelope, commentId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No comment of the workspace has this id." },
) {}

export class CommentGone extends Schema.TaggedError<
  CommentGone,
  { readonly brand: unique symbol }
>()(
  "CommentGone",
  { ...errorEnvelope, commentId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 409, description: "The platform no longer shows this comment." },
) {}

export class ReplyEmpty extends Schema.TaggedError<ReplyEmpty, { readonly brand: unique symbol }>()(
  "ReplyEmpty",
  { ...errorEnvelope },
  { httpApiStatus: 422, description: "The reply has no text." },
) {}

export class ReplyTooLong extends Schema.TaggedError<
  ReplyTooLong,
  { readonly brand: unique symbol }
>()(
  "ReplyTooLong",
  {
    ...errorEnvelope,
    length: Schema.optionalKey(Schema.Int),
    maximum: Schema.optionalKey(Schema.Int),
  },
  { httpApiStatus: 422, description: "The reply is longer than this platform allows (`maximum`)." },
) {}

export class ReplyPending extends Schema.TaggedError<
  ReplyPending,
  { readonly brand: unique symbol }
>()(
  "ReplyPending",
  { ...errorEnvelope, replyId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "A reply to this comment is already on its way or waiting to be confirmed.",
  },
) {}

export class ReplyUnavailable extends Schema.TaggedError<
  ReplyUnavailable,
  { readonly brand: unique symbol }
>()(
  "ReplyUnavailable",
  {
    ...errorEnvelope,
    standing: Schema.optionalKey(Schema.Literals(["available", "reconnect", "unsupported"])),
  },
  {
    httpApiStatus: 409,
    description:
      "The social account cannot reply on this platform now: reconnect it, or this platform is not supported.",
  },
) {}

export class ReplyNotFound extends Schema.TaggedError<
  ReplyNotFound,
  { readonly brand: unique symbol }
>()(
  "ReplyNotFound",
  { ...errorEnvelope, replyId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "This comment has no reply with this id." },
) {}

export class NotUnconfirmed extends Schema.TaggedError<
  NotUnconfirmed,
  { readonly brand: unique symbol }
>()(
  "NotUnconfirmed",
  { ...errorEnvelope, status: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 409, description: "Only an unconfirmed reply can be confirmed." },
) {}

export class ModerationUnavailable extends Schema.TaggedError<
  ModerationUnavailable,
  { readonly brand: unique symbol }
>()(
  "ModerationUnavailable",
  {
    ...errorEnvelope,
    standing: Schema.optionalKey(Schema.Literals(["available", "reconnect", "unsupported"])),
  },
  {
    httpApiStatus: 409,
    description: "The social account cannot hide, unhide or delete this comment now.",
  },
) {}

export class ModerationPending extends Schema.TaggedError<
  ModerationPending,
  { readonly brand: unique symbol }
>()(
  "ModerationPending",
  { ...errorEnvelope, action: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "Another moderation action on this comment is already on its way.",
  },
) {}

export class PrivateReplyNotPossible extends Schema.TaggedError<
  PrivateReplyNotPossible,
  { readonly brand: unique symbol }
>()(
  "PrivateReplyNotPossible",
  {
    ...errorEnvelope,
    reason: Schema.optionalKey(Schema.Literals(["ownComment", "gone", "tooOld"])),
  },
  {
    httpApiStatus: 409,
    description:
      "This comment cannot receive a private reply: it is the account's own comment, gone, or older than the 7-day window.",
  },
) {}

export class PrivateReplyExists extends Schema.TaggedError<
  PrivateReplyExists,
  { readonly brand: unique symbol }
>()(
  "PrivateReplyExists",
  { ...errorEnvelope, replyId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "A private reply for this comment has already been sent or is on its way.",
  },
) {}

export class PrivateReplyUnavailable extends Schema.TaggedError<
  PrivateReplyUnavailable,
  { readonly brand: unique symbol }
>()(
  "PrivateReplyUnavailable",
  {
    ...errorEnvelope,
    standing: Schema.optionalKey(Schema.Literals(["available", "reconnect", "unsupported"])),
  },
  {
    httpApiStatus: 409,
    description:
      "The social account cannot send a private reply now: reconnect it, or this platform does not support private replies.",
  },
) {}

export class MessagesOff extends Schema.TaggedError<
  MessagesOff,
  { readonly brand: unique symbol }
>()(
  "MessagesOff",
  { ...errorEnvelope },
  {
    httpApiStatus: 409,
    description: "Direct messages are turned off for this social account: turn them on first.",
  },
) {}

export class ConsentNeeded extends Schema.TaggedError<
  ConsentNeeded,
  { readonly brand: unique symbol }
>()(
  "ConsentNeeded",
  { ...errorEnvelope, clientId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 403,
    description: "The workspace has not allowed this application to send messages.",
  },
) {}

export class AttachmentNotSupported extends Schema.TaggedError<
  AttachmentNotSupported,
  { readonly brand: unique symbol }
>()(
  "AttachmentNotSupported",
  { ...errorEnvelope, platform: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 400,
    description:
      "Photo attachments on comment replies require an HTTPS URL and are only supported on Facebook.",
  },
) {}

export class ReactionUnavailable extends Schema.TaggedError<
  ReactionUnavailable,
  { readonly brand: unique symbol }
>()(
  "ReactionUnavailable",
  {
    ...errorEnvelope,
    standing: Schema.optionalKey(Schema.Literals(["available", "reconnect", "unsupported"])),
  },
  {
    httpApiStatus: 409,
    description:
      "The social account cannot like or unlike comments or posts on this platform now (reconnect it, or the platform/login does not support likes).",
  },
) {}

export class ReactionPending extends Schema.TaggedError<
  ReactionPending,
  { readonly brand: unique symbol }
>()(
  "ReactionPending",
  { ...errorEnvelope, action: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "Another like or unlike action on this target is already in progress.",
  },
) {}

export class PinUnavailable extends Schema.TaggedError<
  PinUnavailable,
  { readonly brand: unique symbol }
>()(
  "PinUnavailable",
  {
    ...errorEnvelope,
    standing: Schema.optionalKey(Schema.Literals(["available", "reconnect", "unsupported"])),
  },
  {
    httpApiStatus: 409,
    description:
      "The social account cannot pin or unpin comments on this platform now (reconnect it, or only TikTok Business supports pinning).",
  },
) {}

export class PinPending extends Schema.TaggedError<PinPending, { readonly brand: unique symbol }>()(
  "PinPending",
  { ...errorEnvelope, action: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "Another pin or unpin action on this comment is already in progress.",
  },
) {}

// Evergreen recycling.

export class RecyclingRuleNotFound extends Schema.TaggedError<
  RecyclingRuleNotFound,
  { readonly brand: unique symbol }
>()(
  "RecyclingRuleNotFound",
  { ...errorEnvelope, ruleId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No recycling rule of the workspace has this id." },
) {}

export class PostNotRecyclable extends Schema.TaggedError<
  PostNotRecyclable,
  { readonly brand: unique symbol }
>()(
  "PostNotRecyclable",
  {
    ...errorEnvelope,
    postId: Schema.optionalKey(Schema.String),
    reason: Schema.optionalKey(
      Schema.Literals(["draft", "awaitingApproval", "cancelled", "repeating", "occurrence"]),
    ),
  },
  {
    httpApiStatus: 409,
    description:
      "The post cannot repeat: it is a draft, waits for an approval, was cancelled, already repeats, or a rule made it.",
  },
) {}

export class RecyclingPlatformNotSupported extends Schema.TaggedError<
  RecyclingPlatformNotSupported,
  { readonly brand: unique symbol }
>()(
  "RecyclingPlatformNotSupported",
  {
    ...errorEnvelope,
    postId: Schema.optionalKey(Schema.String),
    platforms: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  },
  {
    httpApiStatus: 422,
    description:
      "Evergreen recycling is not supported on one or more of the post's target platforms (such as youtube or tiktok).",
  },
) {}

export class RecyclingEndsTooSoon extends Schema.TaggedError<
  RecyclingEndsTooSoon,
  { readonly brand: unique symbol }
>()(
  "RecyclingEndsTooSoon",
  { ...errorEnvelope, firstDueAt: Schema.optionalKey(Schema.DateTimeUtc) },
  {
    httpApiStatus: 422,
    description:
      "The ending leaves no occurrence to make: `firstDueAt` is when the next occurrence would fall.",
  },
) {}

export class RecyclingRuleEnded extends Schema.TaggedError<
  RecyclingRuleEnded,
  { readonly brand: unique symbol }
>()(
  "RecyclingRuleEnded",
  {
    ...errorEnvelope,
    ruleId: Schema.optionalKey(Schema.String),
    reason: Schema.optionalKey(Schema.String),
  },
  {
    httpApiStatus: 409,
    description:
      "The recycling rule has ended and cannot be changed, paused, or resumed for its end `reason`.",
  },
) {}

export class TooManyRecyclingRules extends Schema.TaggedError<
  TooManyRecyclingRules,
  { readonly brand: unique symbol }
>()(
  "TooManyRecyclingRules",
  { ...errorEnvelope, maximum: Schema.optionalKey(Schema.Int) },
  {
    httpApiStatus: 409,
    description:
      "The workspace already has the maximum number of active or paused recycling rules: stop one first.",
  },
) {}

// Automated feeds (RSS, Atom, JSON Feed).

export class FeedNotFound extends Schema.TaggedError<
  FeedNotFound,
  { readonly brand: unique symbol }
>()(
  "FeedNotFound",
  { ...errorEnvelope, feedId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No feed of the workspace has this id." },
) {}

export class FeedAddressRefused extends Schema.TaggedError<
  FeedAddressRefused,
  { readonly brand: unique symbol }
>()(
  "FeedAddressRefused",
  {
    ...errorEnvelope,
    reason: Schema.optionalKey(
      Schema.Literals(["credentials", "malformed", "notHttps", "notPublic"]),
    ),
  },
  {
    httpApiStatus: 422,
    description:
      "Peal does not read this address: give an HTTPS address of a public host, without credentials.",
  },
) {}

export class FeedTemplateInvalid extends Schema.TaggedError<
  FeedTemplateInvalid,
  { readonly brand: unique symbol }
>()(
  "FeedTemplateInvalid",
  {
    ...errorEnvelope,
    reason: Schema.optionalKey(Schema.Literals(["empty", "tooLong", "unknownPlaceholder"])),
    placeholder: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  },
  {
    httpApiStatus: 422,
    description:
      "The feed template writes no post: it is empty, too long, or names a placeholder other than `{title}`, `{link}`, and `{summary}`.",
  },
) {}

export class TooManyFeeds extends Schema.TaggedError<
  TooManyFeeds,
  { readonly brand: unique symbol }
>()(
  "TooManyFeeds",
  { ...errorEnvelope, allowed: Schema.optionalKey(Schema.Int) },
  {
    httpApiStatus: 409,
    description: "The workspace follows as many feeds as it may: remove one first.",
  },
) {}

export class FeedReadsLimited extends Schema.TaggedError<
  FeedReadsLimited,
  { readonly brand: unique symbol }
>()(
  "FeedReadsLimited",
  { ...errorEnvelope, retryAfterSeconds: Schema.optionalKey(Schema.Int) },
  {
    httpApiStatus: 429,
    description: "Too many feed addresses read this hour. Try again after `retryAfterSeconds`.",
  },
) {}

// Comment automations.

export class AutomationNotFound extends Schema.TaggedError<
  AutomationNotFound,
  { readonly brand: unique symbol }
>()(
  "AutomationNotFound",
  { ...errorEnvelope, automationId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 404,
    description: "No comment automation with this id exists in this workspace.",
  },
) {}

export class AutomationOver extends Schema.TaggedError<
  AutomationOver,
  { readonly brand: unique symbol }
>()(
  "AutomationOver",
  { ...errorEnvelope, reason: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "This comment automation has already ended and can no longer be changed.",
  },
) {}

export class AutomationExists extends Schema.TaggedError<
  AutomationExists,
  { readonly brand: unique symbol }
>()(
  "AutomationExists",
  { ...errorEnvelope, automationId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "A comment automation with this id already exists with different settings.",
  },
) {}

export class AutomationNotPossible extends Schema.TaggedError<
  AutomationNotPossible,
  { readonly brand: unique symbol }
>()(
  "AutomationNotPossible",
  { ...errorEnvelope, platform: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 400,
    description: "This platform does not allow automated replies to comments.",
  },
) {}

export class InvalidKeywords extends Schema.TaggedError<
  InvalidKeywords,
  { readonly brand: unique symbol }
>()(
  "InvalidKeywords",
  {
    ...errorEnvelope,
    problem: Schema.optionalKey(Schema.Literals(["none", "tooMany", "tooLong"])),
  },
  {
    httpApiStatus: 400,
    description:
      "Provide zero to ten keywords of at most 60 characters each (no blank-only lists).",
  },
) {}

export class DmNotSupported extends Schema.TaggedError<
  DmNotSupported,
  { readonly brand: unique symbol }
>()(
  "DmNotSupported",
  { ...errorEnvelope, platform: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 400,
    description:
      "Automated direct messages are only supported on Instagram and Facebook; remove DM fields on reply-only platforms.",
  },
) {}

export class InvalidAutomationAction extends Schema.TaggedError<
  InvalidAutomationAction,
  { readonly brand: unique symbol }
>()(
  "InvalidAutomationAction",
  { ...errorEnvelope, problem: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 400,
    description:
      "The automation's DM, comment reply variations, and publicReplyPolicy settings are incompatible.",
  },
) {}

export class TooManyAutomations extends Schema.TaggedError<
  TooManyAutomations,
  { readonly brand: unique symbol }
>()(
  "TooManyAutomations",
  { ...errorEnvelope, maximum: Schema.optionalKey(Schema.Int) },
  {
    httpApiStatus: 409,
    description:
      "This workspace already has the maximum number of active or paused comment automations; delete one first.",
  },
) {}

// Inbox direct messages.

export class ConversationNotFound extends Schema.TaggedError<
  ConversationNotFound,
  { readonly brand: unique symbol }
>()(
  "ConversationNotFound",
  { ...errorEnvelope, conversationId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No direct conversation of the workspace has this id." },
) {}

export class MessageNotFound extends Schema.TaggedError<
  MessageNotFound,
  { readonly brand: unique symbol }
>()(
  "MessageNotFound",
  { ...errorEnvelope, messageId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 404,
    description: "This conversation has no message sent from Peal with this id.",
  },
) {}

export class MessagePending extends Schema.TaggedError<
  MessagePending,
  { readonly brand: unique symbol }
>()(
  "MessagePending",
  { ...errorEnvelope, messageId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "A message in this conversation is already on its way or waiting to be confirmed.",
  },
) {}

export class MessagesUnavailable extends Schema.TaggedError<
  MessagesUnavailable,
  { readonly brand: unique symbol }
>()(
  "MessagesUnavailable",
  {
    ...errorEnvelope,
    standing: Schema.optionalKey(Schema.Literals(["available", "reconnect", "unsupported"])),
  },
  {
    httpApiStatus: 409,
    description:
      "Direct messages are unavailable for this social account: reconnect it with messaging permissions, or this platform does not support direct messages on this server.",
  },
) {}

export class WindowClosed extends Schema.TaggedError<
  WindowClosed,
  { readonly brand: unique symbol }
>()(
  "WindowClosed",
  { ...errorEnvelope, closedAt: Schema.DateTimeUtc.pipe(Schema.NullOr, Schema.optionalKey) },
  {
    httpApiStatus: 409,
    description:
      "The platform's reply window for this conversation is closed, or nobody else has written in it yet.",
  },
) {}

export class PayloadNotSupported extends Schema.TaggedError<
  PayloadNotSupported,
  { readonly brand: unique symbol }
>()(
  "PayloadNotSupported",
  {
    ...errorEnvelope,
    platform: Schema.optionalKey(Schema.String),
    reason: Schema.optionalKey(Schema.String),
  },
  {
    httpApiStatus: 400,
    description:
      "The direct message payload (attachments, buttons, quick replies, or cards) is not supported or violates platform limits (`reason`).",
  },
) {}

export class AttachmentNotFound extends Schema.TaggedError<
  AttachmentNotFound,
  { readonly brand: unique symbol }
>()(
  "AttachmentNotFound",
  {
    ...errorEnvelope,
    messageId: Schema.optionalKey(Schema.String),
    index: Schema.optionalKey(Schema.Int),
  },
  {
    httpApiStatus: 404,
    description: "This message has no attachment at the requested index.",
  },
) {}

// Reviews.

export class ReviewNotFound extends Schema.TaggedError<
  ReviewNotFound,
  { readonly brand: unique symbol }
>()(
  "ReviewNotFound",
  { ...errorEnvelope, reviewId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No review of this workspace has this id." },
) {}

export class ReviewGone extends Schema.TaggedError<ReviewGone, { readonly brand: unique symbol }>()(
  "ReviewGone",
  { ...errorEnvelope, reviewId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 409, description: "The platform no longer shows this review." },
) {}

export class ReviewReplyPending extends Schema.TaggedError<
  ReviewReplyPending,
  { readonly brand: unique symbol }
>()(
  "ReviewReplyPending",
  { ...errorEnvelope, replyId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "A reply to this review is already on its way or being checked.",
  },
) {}

export class ReviewReplyUnavailable extends Schema.TaggedError<
  ReviewReplyUnavailable,
  { readonly brand: unique symbol }
>()(
  "ReviewReplyUnavailable",
  {
    ...errorEnvelope,
    standing: Schema.optionalKey(Schema.Literals(["available", "reconnect", "unsupported"])),
  },
  {
    httpApiStatus: 409,
    description: "This social account cannot reply to reviews right now.",
  },
) {}

export class ReviewWithdrawalPending extends Schema.TaggedError<
  ReviewWithdrawalPending,
  { readonly brand: unique symbol }
>()(
  "ReviewWithdrawalPending",
  { ...errorEnvelope, reviewId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description:
      "A request to remove the reply from this review is already in flight; wait for it to settle first.",
  },
) {}

// Mentions.

export class MentionNotFound extends Schema.TaggedError<
  MentionNotFound,
  { readonly brand: unique symbol }
>()(
  "MentionNotFound",
  { ...errorEnvelope, mentionId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No mention of this workspace has this id." },
) {}

export class MentionReplyUnavailable extends Schema.TaggedError<
  MentionReplyUnavailable,
  { readonly brand: unique symbol }
>()(
  "MentionReplyUnavailable",
  {
    ...errorEnvelope,
    reason: Schema.optionalKey(Schema.String),
  },
  {
    httpApiStatus: 409,
    description: "This social account cannot reply to the mention right now.",
  },
) {}

// Contacts & Custom Fields.

export class ContactNotFound extends Schema.TaggedError<
  ContactNotFound,
  { readonly brand: unique symbol }
>()(
  "ContactNotFound",
  { ...errorEnvelope, contactId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No contact of this workspace has this id." },
) {}

export class CustomFieldNotFound extends Schema.TaggedError<
  CustomFieldNotFound,
  { readonly brand: unique symbol }
>()(
  "CustomFieldNotFound",
  {
    ...errorEnvelope,
    fieldId: Schema.optionalKey(Schema.String),
    slug: Schema.optionalKey(Schema.String),
  },
  { httpApiStatus: 404, description: "No custom field definition of this workspace matches." },
) {}

export class CustomFieldSlugExists extends Schema.TaggedError<
  CustomFieldSlugExists,
  { readonly brand: unique symbol }
>()(
  "CustomFieldSlugExists",
  { ...errorEnvelope, slug: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "A custom field with this slug already exists in this workspace.",
  },
) {}

// Messenger Page Labels.

export class LabelUnavailable extends Schema.TaggedError<
  LabelUnavailable,
  { readonly brand: unique symbol }
>()(
  "LabelUnavailable",
  { ...errorEnvelope, reason: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "This Facebook Page or conversation cannot manage Messenger labels right now.",
  },
) {}

// Broadcasts.

export class BroadcastNotFound extends Schema.TaggedError<
  BroadcastNotFound,
  { readonly brand: unique symbol }
>()(
  "BroadcastNotFound",
  { ...errorEnvelope, broadcastId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No broadcast of this workspace has this id." },
) {}

export class BroadcastNotEditable extends Schema.TaggedError<
  BroadcastNotEditable,
  { readonly brand: unique symbol }
>()(
  "BroadcastNotEditable",
  { ...errorEnvelope, status: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "Only draft or scheduled broadcasts can be modified or have recipients added.",
  },
) {}

export class BroadcastNotSendable extends Schema.TaggedError<
  BroadcastNotSendable,
  { readonly brand: unique symbol }
>()(
  "BroadcastNotSendable",
  { ...errorEnvelope, reason: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "This broadcast cannot be sent or scheduled in its current state.",
  },
) {}

export class BroadcastNotCancellable extends Schema.TaggedError<
  BroadcastNotCancellable,
  { readonly brand: unique symbol }
>()(
  "BroadcastNotCancellable",
  { ...errorEnvelope, status: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description: "Only draft or scheduled broadcasts can be cancelled.",
  },
) {}

// Automations engine.

export class VersionConflict extends Schema.TaggedError<
  VersionConflict,
  { readonly brand: unique symbol }
>()(
  "VersionConflict",
  {
    ...errorEnvelope,
    expected: Schema.optionalKey(Schema.Int),
    actual: Schema.optionalKey(Schema.Int),
  },
  {
    httpApiStatus: 412,
    description:
      "The `If-Match` version does not match the automation's current version (`actual`): read the latest version and retry.",
  },
) {}

export class InvalidAutomationSpec extends Schema.TaggedError<
  InvalidAutomationSpec,
  { readonly brand: unique symbol }
>()(
  "InvalidAutomationSpec",
  {
    ...errorEnvelope,
    violations: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  },
  {
    httpApiStatus: 422,
    description:
      "The automation specification failed static validation: `violations` lists each broken rule.",
  },
) {}

export class AutomationRunNotFound extends Schema.TaggedError<
  AutomationRunNotFound,
  { readonly brand: unique symbol }
>()(
  "AutomationRunNotFound",
  { ...errorEnvelope, runId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No automation run of the workspace has this id." },
) {}

export class SequenceNotFound extends Schema.TaggedError<
  SequenceNotFound,
  { readonly brand: unique symbol }
>()(
  "SequenceNotFound",
  { ...errorEnvelope, sequenceId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No drip sequence of the workspace has this id." },
) {}

export class InvalidSequenceSpec extends Schema.TaggedError<
  InvalidSequenceSpec,
  { readonly brand: unique symbol }
>()(
  "InvalidSequenceSpec",
  {
    ...errorEnvelope,
    violations: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  },
  {
    httpApiStatus: 422,
    description:
      "The drip sequence specification failed static validation: `violations` lists each broken rule.",
  },
) {}

export class SequenceNotActive extends Schema.TaggedError<
  SequenceNotActive,
  { readonly brand: unique symbol }
>()(
  "SequenceNotActive",
  {
    ...errorEnvelope,
    sequenceId: Schema.optionalKey(Schema.String),
    status: Schema.optionalKey(Schema.String),
  },
  {
    httpApiStatus: 409,
    description: "Contacts can only be enrolled while the drip sequence is active.",
  },
) {}

export class EnrollmentNotFound extends Schema.TaggedError<
  EnrollmentNotFound,
  { readonly brand: unique symbol }
>()(
  "EnrollmentNotFound",
  {
    ...errorEnvelope,
    sequenceId: Schema.optionalKey(Schema.String),
    contactId: Schema.optionalKey(Schema.String),
  },
  {
    httpApiStatus: 404,
    description: "No active enrollment for this contact exists in the drip sequence.",
  },
) {}

export class WorkflowNotFound extends Schema.TaggedError<
  WorkflowNotFound,
  { readonly brand: unique symbol }
>()(
  "WorkflowNotFound",
  { ...errorEnvelope, workflowId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No chat workflow of the workspace has this id." },
) {}

export class InvalidWorkflowGraph extends Schema.TaggedError<
  InvalidWorkflowGraph,
  { readonly brand: unique symbol }
>()(
  "InvalidWorkflowGraph",
  {
    ...errorEnvelope,
    violations: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  },
  {
    httpApiStatus: 422,
    description:
      "The chat workflow graph failed static validation: `violations` lists each broken structural or platform rule.",
  },
) {}

export class WorkflowActiveEditRefused extends Schema.TaggedError<
  WorkflowActiveEditRefused,
  { readonly brand: unique symbol }
>()(
  "WorkflowActiveEditRefused",
  { ...errorEnvelope, workflowId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description:
      "Cannot edit or restore a chat workflow while it is active: pause the workflow first, update it, then reactivate.",
  },
) {}

export class WorkflowVersionNotFound extends Schema.TaggedError<
  WorkflowVersionNotFound,
  { readonly brand: unique symbol }
>()(
  "WorkflowVersionNotFound",
  {
    ...errorEnvelope,
    workflowId: Schema.optionalKey(Schema.String),
    version: Schema.optionalKey(Schema.Int),
  },
  { httpApiStatus: 404, description: "No version with this number exists on the workflow." },
) {}

export class WorkflowExecutionNotFound extends Schema.TaggedError<
  WorkflowExecutionNotFound,
  { readonly brand: unique symbol }
>()(
  "WorkflowExecutionNotFound",
  {
    ...errorEnvelope,
    workflowId: Schema.optionalKey(Schema.String),
    executionId: Schema.optionalKey(Schema.String),
  },
  { httpApiStatus: 404, description: "No workflow execution with this id exists." },
) {}

export class AdRuleNotFound extends Schema.TaggedError<
  AdRuleNotFound,
  { readonly brand: unique symbol }
>()(
  "AdRuleNotFound",
  { ...errorEnvelope, ruleId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No automated ad rule of the workspace has this id." },
) {}

export class InvalidAdRuleSpec extends Schema.TaggedError<
  InvalidAdRuleSpec,
  { readonly brand: unique symbol }
>()(
  "InvalidAdRuleSpec",
  {
    ...errorEnvelope,
    violations: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  },
  {
    httpApiStatus: 422,
    description: "The automated ad rule configuration failed validation.",
  },
) {}

export class AdRuleActivityNotFound extends Schema.TaggedError<
  AdRuleActivityNotFound,
  { readonly brand: unique symbol }
>()(
  "AdRuleActivityNotFound",
  { ...errorEnvelope, activityId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No ad rule activity entry of the workspace has this id." },
) {}

export class AdRuleActivityNotUndoable extends Schema.TaggedError<
  AdRuleActivityNotUndoable,
  { readonly brand: unique symbol }
>()(
  "AdRuleActivityNotUndoable",
  {
    ...errorEnvelope,
    activityId: Schema.optionalKey(Schema.String),
    reason: Schema.optionalKey(Schema.String),
  },
  {
    httpApiStatus: 409,
    description:
      "This ad rule activity entry cannot be undone (already undone, alert-only, or blocked).",
  },
) {}

export class AutomationApprovalNotFound extends Schema.TaggedError<
  AutomationApprovalNotFound,
  { readonly brand: unique symbol }
>()(
  "AutomationApprovalNotFound",
  { ...errorEnvelope, approvalId: Schema.optionalKey(Schema.String) },
  { httpApiStatus: 404, description: "No automation approval request with this id exists." },
) {}

export class AutomationApprovalAlreadyDecided extends Schema.TaggedError<
  AutomationApprovalAlreadyDecided,
  { readonly brand: unique symbol }
>()(
  "AutomationApprovalAlreadyDecided",
  {
    ...errorEnvelope,
    approvalId: Schema.optionalKey(Schema.String),
    status: Schema.optionalKey(Schema.Literals(["approved", "rejected", "expired"])),
  },
  {
    httpApiStatus: 409,
    description: "This automation approval request was already approved, rejected, or expired.",
  },
) {}

export class AutomationApprovalExpired extends Schema.TaggedError<
  AutomationApprovalExpired,
  { readonly brand: unique symbol }
>()(
  "AutomationApprovalExpired",
  {
    ...errorEnvelope,
    approvalId: Schema.optionalKey(Schema.String),
    expiresAt: Schema.optionalKey(Schema.DateTimeUtc),
  },
  {
    httpApiStatus: 409,
    description: "This automation approval request has expired and can no longer be approved.",
  },
) {}

export class AutomationTemplateNotFound extends Schema.TaggedError<
  AutomationTemplateNotFound,
  { readonly brand: unique symbol }
>()(
  "AutomationTemplateNotFound",
  { ...errorEnvelope, templateId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 404,
    description: "No automation template with this id exists in this workspace.",
  },
) {}

export class BuiltInTemplateImmutable extends Schema.TaggedError<
  BuiltInTemplateImmutable,
  { readonly brand: unique symbol }
>()(
  "BuiltInTemplateImmutable",
  { ...errorEnvelope, templateId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description:
      "Built-in Peal automation templates are read-only and cannot be modified or deleted.",
  },
) {}
