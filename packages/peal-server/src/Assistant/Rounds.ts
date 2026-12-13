import * as Domain from "@alchemy.run/domain";
import type { Internals } from "@alchemy.run/domain/Model";
import { AiError, LanguageModel, Prompt } from "effect/ai";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { ownerOf } from "peal-ai/Letter";
import { languageModelOf, withFallbackLanguageModel, Writer, writerOptions } from "peal-ai/Models";
import { InternalApi as AssistantInternalApi } from "peal-domain-assistant/InternalApi.api";
import type { Source } from "peal-domain-assistant/Request/Regime";
import { RequestId } from "peal-domain-assistant/Request/Request.id";
import type { Terms } from "peal-domain-assistant/Request/Terms.middleware";
import type { Actor } from "peal-domain-shared/Actor";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { Session } from "peal-domain-shared/Session.middleware";
import type { UserId } from "peal-domain-shared/User.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { agentMember, trusting } from "../Agent/Acting.ts";
import { randomUuid } from "../RandomIds.ts";
import { ProviderKeys } from "./ProviderKeys.ts";
import { ServerModels } from "./ServerModels.ts";

/**
 * Whose a session's rounds are: a conversation's person (read again at
 * each round, as their agent), or the member a writing request was made
 * by. Keyed by what the session's first message names (`peal-ai/Letter`).
 */
export type Owner =
  | {
      readonly _tag: "Desk";
      readonly workspaceId: WorkspaceId;
      readonly userId: UserId;
      readonly conversationId: string;
    }
  | { readonly _tag: "Member"; readonly actor: Actor };

/** Why the assistant refused a round, in its own words: a rejection's tag and fields. */
export type Refusal = {
  readonly _tag: string;
  readonly [key: string]: Schema.Json | DateTime.Utc | undefined;
};

/**
 * The owners of the sessions this server runs, and the last refusal each
 * met, for the route that asked to say why. In this process's memory, as
 * the sessions are: a session whose owner this process does not know
 * (one resumed after a restart from a sessions file) has its rounds
 * refused until it is told something again.
 */
export class Owners extends Context.Service<
  Owners,
  {
    readonly put: (key: string, owner: Owner) => Effect.Effect<void>;
    readonly get: (key: string) => Effect.Effect<Option.Option<Owner>>;
    readonly forget: (key: string) => Effect.Effect<void>;
    readonly refuse: (key: string, refusal: Refusal) => Effect.Effect<void>;
    /** The refusal the owner's last round met, once: read, it is gone. */
    readonly take: (key: string) => Effect.Effect<Option.Option<Refusal>>;
  }
>()("Peal/Assistant/Owners") {}

export const OwnersLive = Layer.sync(Owners, () => {
  const owners = new Map<string, Owner>();
  const refusals = new Map<string, Refusal>();
  return {
    put: (key, owner) => Effect.sync(() => void owners.set(key, owner)),
    get: (key) => Effect.sync(() => Option.fromUndefinedOr(owners.get(key))),
    forget: (key) =>
      Effect.sync(() => {
        owners.delete(key);
        refusals.delete(key);
      }),
    refuse: (key, refusal) => Effect.sync(() => void refusals.set(key, refusal)),
    take: (key) =>
      Effect.sync(() => {
        const refusal = refusals.get(key);
        refusals.delete(key);
        return Option.fromUndefinedOr(refusal);
      }),
  };
});

/**
 * Where the assistant model is hosted: the context its host was built in
 * (its internals and its `Terms` middleware), for the requests `Rounds`
 * opens as each round's member.
 */
export type AssistantHostServices = Internals | Terms;

export class AssistantHost extends Context.Service<
  AssistantHost,
  Context.Context<AssistantHostServices>
>()("Peal/Assistant/AssistantHost") {}

/**
 * The server's own text model, as a language model: from `ServerModels`
 * in the server ({@link ServerWriterLive}), a scripted one in tests. None
 * when the server has none: its requests are then `Off`, and never reach
 * a model.
 */
export class ServerWriter extends Context.Service<
  ServerWriter,
  Option.Option<LanguageModel.LanguageModel>
>()("Peal/Assistant/ServerWriter") {}

export const ServerWriterLive = Layer.effect(
  ServerWriter,
  Effect.gen(function* () {
    const { text, textFallback } = yield* ServerModels;
    if (Option.isNone(text)) return Option.none<LanguageModel.LanguageModel>();
    const primaryBuilt = yield* Layer.build(languageModelOf(text.value));
    const primary = Context.get(primaryBuilt, LanguageModel.LanguageModel);
    const fallbackOpt = textFallback ?? Option.none();
    if (Option.isNone(fallbackOpt)) return Option.some(primary);
    const fallbackBuilt = yield* Layer.build(languageModelOf(fallbackOpt.value));

    const fallback = Context.get(fallbackBuilt, LanguageModel.LanguageModel);
    return Option.some(withFallbackLanguageModel(primary, fallback));
  }),
);

/** The first user message's text of a round: where its letter is. */
const firstUserText = (prompt: Prompt.RawInput): string => {
  const message = Prompt.make(prompt).content.find((one) => one.role === "user");
  if (message === undefined || message.role !== "user") return "";
  return message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
};

const refused = (description: string) =>
  AiError.make({
    module: "Peal",
    method: "round",
    reason: AiError.UnknownError.make({ description }),
  });

/**
 * The `Writer`'s language model: each round a session asks of it is one
 * counted request of the assistant, opened before the model is asked and
 * closed with how it ended, as the round's member.
 *
 * 1. The round's owner is read from its first message's letter; a round
 *    nobody owns is refused.
 * 2. The member is the conversation's person with what their role holds
 *    now (as their agent), or the member who made the writing request.
 * 3. `OpenRequest` (`text`), as that member, in the workspace's pool and
 *    today; `Outdated` names the pool and the day, and it is sent again
 *    once with them. A refusal (no quota, no model, busy) is kept for the
 *    owner (`Owners.take`) and the round fails.
 * 4. The source it replies answers: the server's model, or the workspace's
 *    own provider with its key opened for this round alone, never the
 *    server's in its place. A key that no longer opens closes the request
 *    as `unreachable` (given back).
 * 5. `CloseRequest`: `produced`, or `failed` (counted, forgiven on a
 *    meter) when the model failed or the caller went away.
 *
 * Nothing of a prompt, an answer or a key is logged.
 */
export const RoundsLive = Layer.effect(
  LanguageModel.LanguageModel,
  Effect.gen(function* () {
    const owners = yield* Owners;
    const keys = yield* ProviderKeys;
    const serverModel = yield* ServerWriter;
    const host = yield* AssistantHost;
    const accessContext = yield* Effect.context<Domain.Api.ClientKey<"access-internal">>();

    /** The member a round is asked as, now. */
    const memberOf = (owner: Owner) =>
      owner._tag === "Member"
        ? Effect.succeedSome(owner.actor)
        : agentMember(owner.workspaceId, owner.userId, owner.conversationId).pipe(
            Effect.provide(accessContext),
          );

    /** The assistant's internal client, as `actor`, for one round. */
    const internalAs = (actor: Actor) =>
      AssistantInternalApi.pipe(
        Domain.protocolInProcess,
        Layer.build,
        Effect.flatMap((protocol) => Effect.provide(AssistantInternalApi.client, protocol)),
        Effect.provideService(Session, trusting(actor)),
        Effect.provideContext(host),
      );

    /** Open the round's request and find the model that answers it; in the round's scope. */
    const open = (prompt: Prompt.RawInput) =>
      Effect.gen(function* () {
        const key = Option.getOrUndefined(ownerOf(firstUserText(prompt)));
        if (key === undefined) return yield* refused("no owner");
        const owner = yield* owners.get(key);
        if (Option.isNone(owner)) return yield* refused("no owner");
        const actor = yield* memberOf(owner.value);
        if (Option.isNone(actor) || actor.value._tag !== "Member") {
          yield* owners.refuse(key, { _tag: "WorkspaceNotFound" });
          return yield* refused("WorkspaceNotFound");
        }
        const member = actor.value;
        const assistant = yield* internalAs(member);
        const ask = (poolId: WorkspaceId, day: string) =>
          Effect.gen(function* () {
            const id = yield* randomUuid;
            const requestId = RequestId.make(id);
            const reply = yield* assistant.OpenRequest(
              {
                requestId,
                workspaceId: member.workspaceId,
                poolId,
                day: day as never,
                use: "text",
              },
              { commandId: `open:${requestId}`, consistency: "strong" },
            );

            return { requestId, reply };
          });
        const now = yield* DateTime.now;
        const today = calendarDayOf(now);
        const { requestId, reply } = yield* ask(member.workspaceId, today).pipe(
          Effect.catchTag("Outdated", ({ poolId, day }) => ask(poolId, day)),
          Effect.catch((rejection: { readonly _tag: string }) =>
            Effect.flatMap(owners.refuse(key, { ...rejection, _tag: rejection._tag }), () =>
              refused(rejection._tag),
            ),
          ),
        );
        const close = (outcome: "produced" | "unreachable" | "failed") =>
          assistant
            .CloseRequest(
              { requestId, outcome },
              { commandId: `close:${requestId}`, consistency: "strong" },
            )
            .pipe(Effect.orDie, Effect.asVoid);
        const model = yield* modelFor(member.workspaceId, reply.reply.source);
        if (Option.isNone(model)) {
          yield* close("unreachable");
          return yield* refused("keyUnreadable");
        }

        return { model: model.value, close };
      });

    /** The model a source names: the server's, or the workspace's own with its key opened now. */
    const modelFor = (workspaceId: WorkspaceId, source: Source) =>
      Effect.gen(function* () {
        if (source._tag === "Server") return serverModel;
        const key = yield* keys.open(
          workspaceId,
          source.provider,
          source.address,
          source.keyGeneration,
        );
        if (Option.isNone(key)) return Option.none<LanguageModel.LanguageModel>();
        const built = yield* Layer.build(
          languageModelOf({
            provider: source.provider,
            address: source.address,
            model: source.model,
            key: key.value,
          }),
        );

        return Option.some(Context.get(built, LanguageModel.LanguageModel));
      });

    const counted = <A, E, R>(
      prompt: Prompt.RawInput,
      run: (model: LanguageModel.LanguageModel) => Effect.Effect<A, E, R>,
    ) =>
      Effect.scoped(
        Effect.gen(function* () {
          const { model, close } = yield* open(prompt);
          const exit = yield* Effect.exit(run(model));
          yield* close(Exit.isSuccess(exit) ? "produced" : "failed");
          return yield* exit;
        }),
      );

    const countedStream = <A, E, R>(
      prompt: Prompt.RawInput,
      run: (model: LanguageModel.LanguageModel) => Stream.Stream<A, E, R>,
    ) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const scope = yield* Scope.make();
          const opened = yield* open(prompt).pipe(
            Scope.provide(scope),
            Effect.onError(() => Scope.close(scope, Exit.void)),
          );

          return run(opened.model).pipe(
            Stream.onExit((exit) =>
              opened
                .close(Exit.isSuccess(exit) ? "produced" : "failed")
                .pipe(Effect.ensuring(Scope.close(scope, Exit.void))),
            ),
          );
        }),
      );

    const service: LanguageModel.LanguageModel = {
      [LanguageModel.TypeId]: LanguageModel.TypeId,
      generateText: (options: any) =>
        counted(options.prompt, (model) => model.generateText(options)),
      generateObject: (options) =>
        counted(options.prompt, (model) => model.generateObject(options)) as never,
      streamText: (options: any) =>
        countedStream(options.prompt, (model) => model.streamText(options)),
    };
    return service;
  }),
);

/** The `Writer` backed by {@link RoundsLive}: what the processes' harness runs on. */
export const WriterLive = Writer.layer(RoundsLive, writerOptions);
