import * as Domain from "@alchemy.run/domain";
import type { Any as AnyAggregate, ClientImpl } from "@alchemy.run/domain/Aggregate";
import { predict, targetOf } from "@alchemy.run/domain/Aggregate";
import { Internals } from "@alchemy.run/domain/Model";
import type { Actor, PostValidationIssue } from "@peal/domain";
import {
  ApproveAdChange,
  CreatePost,
  CreateReviewBatch,
  CurrentActor,
  Forbidden,
  HumanSessionRequired,
  InvalidConnectToken,
  InvalidReviewToken,
  IssuedShareLink,
  LibraryFile,
  MemberAddress,
  maxOpenPostsLength,
  NotSignedIn,
  openPostsLength,
  Peal,
  PostOptionNotSent,
  PostState,
  PostStatus,
  PostValidationFailed,
  REDACTED_WEBHOOK_SECRET_PREFIX,
  RecordReviewDecision,
  RegisterWebhookEndpoint,
  requireHumanOwner,
  requireInteractiveHumanOwner,
  requireReviewAccess,
  requiresHumanApprovalForTargets,
  requireWorkspaceAccess,
  ReviewBatchState,
  RollbackAdChange,
  SchedulePost,
  UpdatePost,
  WorkspacePosts,
  WorkspacePostsFull,
  WorkspaceState,
} from "@peal/domain";
import { MediaType } from "@peal/shared/Platforms";
import type { MediaAttachmentMeta } from "@peal/shared/PostText";
import { validatePostForTarget, validateTargetOptions } from "@peal/shared/PostText";
import type { UnsentTargetOptions } from "@peal/shared/TargetOptions";
import { unsentOptionsIn } from "@peal/shared/TargetOptions";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { MediaAssetRecord } from "../db/OperationalStore.ts";
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import { validateOutboundUrl } from "../outbound/PublicHttp.ts";
import { compositeKey } from "../shared/CompositeKey.ts";
import { UnsentOptions } from "./UnsentOptions.ts";
import type { ReadView } from "./WorkspaceLists.ts";
import { requireRoomInList } from "./WorkspaceLists.ts";

type Command = Parameters<ClientImpl["send"]>[0];

const isAuthorizationFailure = Schema.is(
  Schema.Union([
    Forbidden,
    HumanSessionRequired,
    InvalidConnectToken,
    InvalidReviewToken,
    NotSignedIn,
  ]),
);

const RefusalSchema = Schema.Struct({ _tag: Schema.String });
const isRefusal = Schema.is(RefusalSchema);
const isCommandIdReused = Schema.is(Domain.CommandIdReused);
const isWorkspaceState = Schema.is(WorkspaceState);
const isApproveAdChange = Schema.is(ApproveAdChange);
const isRollbackAdChange = Schema.is(RollbackAdChange);
const isRecordReviewDecision = Schema.is(RecordReviewDecision);
const isReviewBatchState = Schema.is(ReviewBatchState);
const isCreatePost = Schema.is(CreatePost);
const isRegisterWebhookEndpoint = Schema.is(RegisterWebhookEndpoint);
const isSchedulePost = Schema.is(SchedulePost);
const isUpdatePost = Schema.is(UpdatePost);
const isPostState = Schema.is(PostState);
const isMediaType = Schema.is(MediaType);
const maxScheduledValidationIssues = 50;
const utf8Encoder = new TextEncoder();

/**
 * Encryption key supplied by `SessionLive` so `CommandGuard` computes a keyed one-way digest
 * for `RegisterWebhookEndpoint` before writing anything to domain storage.
 */
export const WebhookSecretEncryptionKey = Context.Reference<Redacted.Redacted<string> | undefined>(
  "Peal/WebhookSecretEncryptionKey",
  { defaultValue: () => undefined },
);

const hmacSha256Hex = (masterSecret: string, message: string): Effect.Effect<string> =>
  Effect.promise(async () => {
    const key = await globalThis.crypto.subtle.importKey(
      "raw",
      utf8Encoder.encode(masterSecret),
      { hash: "SHA-256", name: "HMAC" },
      false,
      ["sign"],
    );
    const mac = await globalThis.crypto.subtle.sign("HMAC", key, utf8Encoder.encode(message));

    return globalThis.Array.from(new Uint8Array(mac), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  });

/**
 * Replaces a webhook endpoint's plaintext signing secret with a deterministic keyed digest before
 * the command enters domain storage (`alchemy_domain_objects`). `DomainSync` encrypts the original
 * plaintext secret with AES-256-GCM into `peal_webhook_endpoints.secret_ciphertext`.
 */
const redactWebhookRegistration = (command: Command): Effect.Effect<Command> => {
  if (!isRegisterWebhookEndpoint(command)) {
    return Effect.succeed(command);
  }

  return Effect.gen(function* () {
    const boundKey = yield* WebhookSecretEncryptionKey;
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    let masterSecret: string | null = null;
    if (boundKey !== undefined) {
      masterSecret = Redacted.value(boundKey);
    } else if (Option.isSome(maybeConfig)) {
      masterSecret = Redacted.value(maybeConfig.value.encryptionKey);
    }
    const message = compositeKey(
      command.workspaceId,
      command.endpointId,
      Redacted.value(command.secret),
    );
    const digest =
      masterSecret !== null
        ? yield* hmacSha256Hex(masterSecret, message)
        : yield* sha256Hex(message);

    return new RegisterWebhookEndpoint({
      endpointId: command.endpointId,
      events: command.events,
      secret: Redacted.make(`${REDACTED_WEBHOOK_SECRET_PREFIX}${digest}`),
      url: command.url,
      workspaceId: command.workspaceId,
    });
  });
};

const isStoredPostList = Schema.is(
  Schema.Struct({ posts: Schema.Record(Schema.String, Schema.Struct({ status: PostStatus })) }),
);

const encodePostContent = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const encodeInput = Schema.encodeUnknownEffect(
  Schema.fromJsonString(
    Schema.toCodecJson(Schema.Union([ApproveAdChange, RecordReviewDecision, RollbackAdChange])),
  ),
);

const encodeIdParts = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));

/**
 * Who a command id belongs to. A person keeps their ids when they join, leave or change role in a
 * workspace; an API key and an OAuth client each have their own, even when they act for the same
 * person. `null` for the server's own calls, whose ids callers cannot reach.
 */
const principalOf = (actor: Actor): string | null =>
  Match.value(actor).pipe(
    Match.tag("Member", (member) =>
      Match.value(member.via).pipe(
        Match.tag("Session", () => `user:${member.userId}`),
        Match.tag("ApiKey", (via) => `apiKey:${via.apiKeyId}`),
        Match.tag("OAuthMcp", (via) => `oauth:${via.clientId}:${member.userId}`),
        Match.exhaustive,
      ),
    ),
    Match.tag("Person", (person) => `user:${person.userId}`),
    Match.tag("Visitor", (visitor) => `visitor:${visitor.tokenDigest}`),
    Match.tag("System", () => null),
    Match.exhaustive,
  );

/**
 * The id a caller's command is stored under. Hashing the caller in keeps one caller's id from
 * answering another's, and keeps every caller away from the ids the library makes up for commands
 * sent without one.
 */
const boundCommandId = (parts: readonly string[]): Effect.Effect<string> =>
  encodeIdParts(parts).pipe(
    Effect.orDie,
    Effect.flatMap(sha256Hex),
    Effect.map((digest) => `cmd_${digest}`),
  );

type Receipt = Effect.Success<ReturnType<ClientImpl["send"]>>;
type SendOptions = Parameters<ClientImpl["send"]>[1];

/** What a refused command fails with. */
type Refusal = typeof RefusalSchema.Type;

/** The library's client as it is: what `send` fails with is left untyped, though always tagged. */
interface UntypedSender {
  readonly send: (
    command: Command,
    options?: SendOptions,
  ) => Effect.Effect<Receipt, NonNullable<Schema.Top["Type"]> | null | undefined>;
}

const send = (
  client: UntypedSender,
  command: Command,
  options: SendOptions,
): Effect.Effect<Receipt, Refusal> =>
  client.send(command, options).pipe(
    Effect.matchEffect({
      onFailure: (error) => (isRefusal(error) ? Effect.fail(error) : Effect.die(error)),
      onSuccess: Effect.succeed,
    }),
  );

/**
 * Refuses a command its caller may not send now, judged by the aggregate's own `decide` on the
 * current state. The library answers a resent command from its receipt without deciding again, so
 * nothing else would notice that the caller has since lost access. Only a refusal to authorize
 * counts: a genuine retry is expected to find its work already done.
 */
const authorizeAgainstState = (
  aggregate: AnyAggregate,
  client: ClientImpl,
  command: Command,
  actor: Actor,
): Effect.Effect<void, Refusal> =>
  Effect.gen(function* () {
    const state = yield* client.get(targetOf(aggregate, command));
    const now = yield* DateTime.now;
    const request = yield* Effect.context();
    const outcome = predict(aggregate, state, command, {
      context: Context.make(CurrentActor, actor).pipe(
        Context.merge(Context.pick(IssuedShareLink, LibraryFile, MemberAddress)(request)),
      ),
      now,
    });

    if (outcome._tag === "Unpredictable") {
      return yield* Effect.die(Cause.squash(outcome.cause));
    }
    if (outcome._tag === "Rejected" && isAuthorizationFailure(outcome.rejection)) {
      return yield* outcome.rejection;
    }
  });

type ReadReviewBatch = ClientImpl["get"];

/** A decision reads several aggregates, so its access rule is stated here. Unlisted ones are refused. */
const authorizeDecision = (
  readReviewBatch: ReadReviewBatch,
  command: Command,
  actor: Actor,
): Effect.Effect<void, Refusal> =>
  Effect.gen(function* () {
    if (isApproveAdChange(command)) {
      yield* requireInteractiveHumanOwner(command.workspaceId, "approve an ad change proposal");
    } else if (isRollbackAdChange(command)) {
      yield* requireInteractiveHumanOwner(command.workspaceId, "roll back an ad change");
    } else if (isRecordReviewDecision(command)) {
      const batch = yield* readReviewBatch(command.reviewBatchId);
      // The command itself answers that a batch doesn't exist.
      if (isReviewBatchState(batch) && batch._tag === "Active") {
        yield* requireReviewAccess(batch, command);
      }
    } else {
      return yield* new Forbidden({ reason: `${command._tag} cannot be sent with a commandId.` });
    }
  }).pipe(Effect.provideService(CurrentActor, actor));

/** Commands that need no workspace role because they are how a person gets one. */
const MEMBERSHIP_GRANTING_COMMANDS: ReadonlySet<string> = new Set([
  "AcceptInvitation",
  "CreateWorkspace",
]);

/** The receipt of joining a workspace is only for someone who is still in it. */
const requireStillMember = (
  workspace: AnyAggregate,
  client: ClientImpl,
  command: Command,
  actor: Actor,
): Effect.Effect<void, Forbidden> =>
  Effect.gen(function* () {
    const state = yield* client.get(targetOf(workspace, command));
    const members = isWorkspaceState(state) && state._tag === "Active" ? state.members : {};
    const userId = actor._tag === "Member" || actor._tag === "Person" ? actor.userId : undefined;

    if (userId === undefined || members[userId] === undefined) {
      return yield* new Forbidden({ reason: "You are no longer a member of this workspace." });
    }
  });

const sendAsCaller = (
  readReviewBatch: ReadReviewBatch,
  client: ClientImpl,
  {
    command,
    actor,
    commandId,
    principal,
  }: {
    readonly command: Command;
    readonly actor: Actor;
    readonly commandId: string;
    readonly principal: string;
  },
) =>
  Effect.gen(function* () {
    const aggregate = Peal.aggregates.find(
      (candidate) => targetOf(candidate, command) !== undefined,
    );
    yield* aggregate === undefined
      ? authorizeDecision(readReviewBatch, command, actor)
      : authorizeAgainstState(aggregate, client, command, actor);

    // The library checks an aggregate's resends against the first input, but not a decision's.
    const input = aggregate === undefined ? [yield* encodeInput(command).pipe(Effect.orDie)] : [];
    const boundId = yield* boundCommandId([principal, commandId, ...input]);
    const receipt = yield* send(client, command, { commandId: boundId }).pipe(
      Effect.mapError((error) =>
        isCommandIdReused(error) ? Domain.CommandIdReused.make({ commandId }) : error,
      ),
    );

    if (aggregate !== undefined && MEMBERSHIP_GRANTING_COMMANDS.has(command._tag)) {
      yield* requireStillMember(aggregate, client, command, actor);
    }

    return receipt;
  });

/**
 * What the `Session` middleware does once the command it let through is committed. It runs before
 * a `"strong"` command waits for its views, so a view that is late cannot hold it back.
 */
export const AfterCommit = Context.Reference<(receipt: Receipt) => Effect.Effect<void>>(
  "Peal/AfterCommit",
  { defaultValue: () => () => Effect.void },
);

const sendGuarded = (
  readReviewBatch: ReadReviewBatch,
  client: ClientImpl,
  command: Command,
  options: SendOptions,
): Effect.Effect<Receipt, Refusal> => {
  const commandId = options?.commandId;
  if (commandId === undefined) {
    return send(client, command, options);
  }

  return Effect.gen(function* () {
    const maybeActor = yield* Effect.serviceOption(CurrentActor);
    if (Option.isNone(maybeActor)) {
      return yield* new NotSignedIn();
    }

    const principal = principalOf(maybeActor.value);

    return principal === null
      ? yield* send(client, command, options)
      : yield* sendAsCaller(readReviewBatch, client, {
          command,
          actor: maybeActor.value,
          commandId,
          principal,
        });
  });
};

/** Whether the caller may write this post. Only they learn anything about it or its workspace. */
const mayWritePost = (command: CreatePost | UpdatePost): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const maybeActor = yield* Effect.serviceOption(CurrentActor);
    if (Option.isNone(maybeActor)) {
      return false;
    }
    const maybeAccess = yield* requireWorkspaceAccess(
      command.workspaceId,
      "workspace:write",
      "workspace:write",
    ).pipe(Effect.provideService(CurrentActor, maybeActor.value), Effect.option);

    return Option.isSome(maybeAccess);
  });

/**
 * Refuses more post content than `WorkspacePosts` can list. The list is read as it is stored, so it
 * may miss the last changes; `fitWorkspacePosts` keeps it within its limit whatever gets through.
 */
const requireRoomForPost = (
  readView: ReadView,
  command: CreatePost | UpdatePost,
): Effect.Effect<void, WorkspacePostsFull> =>
  Effect.gen(function* () {
    const { state } = yield* readView(WorkspacePosts.viewName, command.workspaceId);
    if (!isStoredPostList(state)) {
      return;
    }

    const { parts, targets, title } = command;
    const added = yield* encodePostContent({ parts, targets, title }).pipe(Effect.orDie);
    if (openPostsLength(state.posts, command.postId) + added.length > maxOpenPostsLength) {
      return yield* new WorkspacePostsFull({
        reason:
          "The open posts of this workspace hold as much text as Peal can keep. Publish or cancel some of them, then try again.",
      });
    }
  });

/**
 * Refuses options no network receives. An option the post was already stored with may stay on the
 * same account, so a post saved before this rule can still be edited.
 */
const requireSentOptions = (
  unsentByPlatform: UnsentTargetOptions,
  client: ClientImpl,
  command: CreatePost | UpdatePost,
): Effect.Effect<void, PostOptionNotSent> =>
  Effect.gen(function* () {
    const unsent = command.targets.flatMap(({ options, platform, socialAccountId, targetId }) =>
      unsentOptionsIn(options, unsentByPlatform).map((found) => ({
        ...found,
        platform,
        socialAccountId,
        targetId,
      })),
    );
    if (Array.isReadonlyArrayEmpty(unsent)) {
      return;
    }

    const state = isUpdatePost(command) ? yield* client.get(command.postId) : undefined;
    const stored =
      isPostState(state) && state._tag === "Existing" && state.workspaceId === command.workspaceId
        ? Object.values(state.targets).map(({ spec }) => spec)
        : [];
    const refused = unsent.find(
      ({ option, socialAccountId }) =>
        !stored.some(
          (target) =>
            target.socialAccountId === socialAccountId && option in (target.options ?? {}),
        ),
    );
    if (refused !== undefined) {
      return yield* new PostOptionNotSent({
        option: refused.option,
        platform: refused.platform,
        reason: refused.message,
        targetId: refused.targetId,
      });
    }
  });

const requirePublishablePost = (
  unsentByPlatform: UnsentTargetOptions,
  readView: ReadView,
  client: ClientImpl,
  command: Command,
): Effect.Effect<void, PostOptionNotSent | WorkspacePostsFull> =>
  Effect.gen(function* () {
    if ((isCreatePost(command) || isUpdatePost(command)) && (yield* mayWritePost(command))) {
      yield* requireSentOptions(unsentByPlatform, client, command);
      yield* requireRoomForPost(readView, command);
    }
  });

interface ResolvedPartMediaForValidation {
  readonly hasUnresolvedMedia: boolean;
  readonly media: readonly MediaAttachmentMeta[];
}

const resolvePartMediaForValidation = (
  part: {
    readonly altTextByMediaId?: Readonly<Record<string, string>> | undefined;
    readonly mediaIds: readonly string[];
  },
  assetsById: ReadonlyMap<string, MediaAssetRecord>,
): ResolvedPartMediaForValidation => {
  const media: MediaAttachmentMeta[] = [];
  let hasUnresolvedMedia = false;

  for (const mediaId of part.mediaIds) {
    const asset = assetsById.get(mediaId);
    if (asset === undefined) {
      hasUnresolvedMedia = true;
      continue;
    }
    if (!isMediaType(asset.contentType)) {
      continue;
    }
    const trimmedAlt = part.altTextByMediaId?.[mediaId]?.trim();
    media.push({
      ...(trimmedAlt !== undefined && trimmedAlt.length > 0 ? { altText: trimmedAlt } : {}),
      byteSize: asset.byteSize,
      contentType: asset.contentType,
    });
  }

  return { hasUnresolvedMedia, media };
};

type ExistingPostState = Extract<PostState, { readonly _tag: "Existing" }>;

const isSchedulablePostStatus = (status: PostStatus): boolean =>
  status !== "cancelled" &&
  status !== "published" &&
  status !== "publishing" &&
  status !== "unconfirmed";

const loadSchedulablePostForValidation = (
  client: ClientImpl,
  command: SchedulePost,
): Effect.Effect<ExistingPostState | undefined> =>
  Effect.gen(function* () {
    const maybeActor = yield* Effect.serviceOption(CurrentActor);
    if (Option.isNone(maybeActor)) {
      return undefined;
    }

    const maybeAccess = yield* requireWorkspaceAccess(
      command.workspaceId,
      "workspace:publish",
      "workspace:publish",
    ).pipe(Effect.provideService(CurrentActor, maybeActor.value), Effect.option);
    if (Option.isNone(maybeAccess)) {
      return undefined;
    }

    const state = yield* client.get(command.postId);
    if (
      !isPostState(state) ||
      state._tag !== "Existing" ||
      state.workspaceId !== command.workspaceId ||
      !isSchedulablePostStatus(state.status)
    ) {
      return undefined;
    }

    if (command.revision !== undefined && command.revision !== state.revision) {
      return undefined;
    }

    const isHumanSession =
      maybeActor.value._tag === "Member" && maybeActor.value.via._tag === "Session";
    const approvedByHuman =
      state.approvedByHuman || (command.revision !== undefined && isHumanSession);

    return !approvedByHuman && requiresHumanApprovalForTargets(state.targets) ? undefined : state;
  });

const effectivePartsOf = (
  state: ExistingPostState,
  target: ExistingPostState["targets"][string],
) =>
  target.spec.overrideParts !== undefined &&
  Array.isReadonlyArrayNonEmpty(target.spec.overrideParts)
    ? target.spec.overrideParts
    : state.parts;

const loadPostMediaAssets = (
  maybeLayerStore: Option.Option<OperationalStore["Service"]>,
  input: {
    readonly activeTargets: readonly ExistingPostState["targets"][string][];
    readonly state: ExistingPostState;
    readonly workspaceId: string;
  },
): Effect.Effect<ReadonlyMap<string, MediaAssetRecord>> =>
  Effect.gen(function* () {
    const uniqueMediaIds = new Set<string>();
    for (const target of input.activeTargets) {
      for (const part of effectivePartsOf(input.state, target)) {
        for (const mediaId of part.mediaIds) {
          uniqueMediaIds.add(mediaId);
        }
      }
    }

    const assetsById = new Map<string, MediaAssetRecord>();
    if (uniqueMediaIds.size === 0) {
      return assetsById;
    }

    const maybeCallStore = yield* Effect.serviceOption(OperationalStore);
    const maybeStore = Option.isSome(maybeCallStore) ? maybeCallStore : maybeLayerStore;
    if (Option.isNone(maybeStore)) {
      return assetsById;
    }

    const loadedAssets = yield* maybeStore.value
      .listMediaAssetsByIds(input.workspaceId, [...uniqueMediaIds])
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning(
            `SchedulePost media lookup unavailable for ${input.workspaceId}: ${error.message}`,
          ).pipe(Effect.as([] as readonly MediaAssetRecord[])),
        ),
      );
    for (const asset of loadedAssets) {
      assetsById.set(asset.mediaAssetId, asset);
    }

    return assetsById;
  });

const collectScheduledTargetIssues = (input: {
  readonly assetsById: ReadonlyMap<string, MediaAssetRecord>;
  readonly seenXTextKeys: Set<string>;
  readonly state: ExistingPostState;
  readonly target: ExistingPostState["targets"][string];
}): readonly PostValidationIssue[] => {
  const { assetsById, seenXTextKeys, state, target } = input;
  const { firstComment, options, platform, targetId } = target.spec;
  const effectiveParts = effectivePartsOf(state, target);
  const issues: PostValidationIssue[] = [];

  if (platform === "x") {
    const xTextKey = effectiveParts.map((part) => part.text.trim()).join("\n");
    if (xTextKey.length > 0 && seenXTextKeys.has(xTextKey)) {
      issues.push({
        code: "X_CROSS_ACCOUNT_DUPLICATE",
        message:
          "Multiple X targets share identical copy. X Automation Rules prohibit posting identical content across multiple X accounts; tailor each X target's copy.",
        partIndex: 0,
        platform,
        targetId,
      });
    } else if (xTextKey.length > 0) {
      seenXTextKeys.add(xTextKey);
    }
  }

  const resolvedParts = effectiveParts.map((part) => ({
    ...resolvePartMediaForValidation(part, assetsById),
    rawMediaCount: part.mediaIds.length,
    text: part.text,
  }));
  const primaryMedia = resolvedParts[0];
  const mediaTypes =
    primaryMedia !== undefined && !primaryMedia.hasUnresolvedMedia
      ? primaryMedia.media.map((item) => item.contentType)
      : undefined;

  for (const optionIssue of validateTargetOptions(options, {
    mediaTypes,
    partCount: effectiveParts.length,
    text: effectiveParts[0]?.text,
  })) {
    issues.push({
      code: optionIssue.code,
      message: optionIssue.message,
      partIndex: 0,
      platform,
      targetId,
    });
  }

  const targetIssues = validatePostForTarget({
    firstComment,
    options,
    parts: resolvedParts.map(({ media, text }) => ({ media, text })),
    platform,
  });

  for (const issue of targetIssues) {
    const part = resolvedParts[issue.partIndex];
    const skipUnresolvedMediaRequired =
      issue.code === "media_required" &&
      part !== undefined &&
      part.rawMediaCount > 0 &&
      part.hasUnresolvedMedia;
    if (!skipUnresolvedMediaRequired) {
      issues.push({
        code: issue.code,
        message: issue.message,
        partIndex: issue.partIndex,
        platform,
        targetId,
      });
    }
  }

  return issues;
};

/**
 * Validates every non-published target against platform text, media, follow-up, and target-option
 * rules before `SchedulePost` commits, returning HTTP 422 (`PostValidationFailed`) while keeping
 * `Post.aggregate.ts` under the Z3 path limit.
 */
const requireValidScheduledPost = (
  maybeLayerStore: Option.Option<OperationalStore["Service"]>,
  client: ClientImpl,
  command: Command,
): Effect.Effect<void, PostValidationFailed> =>
  Effect.gen(function* () {
    if (!isSchedulePost(command)) {
      return;
    }

    const state = yield* loadSchedulablePostForValidation(client, command);
    if (state === undefined) {
      return;
    }

    const activeTargets = Object.values(state.targets).filter(
      (target) => target.status !== "published" && target.status !== "cancelled",
    );
    if (Array.isReadonlyArrayEmpty(activeTargets)) {
      return;
    }

    const assetsById = yield* loadPostMediaAssets(maybeLayerStore, {
      activeTargets,
      state,
      workspaceId: command.workspaceId,
    });

    const seenXTextKeys = new Set<string>();
    const issues = activeTargets.flatMap((target) =>
      collectScheduledTargetIssues({ assetsById, seenXTextKeys, state, target }),
    );
    const [firstIssue] = issues;
    if (firstIssue !== undefined) {
      return yield* new PostValidationFailed({
        issues: issues.slice(0, maxScheduledValidationIssues),
        reason: firstIssue.message,
      });
    }
  });

const mayRegisterWebhook = (command: RegisterWebhookEndpoint): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const maybeActor = yield* Effect.serviceOption(CurrentActor);
    if (Option.isNone(maybeActor)) {
      return false;
    }
    const maybeAccess = yield* requireHumanOwner(
      command.workspaceId,
      "register a webhook endpoint",
    ).pipe(Effect.provideService(CurrentActor, maybeActor.value), Effect.option);

    return Option.isSome(maybeAccess);
  });

/** Rejects private, loopback, metadata, or credentialed webhook URLs immediately at registration. */
const requireValidWebhookUrl = (command: Command): Effect.Effect<void, Forbidden> =>
  Effect.gen(function* () {
    if (!isRegisterWebhookEndpoint(command) || !(yield* mayRegisterWebhook(command))) {
      return;
    }

    yield* validateOutboundUrl(command.url).pipe(
      Effect.mapError(
        (error) =>
          new Forbidden({
            reason: `Webhook URL is not allowed: ${error.reason}`,
          }),
      ),
    );
  });

const guardClient = (
  unsentByPlatform: UnsentTargetOptions,
  maybeStore: Option.Option<OperationalStore["Service"]>,
  readReviewBatch: ReadReviewBatch,
  readView: ReadView,
  client: ClientImpl,
): ClientImpl => ({
  ...client,
  send: (command, options) =>
    requirePublishablePost(unsentByPlatform, readView, client, command).pipe(
      Effect.andThen(requireValidScheduledPost(maybeStore, client, command)),
      Effect.andThen(requireValidWebhookUrl(command)),
      Effect.andThen(requireRoomInList(readView, command)),
      Effect.andThen(redactWebhookRegistration(command)),
      Effect.flatMap((guardedCommand) =>
        sendGuarded(readReviewBatch, client, guardedCommand, options),
      ),
      Effect.tap((receipt) => Effect.flatMap(AfterCommit, (afterCommit) => afterCommit(receipt))),
    ),
});

/**
 * Makes a caller-supplied `commandId` safe to answer from a stored receipt, for every surface that
 * serves the hosted model (`/v1`, `/rpc`, `/api/mcp` and in-process clients). An id belongs to the
 * caller who chose it, and a resend is authorized again before the first answer is returned.
 * Policies send through their aggregate, not through here.
 */
export const CommandGuardLive: Layer.Layer<Internals, never, Internals> = Layer.effect(
  Internals,
  Effect.gen(function* () {
    const internals = yield* Internals;
    const unsentByPlatform = yield* UnsentOptions;
    const maybeStore = yield* Effect.serviceOption(OperationalStore);
    const readReviewBatch: ReadReviewBatch = (id) =>
      internals.commands.get(CreateReviewBatch.tag)?.get(id) ??
      Effect.die("The model hosts no review batches");
    const readView: ReadView = (view, key) =>
      internals.views.get(view)?.read(key) ?? Effect.die(`The model hosts no view "${view}"`);

    return {
      ...internals,
      commands: new Map(
        [...internals.commands].map(
          ([tag, client]) =>
            [
              tag,
              guardClient(unsentByPlatform, maybeStore, readReviewBatch, readView, client),
            ] as const,
        ),
      ),
    };
  }),
);
