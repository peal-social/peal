import * as Domain from "@alchemy.run/domain";
import type { Any as AnyAggregate, ClientImpl } from "@alchemy.run/domain/Aggregate";
import { predict, targetOf } from "@alchemy.run/domain/Aggregate";
import { Internals } from "@alchemy.run/domain/Model";
import type { ViewStore } from "@alchemy.run/domain/Platform";
import type { Actor } from "@peal/domain";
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
  PostStatus,
  RecordReviewDecision,
  requireInteractiveHumanOwner,
  requireReviewAccess,
  requireWorkspaceAccess,
  ReviewBatchState,
  RollbackAdChange,
  UpdatePost,
  WorkspacePosts,
  WorkspacePostsFull,
  WorkspaceState,
} from "@peal/domain";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { sha256Hex } from "../db/OperationalStore.ts";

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
const isUpdatePost = Schema.is(UpdatePost);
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
type ReadWorkspacePosts = ViewStore["read"];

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
  command: Command,
  actor: Actor,
  commandId: string,
  principal: string,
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
    const actor = yield* Effect.serviceOption(CurrentActor);
    if (Option.isNone(actor)) {
      return yield* new NotSignedIn();
    }

    const principal = principalOf(actor.value);

    return principal === null
      ? yield* send(client, command, options)
      : yield* sendAsCaller(readReviewBatch, client, command, actor.value, commandId, principal);
  });
};

/**
 * Refuses more post content than `WorkspacePosts` can list. The list is read as it is stored, so it
 * may miss the last changes; `fitWorkspacePosts` keeps it within its limit whatever gets through.
 */
const requireRoomForPost = (
  readWorkspacePosts: ReadWorkspacePosts,
  command: Command,
): Effect.Effect<void, WorkspacePostsFull> =>
  Effect.gen(function* () {
    if (!isCreatePost(command) && !isUpdatePost(command)) {
      return;
    }

    // Only someone who may write the post learns how full the workspace is.
    const actor = yield* Effect.serviceOption(CurrentActor);
    if (Option.isNone(actor)) {
      return;
    }
    const access = yield* requireWorkspaceAccess(
      command.workspaceId,
      "workspace:write",
      "workspace:write",
    ).pipe(Effect.provideService(CurrentActor, actor.value), Effect.option);
    if (Option.isNone(access)) {
      return;
    }

    const { state } = yield* readWorkspacePosts(command.workspaceId);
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

const guardClient = (
  readReviewBatch: ReadReviewBatch,
  readWorkspacePosts: ReadWorkspacePosts,
  client: ClientImpl,
): ClientImpl => ({
  ...client,
  send: (command, options) =>
    requireRoomForPost(readWorkspacePosts, command).pipe(
      Effect.andThen(sendGuarded(readReviewBatch, client, command, options)),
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
  Effect.map(Internals, (internals) => {
    const readReviewBatch: ReadReviewBatch = (id) =>
      internals.commands.get(CreateReviewBatch.tag)?.get(id) ??
      Effect.die("The model hosts no review batches");
    const readWorkspacePosts: ReadWorkspacePosts = (workspaceId) =>
      internals.views.get(WorkspacePosts.viewName)?.read(workspaceId) ??
      Effect.die("The model hosts no list of posts");

    return {
      ...internals,
      commands: new Map(
        [...internals.commands].map(
          ([tag, client]) =>
            [tag, guardClient(readReviewBatch, readWorkspacePosts, client)] as const,
        ),
      ),
    };
  }),
);
