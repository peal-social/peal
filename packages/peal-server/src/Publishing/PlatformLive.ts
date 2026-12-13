import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { Responder } from "peal-domain-publishing/FollowUps/Responder.external";
import { partsOn } from "peal-domain-publishing/Post/Content";
import type { Live, Unknown } from "peal-domain-publishing/Post/Target";
import { BadRequest } from "peal-domain-publishing/Send/BadRequest.rejection";
import { MediaRejected } from "peal-domain-publishing/Send/MediaRejected.rejection";
import { Platform } from "peal-domain-publishing/Send/Platform.external";
import { PlatformUnavailable } from "peal-domain-publishing/Send/PlatformUnavailable.rejection";
import { RateLimited } from "peal-domain-publishing/Send/RateLimited.rejection";
import { ownRefusalCodes } from "peal-domain-publishing/Send/RefusalCodes";
import { TokenExpired } from "peal-domain-publishing/Send/TokenExpired.rejection";
import {
  type PublishMetricOutcome,
  recordPublishOutcome,
  recordPublishRetry,
} from "../DomainMetrics.ts";
import type { Grant, Outcome, PlatformAdapter, PublishCall } from "../Platforms/Adapter.ts";
import { type GateFailure, PlatformCalls, PlatformCallsLive } from "../Platforms/Calls.ts";
import type { ContentRefused } from "../Platforms/Refusal/ContentRefused.ts";
import type { MediaRefused } from "../Platforms/Refusal/MediaRefused.ts";
import type { RateLimited as PlatformRateLimited } from "../Platforms/Refusal/RateLimited.ts";
import type { TokenRefused } from "../Platforms/Refusal/TokenRefused.ts";
import type { Unavailable } from "../Platforms/Refusal/Unavailable.ts";
import { OutgoingReader } from "./OutgoingReader.ts";
import { Shortener } from "./ShortenedText.ts";

/** How publishing's ports see a refusal. */
type Refusal = PlatformUnavailable | RateLimited | TokenExpired | MediaRejected | BadRequest;

/** Every way a call through the gate can fail before or at the platform, but losing its turn. */
type Failed =
  | Exclude<GateFailure, { readonly _tag: "Lost" }>
  | Unavailable
  | PlatformRateLimited
  | TokenRefused
  | ContentRefused
  | MediaRefused;

/**
 * A refusal, as publishing records it: the platform's kind and code as
 * they were; Peal's own refusals with the codes the old server stored (a
 * social account gone or never admitted is `socialAccountDisconnected`, one
 * turned off `socialAccountDisabled`, one waiting for a reconnect a refused
 * token); a platform without an adapter, an account without a token set,
 * or a gate that did not take the call unavailable: nothing was sent.
 */
const asRefusal = (failure: Failed): Refusal =>
  Match.value(failure).pipe(
    Match.withReturnType<Refusal>(),
    Match.tagsExhaustive({
      ContentRefused: (e) => BadRequest.make({ code: e.code }),
      MediaRefused: (e) => MediaRejected.make({ code: e.code }),
      Unavailable: (e) => PlatformUnavailable.make({ code: e.code }),
      RateLimited: (e) => RateLimited.make({ code: e.code, retryAfterMillis: e.retryAfterMillis }),
      TokenRefused: () => TokenExpired.make(),
      NotTaken: () => PlatformUnavailable.make({ code: "gateNotTaken" }),
      Unusable: (e) =>
        Match.value(e.reason).pipe(
          Match.withReturnType<Refusal>(),
          Match.literalsExhaustive({
            disconnected: () =>
              BadRequest.make({ code: ownRefusalCodes.socialAccountDisconnected }),
            pending: () => BadRequest.make({ code: ownRefusalCodes.socialAccountDisconnected }),
            disabled: () => BadRequest.make({ code: ownRefusalCodes.socialAccountDisabled }),
            reconnectNeeded: () => TokenExpired.make(),
            noAdapter: () => PlatformUnavailable.make({ code: "noAdapter" }),
            noToken: () => PlatformUnavailable.make({ code: "noToken" }),
          }),
        ),
    }),
  );

/** An adapter's outcome, as publishing records it. */
const asTarget = (outcome: Outcome): Live | Unknown =>
  outcome._tag === "Live"
    ? {
        _tag: "Live",
        platformPostId: outcome.platformPostId,
        permalink: outcome.permalink,
        keptPrivate: outcome.keptPrivate ?? false,
        thumbnailNotSet: outcome.thumbnailNotSet ?? false,
      }
    : { _tag: "Unknown", reason: outcome.reason };

/** A call that never took its turn: nothing left, so it is tried again as a new attempt. */
const notSent = PlatformUnavailable.make({ code: ownRefusalCodes.notSent });

/** What a call may have done but never answered: unknown, never sent again. */
const unknown = (reason: "adapterFailure" | "interrupted"): Unknown => ({
  _tag: "Unknown",
  reason,
});

/**
 * The platforms' calls, for publishing: the gate (`PlatformCalls`), under
 * the name the server's wiring gives it.
 */
export const PlatformGateLive = PlatformCallsLive;

/**
 * The publishing model's `Platform`, through the platforms' gate
 * (`PlatformCalls`): a part's text and files come from the post's live
 * aggregate state (`PostSnapshot`, with no `Outgoing` view lag), as the part
 * goes out on this social account (its override there, if any); a later part
 * answers the part before it and names the thread's first; the first part
 * carries the post's poll; the target's options go with every part. A publish
 * call whose turn was lost answers unknown (never sent again); a change call
 * whose turn was lost fails as a defect, which the change's run counts as an
 * outage that may have reached the platform, and tries again (deleting and
 * editing are safe to repeat). A platform that cannot delete or edit is
 * refused before any call (`notSupported`).
 */
export const PlatformLive = Platform.toLayer(
  Effect.gen(function* () {
    const calls = yield* PlatformCalls;
    const outgoing = yield* OutgoingReader;
    const shortener = yield* Shortener;
    type Args = Parameters<(typeof Platform)["Service"]["publish"]>[0];
    type ChangeArgs = Parameters<(typeof Platform)["Service"]["edit"]>[0];

    /** The call an adapter makes for one part, from what the post holds. */
    const callOf = (args: Args, grant: Grant, platform: string) =>
      Effect.gen(function* () {
        const post = yield* outgoing.current(args.postId);
        if (post._tag !== "Created") return yield* BadRequest.make({ code: "partNotFound" });
        const part = partsOn(post.content, args.socialAccountId)[args.part];
        const target = post.targets.find((each) => each.targetId === args.targetId);
        if (part === undefined || target === undefined)
          return yield* BadRequest.make({ code: "partNotFound" });
        const parent =
          target.liveParts.find((live) => live.index === args.part - 1)?.platformPostId ?? null;
        const root = target.liveParts.find((live) => live.index === 0)?.platformPostId ?? null;
        if (args.part > 0 && (parent === null || root === null)) {
          return yield* BadRequest.make({ code: ownRefusalCodes.replyTargetUnknown });
        }
        // Its links' short addresses when the post asks for them; the text it keeps is never changed.
        const text =
          post.shortenLinks === true
            ? yield* shortener.shorten({
                workspaceId: post.workspaceId,
                socialAccountId: args.socialAccountId,
                postId: args.postId,
                targetId: args.targetId,
                part: args.part,
                platform,
                text: part.text,
              })
            : part.text;

        const call: PublishCall = {
          grant,
          workspaceId: post.workspaceId,
          text,
          media: part.media.map((assetId) => ({
            assetId,
            altText: part.altTexts.find((each) => each.assetId === assetId)?.text ?? "",
          })),
          replyTo: args.part > 0 && parent !== null && root !== null ? { parent, root } : null,
          poll: args.part === 0 ? (post.content.poll ?? null) : null,
          options: target.options ?? null,
          idempotencyKey: args.idempotencyKey,
          startedAt: args.startedAt,
        };
        return call;
      });

    /**
     * Inside the turn, before anything leaves: the call is recorded as
     * dispatched. Told not to go, it sends nothing: refused `notSent`, unless
     * another run dispatched it meanwhile, when it may have left (unknown).
     */
    const dispatching = (args: Args) =>
      Effect.gen(function* () {
        if (yield* outgoing.dispatch(args)) return null;
        // Read the authoritative Post aggregate directly (`PostSnapshot`) so
        // `Outgoing` view lag cannot mask a committed `CallDispatched` and
        // turn an already-dispatched attempt into a retryable `notSent`.
        const post = yield* outgoing.current(args.postId);

        const target =
          post._tag === "Created"
            ? post.targets.find((each) => each.targetId === args.targetId)
            : undefined;
        const call = target?.calls.find(
          (each) =>
            each.round === args.round && each.part === args.part && each.attempt === args.attempt,
        );
        return call?.dispatched === true ? unknown("interrupted") : notSent;
      });

    const refusalOutcome = (refusal: Refusal): PublishMetricOutcome =>
      Match.value(refusal).pipe(
        Match.withReturnType<PublishMetricOutcome>(),
        Match.tagsExhaustive({
          RateLimited: () => "rate_limited",
          TokenExpired: () => "token_expired",
          MediaRejected: () => "media_rejected",
          BadRequest: () => "bad_request",
          PlatformUnavailable: () => "unavailable",
        }),
      );

    const publishing = (
      args: Args,
      run: (adapter: PlatformAdapter, call: PublishCall) => Effect.Effect<Outcome, Failed>,
      dispatch: boolean,
    ) => {
      let seenPlatform = "other";
      return calls
        .through(args.socialAccountId, (adapter, grant) => {
          seenPlatform = adapter.platform;
          return callOf(args, grant, adapter.platform).pipe(
            Effect.flatMap((call) =>
              Effect.gen(function* () {
                if (!dispatch) yield* recordPublishRetry(adapter.platform, "resume");
                const stopped = dispatch ? yield* dispatching(args) : null;
                if (stopped === null) {
                  const outcome = yield* run(adapter, call);

                  return asTarget(outcome);
                }
                if (stopped._tag === "Unknown") return stopped;
                return yield* stopped;
              }),
            ),
          );
        })
        .pipe(
          Effect.catchTag("Lost", () => Effect.succeed(unknown("interrupted"))),
          Effect.mapError((failure) =>
            failure._tag === "BadRequest" || failure._tag === "PlatformUnavailable"
              ? failure
              : asRefusal(failure),
          ),
          Effect.catchDefect(() => Effect.succeed(unknown("adapterFailure"))),
          Effect.tap((target) =>
            recordPublishOutcome(seenPlatform, target._tag === "Live" ? "live" : "unknown"),
          ),
          Effect.tapError((refusal) => recordPublishOutcome(seenPlatform, refusalOutcome(refusal))),
        );
    };

    const changing = <A>(
      args: ChangeArgs,
      run: (adapter: PlatformAdapter, grant: Grant) => Effect.Effect<A, Failed | BadRequest>,
    ) =>
      calls.through(args.socialAccountId, run).pipe(
        Effect.catchTag("Lost", () => Effect.die(new Error("the gate lost a change's turn"))),
        Effect.mapError((failure) =>
          failure._tag === "BadRequest" ? failure : asRefusal(failure),
        ),
      );

    const changeOf = (args: ChangeArgs) =>
      Effect.map(outgoing.current(args.postId), (post) => {
        const target =
          post._tag === "Created"
            ? post.targets.find((each) => each.targetId === args.targetId)
            : undefined;
        return target?.change?.changeId === args.changeId ? target.change : undefined;
      });

    const notSupported = BadRequest.make({ code: "notSupported" });

    return {
      publish: (args) => publishing(args, (adapter, call) => adapter.publish(call), true),
      // A call that may have gone live is never refused for what Peal checks first: it is unknown.
      resume: (args) =>
        publishing(args, (adapter, call) => adapter.resume(call), false).pipe(
          Effect.catchTag(["BadRequest", "TokenExpired"], () =>
            Effect.succeed(unknown("interrupted")),
          ),
        ),
      remove: (args) =>
        changing(args, (adapter, grant) =>
          adapter.remove === undefined
            ? Effect.fail(notSupported)
            : adapter.remove({ grant, platformPostId: args.platformPostId, resumed: args.resumed }),
        ).pipe(
          // Found gone on a call made again: it may be the first call that deleted it.
          Effect.map(({ alreadyGone }) => ({ alreadyGone: alreadyGone && !args.resumed })),
        ),
      edit: (args) =>
        Effect.gen(function* () {
          const change = yield* changeOf(args);
          const text = change?.text ?? null;
          if (text === null) return yield* BadRequest.make({ code: "noPendingEdit" });
          yield* changing(args, (adapter, grant) =>
            adapter.edit === undefined
              ? Effect.fail(notSupported)
              : adapter.edit({
                  grant,
                  platformPostId: args.platformPostId,
                  resumed: args.resumed,
                  text,
                }),
          );

          return {};
        }),
      pin: (args) =>
        changing(args, (adapter, grant) =>
          adapter.pin === undefined
            ? Effect.fail(notSupported)
            : adapter.pin({ grant, platformPostId: args.platformPostId, resumed: args.resumed }),
        ).pipe(Effect.as({})),
      unpin: (args) =>
        changing(args, (adapter, grant) =>
          adapter.unpin === undefined
            ? Effect.fail(notSupported)
            : adapter.unpin({ grant, platformPostId: args.platformPostId, resumed: args.resumed }),
        ).pipe(Effect.as({})),
      setCommentsEnabled: (args) =>
        Effect.gen(function* () {
          const change = yield* changeOf(args);
          const enabled = change?.commentsEnabled;
          if (enabled === undefined) return yield* BadRequest.make({ code: "noPendingChange" });
          yield* changing(args, (adapter, grant) =>
            adapter.setCommentsEnabled === undefined
              ? Effect.fail(notSupported)
              : adapter.setCommentsEnabled({
                  grant,
                  platformPostId: args.platformPostId,
                  resumed: args.resumed,
                  enabled,
                }),
          );

          return { enabled };
        }),
      updateMetadata: (args) =>
        Effect.gen(function* () {
          const change = yield* changeOf(args);
          const metadata = change?.metadata;
          if (metadata === undefined) return yield* BadRequest.make({ code: "noPendingChange" });
          yield* changing(args, (adapter, grant) =>
            adapter.updateMetadata === undefined
              ? Effect.fail(notSupported)
              : adapter.updateMetadata({
                  grant,
                  platformPostId: args.platformPostId,
                  resumed: args.resumed,
                  metadata,
                }),
          );

          return {};
        }),
    };
  }),
);

/**
 * The publishing model's `Responder`, through the platforms' gate: a
 * follow-up's comment comes from its rule's `RuleOutgoing` view. One that
 * may have gone out is unknown, never sent again; a platform without
 * replies refuses before any call (`notSupported`).
 */
export const ResponderLive = Responder.toLayer(
  Effect.gen(function* () {
    const calls = yield* PlatformCalls;
    const outgoing = yield* OutgoingReader;

    type Args = Parameters<(typeof Responder)["Service"]["send"]>[0];
    const replying = (args: Args, pick: (adapter: PlatformAdapter) => PlatformAdapter["reply"]) =>
      calls
        .through(args.socialAccountId, (adapter, grant) =>
          Effect.gen(function* () {
            const send = pick(adapter);
            if (send === undefined) return yield* BadRequest.make({ code: "notSupported" });
            const rule = yield* outgoing.rule(args.ruleId);
            const text = rule._tag === "Kept" ? rule.comment : null;
            if (args.kind === "comment" && text === null)
              return yield* BadRequest.make({ code: "noComment" });
            return yield* send({
              grant,
              platformPostId: args.platformPostId,
              kind: args.kind,
              text: args.kind === "comment" ? text : null,
              idempotencyKey: args.idempotencyKey,
              startedAt: args.startedAt,
            });
          }),
        )
        .pipe(
          Effect.map(asTarget),
          Effect.catchTag("Lost", () => Effect.succeed(unknown("interrupted"))),
          Effect.mapError((failure) =>
            failure._tag === "BadRequest" ? failure : asRefusal(failure),
          ),
          Effect.catchDefect(() => Effect.succeed(unknown("adapterFailure"))),
        );
    return {
      send: (args) => replying(args, (adapter) => adapter.reply),
      resume: (args) =>
        replying(args, (adapter) => adapter.findReply).pipe(
          Effect.catchTag(["BadRequest", "TokenExpired"], () =>
            Effect.succeed(unknown("interrupted")),
          ),
        ),
    };
  }),
);
