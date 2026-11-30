import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Gate } from "peal-domain-social-accounts/Gate";
import { Responder } from "peal-domain-publishing/FollowUps/Responder.external";
import { ownRefusalCodes } from "peal-domain-publishing/Send/RefusalCodes";
import { BadRequest } from "peal-domain-publishing/Send/BadRequest.rejection";
import { Platform } from "peal-domain-publishing/Send/Platform.external";
import { PlatformUnavailable } from "peal-domain-publishing/Send/PlatformUnavailable.rejection";
import { TokenExpired } from "peal-domain-publishing/Send/TokenExpired.rejection";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { type PlatformAdapter, PlatformAdapters, type Refusal } from "../SocialAccounts/PlatformAdapters.ts";
import type { Secret } from "../SocialAccounts/TokenVault.ts";
import { TokenVault } from "../SocialAccounts/TokenVault.ts";
import { OutgoingReader } from "./OutgoingReader.ts";

/** The social account's adapter and token in force, inside its gate. */
interface Granted {
  readonly adapter: PlatformAdapter;
  readonly secret: Secret;
}

/**
 * The social accounts' gate, as the publishing model's ports call platforms: one
 * call at a time per social account. Inside it, the call reads the social account's
 * `Access` (whose it is, whether it may be used) and the token in force,
 * and hands them to the platform's adapter. Peal's own refusals come
 * first, before any platform is asked, with the codes the old server
 * stored: a social account gone or never admitted is `socialAccountDisconnected`, one
 * turned off `socialAccountDisabled`, one waiting for a reconnect a refused
 * token. A platform without an adapter, a social account with no token set, or
 * a gate that did not take the call is unavailable: nothing was sent. A
 * call the gate lost after taking it is a defect, which each caller reads
 * as a call that may have reached the platform.
 */
export class PlatformGate extends Context.Service<
  PlatformGate,
  {
    readonly through: <A>(
      socialAccountId: SocialAccountId,
      call: (granted: Granted) => Effect.Effect<A, Refusal>,
    ) => Effect.Effect<A, Refusal>;
  }
>()("Peal/Publishing/PlatformGate") {}

export const PlatformGateLive = Layer.effect(
  PlatformGate,
  Effect.gen(function* () {
    const gate = yield* Gate;
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    const adapters = yield* PlatformAdapters;
    const vault = yield* TokenVault;
    return PlatformGate.of({
      through: (socialAccountId, call) =>
        gate
          .serial(
            socialAccountId,
            Effect.gen(function* () {
              const access = yield* socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(Effect.orDie);
              if (access === null || access._tag !== "Connected") {
                return yield* new BadRequest({ code: ownRefusalCodes.socialAccountDisconnected });
              }
              if (access.disabled) return yield* new BadRequest({ code: ownRefusalCodes.socialAccountDisabled });
              if (access.reconnectNeeded) return yield* new TokenExpired();
              const adapter = adapters.of(access.platform);
              if (adapter === undefined) return yield* new PlatformUnavailable({ code: "noAdapter" });
              const set = yield* vault.current(socialAccountId);
              if (Option.isNone(set)) return yield* new PlatformUnavailable({ code: "noToken" });
              return yield* call({ adapter, secret: set.value.secret });
            }),
          )
          .pipe(
            Effect.catchTag("NotTaken", () => Effect.fail(new PlatformUnavailable({ code: "gateNotTaken" }))),
            Effect.catchTag("Lost", () => Effect.die(new Error("the gate lost the call"))),
          ),
    });
  }),
);

/** What a call may have done but never answered: unknown, never sent again. */
const unknown = (reason: "adapterFailure" | "interrupted") => ({ _tag: "Unknown" as const, reason });

/** A call that may have gone live is never refused for what Peal checks first: it is unknown. */
const neverRefusedOnResume = <A, R>(call: Effect.Effect<A | ReturnType<typeof unknown>, Refusal, R>) =>
  call.pipe(Effect.catchTag(["BadRequest", "TokenExpired"], () => Effect.succeed(unknown("interrupted"))));

/**
 * The publishing model's `Platform`, through the {@link PlatformGate}: a
 * part's text and files come from the post's `Outgoing` view, an edit's
 * text from the target's pending change. A gate that lost a publish call
 * answers unknown (never sent again); one that lost a change call fails
 * as a defect, which the change's run counts as an outage that may have
 * reached the platform, and tries again (deleting and editing are safe to
 * repeat).
 */
export const PlatformLive = Platform.toLayer(
  Effect.gen(function* () {
    const gate = yield* PlatformGate;
    const outgoing = yield* OutgoingReader;
    const publishing = (
      args: Parameters<(typeof Platform)["Service"]["publish"]>[0],
      run: (adapter: PlatformAdapter, call: Parameters<PlatformAdapter["publish"]>[0]) => ReturnType<PlatformAdapter["publish"]>,
    ) =>
      gate
        .through(args.socialAccountId, ({ adapter, secret }) =>
          Effect.gen(function* () {
            const post = yield* outgoing.read(args.postId);
            const part = post._tag === "Created" ? post.content.parts[args.part] : undefined;
            if (part === undefined) return yield* new BadRequest({ code: "partNotFound" });
            return yield* run(adapter, {
              socialAccountId: args.socialAccountId,
              secret,
              part,
              index: args.part,
              idempotencyKey: args.idempotencyKey,
              startedAt: args.startedAt,
            });
          }),
        )
        .pipe(Effect.catchDefect(() => Effect.succeed(unknown("adapterFailure"))));
    const textOf = (args: Parameters<(typeof Platform)["Service"]["edit"]>[0]) =>
      Effect.map(outgoing.read(args.postId), (post) => {
        const target = post._tag === "Created" ? post.targets.find((each) => each.targetId === args.targetId) : undefined;
        return target?.change?.changeId === args.changeId ? target.change.text : null;
      });
    return {
      publish: (args) => publishing(args, (adapter, call) => adapter.publish(call)),
      resume: (args) => neverRefusedOnResume(publishing(args, (adapter, call) => adapter.resume(call))),
      remove: (args) =>
        gate.through(args.socialAccountId, ({ adapter, secret }) =>
          adapter.remove({ socialAccountId: args.socialAccountId, secret, platformPostId: args.platformPostId, text: null, resumed: args.resumed }),
        ).pipe(
          // Found gone on a call made again: it may be the first call that deleted it.
          Effect.map(({ alreadyGone }) => ({ alreadyGone: alreadyGone && !args.resumed })),
        ),
      edit: (args) =>
        Effect.gen(function* () {
          const text = yield* textOf(args);
          if (text === null) return yield* new BadRequest({ code: "noPendingEdit" });
          yield* gate.through(args.socialAccountId, ({ adapter, secret }) =>
            adapter.edit({ socialAccountId: args.socialAccountId, secret, platformPostId: args.platformPostId, text, resumed: args.resumed }),
          );
          return {};
        }),
    };
  }),
);

/**
 * The publishing model's `Responder`, through the {@link PlatformGate}: a
 * follow-up's comment comes from its rule's `RuleOutgoing` view. A
 * follow-up that may have gone out is unknown, never sent again.
 */
export const ResponderLive = Responder.toLayer(
  Effect.gen(function* () {
    const gate = yield* PlatformGate;
    const outgoing = yield* OutgoingReader;
    const replying = (
      args: Parameters<(typeof Responder)["Service"]["send"]>[0],
      run: (adapter: PlatformAdapter, call: Parameters<PlatformAdapter["reply"]>[0]) => ReturnType<PlatformAdapter["reply"]>,
    ) =>
      gate
        .through(args.socialAccountId, ({ adapter, secret }) =>
          Effect.gen(function* () {
            const rule = yield* outgoing.rule(args.ruleId);
            const text = rule._tag === "Kept" ? rule.comment : null;
            if (args.kind === "comment" && text === null) return yield* new BadRequest({ code: "noComment" });
            return yield* run(adapter, {
              socialAccountId: args.socialAccountId,
              secret,
              platformPostId: args.platformPostId,
              kind: args.kind,
              text: args.kind === "comment" ? text : null,
              idempotencyKey: args.idempotencyKey,
              startedAt: args.startedAt,
            });
          }),
        )
        .pipe(Effect.catchDefect(() => Effect.succeed(unknown("adapterFailure"))));
    return {
      send: (args) => replying(args, (adapter, call) => adapter.reply(call)),
      resume: (args) => neverRefusedOnResume(replying(args, (adapter, call) => adapter.replyResume(call))),
    };
  }),
);
