import * as Domain from "@alchemy.run/domain";
import type { Any as AnyAggregate, ClientImpl } from "@alchemy.run/domain/Aggregate";
import { predict, targetOf } from "@alchemy.run/domain/Aggregate";
import { Internals } from "@alchemy.run/domain/Model";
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
  PostOptionNotSent,
  PostState,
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
import type { UnsentTargetOptions } from "@peal/shared/TargetOptions";
import { unsentOptionsIn } from "@peal/shared/TargetOptions";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { sha256Hex } from "../db/OperationalStore.ts";
import { UnsentOptions } from "./UnsentOptions.ts";
import type { ReadView } from "./WorkspaceLists.ts";
import { requireRoomInList } from "./WorkspaceLists.ts";
import type { PostRoomReservation, WorkspacePostsBudgetShape } from "./WorkspacePostsBudget.ts";
import { noopPostRoomReservation, WorkspacePostsBudget } from "./WorkspacePostsBudget.ts";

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
const isPostState = Schema.is(PostState);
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

/** Whether the caller may write this post. Only they learn anything about it or its workspace. */
const mayWritePost = (command: CreatePost | UpdatePost): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const actor = yield* Effect.serviceOption(CurrentActor);
    if (Option.isNone(actor)) {
      return false;
    }
    const access = yield* requireWorkspaceAccess(
      command.workspaceId,
      "workspace:write",
      "workspace:write",
    ).pipe(Effect.provideService(CurrentActor, actor.value), Effect.option);

    return Option.isSome(access);
  });

const reservePostRoom = (
  budget: Option.Option<WorkspacePostsBudgetShape>,
  command: CreatePost | UpdatePost,
  bytes: number,
): PostRoomReservation =>
  Option.isSome(budget)
    ? budget.value.reserve(command.workspaceId, command.postId, bytes)
    : noopPostRoomReservation;

const finalizePostRoom = (
  reservation: PostRoomReservation,
  exit: Exit.Exit<Receipt, Refusal>,
): void => {
  if (Exit.isSuccess(exit) && exit.value.events.length > 0) {
    reservation.commit(exit.value.version);
    return;
  }
  reservation.release();
};

/**
 * Refuses more post content than `WorkspacePosts` can list. Uses the cached `WorkspacePostsBudget`
 * (including in-flight accepted post reservations so sequential default-consistency writes cannot
 * overshoot past the 8 MiB hard cap) for O(1) admission checks. Whenever the fast path would
 * refuse, re-reads through `readView` (draining the view's `InputGate`) before returning
 * `WorkspacePostsFull` so an in-flight cancel or publish cannot trigger a false refusal.
 */
const requireRoomForPost = (
  readView: ReadView,
  budget: Option.Option<WorkspacePostsBudgetShape>,
  command: CreatePost | UpdatePost,
): Effect.Effect<PostRoomReservation, WorkspacePostsFull> =>
  Effect.gen(function* () {
    const { parts, targets, title } = command;
    const added = yield* encodePostContent({ parts, targets, title }).pipe(Effect.orDie);

    const fastOpenLength = Option.flatMap(budget, (service) =>
      service.openPostsLength(command.workspaceId, command.postId),
    );
    if (
      Option.isSome(fastOpenLength) &&
      fastOpenLength.value + added.length <= maxOpenPostsLength
    ) {
      return reservePostRoom(budget, command, added.length);
    }

    const { state } = yield* readView(WorkspacePosts.viewName, command.workspaceId);
    if (!isStoredPostList(state)) {
      return reservePostRoom(budget, command, added.length);
    }

    const pendingBytes = Option.isSome(budget)
      ? budget.value.pendingBytesExcluding(command.workspaceId, state.posts, command.postId)
      : 0;
    if (
      openPostsLength(state.posts, command.postId) + pendingBytes + added.length >
      maxOpenPostsLength
    ) {
      return yield* new WorkspacePostsFull({
        reason:
          "The open posts of this workspace hold as much text as Peal can keep. Publish or cancel some of them, then try again.",
      });
    }

    return reservePostRoom(budget, command, added.length);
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
    if (unsent.length === 0) {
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

const sendReservedPost = (
  readView: ReadView,
  budget: Option.Option<WorkspacePostsBudgetShape>,
  command: CreatePost | UpdatePost,
  execute: Effect.Effect<Receipt, Refusal>,
): Effect.Effect<Receipt, Refusal> =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const reservation = yield* restore(requireRoomForPost(readView, budget, command));

      return yield* restore(execute).pipe(
        Effect.onExit((exit) => Effect.sync(() => finalizePostRoom(reservation, exit))),
      );
    }),
  );

const sendPublishablePost = (
  unsentByPlatform: UnsentTargetOptions,
  readView: ReadView,
  budget: Option.Option<WorkspacePostsBudgetShape>,
  client: ClientImpl,
  command: CreatePost | UpdatePost,
  execute: Effect.Effect<Receipt, Refusal>,
): Effect.Effect<Receipt, Refusal> =>
  Effect.gen(function* () {
    const allowed = yield* mayWritePost(command);
    if (!allowed) {
      return yield* execute;
    }
    yield* requireSentOptions(unsentByPlatform, client, command);

    return yield* sendReservedPost(readView, budget, command, execute);
  });

const guardClient = (
  unsentByPlatform: UnsentTargetOptions,
  readReviewBatch: ReadReviewBatch,
  readView: ReadView,
  budget: Option.Option<WorkspacePostsBudgetShape>,
  client: ClientImpl,
): ClientImpl => ({
  ...client,
  send: (command, options) => {
    const execute = requireRoomInList(readView, command).pipe(
      Effect.andThen(sendGuarded(readReviewBatch, client, command, options)),
      Effect.tap((receipt) => Effect.flatMap(AfterCommit, (afterCommit) => afterCommit(receipt))),
    );

    return isCreatePost(command) || isUpdatePost(command)
      ? sendPublishablePost(unsentByPlatform, readView, budget, client, command, execute)
      : execute;
  },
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
    const budget = yield* Effect.serviceOption(WorkspacePostsBudget);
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
              guardClient(unsentByPlatform, readReviewBatch, readView, budget, client),
            ] as const,
        ),
      ),
    };
  }),
);
