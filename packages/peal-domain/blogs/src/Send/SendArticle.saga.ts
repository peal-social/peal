import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity, DurableClock } from "effect/workflow";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Article } from "../Article/Article.aggregate.ts";
import { ArticleId } from "../Article/Article.id.ts";
import { type ArticleState, callOf } from "../Article/State.ts";
import type { BadRequest } from "./BadRequest.rejection.ts";
import { After, type Call, idempotencyKeyOf, Outcome } from "./Call.ts";
import { EndCall } from "./EndCall.command.ts";
import type { MediaRejected } from "./MediaRejected.rejection.ts";
import { Plan } from "./Plan.external.ts";
import { PlatformUnavailable } from "./PlatformUnavailable.rejection.ts";
import type { RateLimited } from "./RateLimited.rejection.ts";
import { Recording } from "./Recording.decision.ts";
import { refusalCodes } from "./Retries.ts";
import { RoundId } from "./Round.id.ts";
import { Site } from "./Site.external.ts";
import { StartCall } from "./StartCall.command.ts";
import type { TokenExpired } from "./TokenExpired.rejection.ts";

/** Where the round sends: the social account and its workspace, or nothing when the round is not under way. */
const Target = Schema.NullOr(
  Schema.Struct({ socialAccountId: SocialAccountId, workspaceId: WorkspaceId }),
);

/** How a call step ended: a call made and its outcome, a call an earlier run ended, or nothing to call. */
const Called = Schema.Union([
  Schema.TaggedStruct("Called", { outcome: Outcome }),
  Schema.TaggedStruct("Ended", { after: After }),
  Schema.TaggedStruct("Stopped", {}),
]);
type Called = typeof Called.Type;

const targetOf = (s: ArticleState, round: number) =>
  s._tag === "Created" && s.status._tag === "Publishing" && s.round === round
    ? { socialAccountId: s.socialAccountId, workspaceId: s.workspaceId }
    : null;

const refusedOf = (
  refusal: PlatformUnavailable | RateLimited | TokenExpired | MediaRejected | BadRequest,
): Called => ({
  _tag: "Called",
  outcome: {
    _tag: "Refused",
    refusal: refusal._tag,
    code: refusal._tag === "TokenExpired" ? null : refusal.code,
    retryAfterMillis: refusal._tag === "RateLimited" ? refusal.retryAfterMillis : null,
  },
});

const unknown = (reason: "interrupted" | "adapterFailure"): Called => ({
  _tag: "Called",
  outcome: { _tag: "Unknown", reason },
});

/**
 * Sends one round of an article to its site, attempt by attempt, each call
 * as the old server's journal did:
 *
 * 1. `call/<n>` reads the article. A call of this attempt that ended
 *    answers what followed. A `publish` begun and never ended (the run
 *    stopped during it, or the answer was lost) is resumed through
 *    `Site.resume`, which searches and never makes the post; a `find` begun
 *    and never ended is made again, since it makes nothing. Otherwise
 *    `StartCall` records the call, committed, and only then is the site
 *    called: `find` while an earlier round's post may be there, `publish`
 *    otherwise, after the plan is checked. A broken adapter is an unknown
 *    outcome for a publish (the request may have left), the site down for a
 *    search.
 * 2. `record/<n>` records how it ended (`EndCall`, with the site's post),
 *    which decides what follows: the next call at once, the same after
 *    `retry/<n>`, or stop.
 *
 * A step that arrives late (an article deleted or retried in a later
 * round) finds a state that refuses it: `StartCall` answers Stop.
 */
export class SendArticle extends Domain.Saga(
  "SendArticle",
  { key: RoundId, input: { articleId: ArticleId, round: Schema.Int } },
  { description: "Sends one round of an article to its website, each call once." },
) {}

export const SendArticleLive = SendArticle.toLayer(
  Effect.gen(function* () {
    const articles = yield* Article;
    const recording = yield* Recording;
    const site = yield* Site;
    const plan = yield* Plan;

    return Effect.fn(function* ({ articleId, round }) {
      const target = yield* Activity.make({
        name: "plan",
        success: Target,
        execute: articles.get(articleId).pipe(Effect.map((s) => targetOf(s, round))),
      });
      if (target === null) return;
      const { socialAccountId, workspaceId } = target;

      const argsOf = (call: Pick<Call, "startedAt" | "since">, idempotencyKey: string) => ({
        socialAccountId,
        articleId,
        idempotencyKey,
        startedAt: call.startedAt,
        since: call.since,
      });

      const publish = (call: Pick<Call, "startedAt" | "since">, key: string) =>
        plan.standing({ workspaceId }).pipe(
          Effect.flatMap((standing) =>
            standing._tag === "Over"
              ? // A workspace over its plan sends nothing, as its posts do not.
                Effect.succeed<Called>({
                  _tag: "Called",
                  outcome: {
                    _tag: "Refused",
                    refusal: "BadRequest",
                    code: refusalCodes.planLimit,
                    retryAfterMillis: null,
                  },
                })
              : site.publish(argsOf(call, key)).pipe(
                  Effect.map((outcome): Called => ({ _tag: "Called", outcome })),
                  Effect.catch((refusal) => refusal.pipe(refusedOf, Effect.succeed)),
                  Effect.catchDefect(() => Effect.succeed(unknown("adapterFailure"))),
                ),
          ),
        );

      // A search makes nothing: a broken adapter is the site down for now.
      const find = (call: Pick<Call, "startedAt" | "since">, key: string) =>
        site.find(argsOf(call, key)).pipe(
          Effect.map((outcome): Called => ({ _tag: "Called", outcome })),
          Effect.catch((refusal) => refusal.pipe(refusedOf, Effect.succeed)),
          Effect.catchDefect(() =>
            PlatformUnavailable.make({ code: null }).pipe(refusedOf, Effect.succeed),
          ),
        );

      // A publish that may have reached the site is searched for, never made
      // again: a search that fails, or cannot start, leaves it to check.
      const resume = (call: Pick<Call, "startedAt" | "since">, key: string) =>
        site.resume(argsOf(call, key)).pipe(
          Effect.map((outcome): Called => ({ _tag: "Called", outcome })),
          Effect.orElseSucceed(() => unknown("interrupted")),
          Effect.catchDefect(() => Effect.succeed(unknown("adapterFailure"))),
        );

      const key = (attempt: number) => idempotencyKeyOf(articleId, round, attempt);

      const foundCall = (existing: Call, attempt: number) => {
        if (existing.outcome !== null && existing.after !== null) {
          return Effect.succeed<Called>({ _tag: "Ended", after: existing.after });
        }
        return existing.kind === "find"
          ? find(existing, key(attempt))
          : resume(existing, key(attempt));
      };

      const call = (attempt: number) =>
        Effect.gen(function* () {
          const before = yield* articles.get(articleId);
          if (before._tag !== "Created") return { _tag: "Stopped" } as Called;
          const existing = callOf(before, round, attempt);
          if (existing !== undefined) return yield* foundCall(existing, attempt);
          const { reply } = yield* articles.send(StartCall.make({ articleId, round, attempt }));
          if (reply.call._tag === "Go") {
            const go = reply.call;
            return yield* go.kind === "find"
              ? find(go, go.idempotencyKey)
              : publish(go, go.idempotencyKey);
          }
          // Refused to start: unless a run started this very call meanwhile, nothing goes.
          const after = yield* articles.get(articleId);

          const started = after._tag === "Created" ? callOf(after, round, attempt) : undefined;
          return started !== undefined
            ? yield* foundCall(started, attempt)
            : ({ _tag: "Stopped" } as Called);
        });

      for (let attempt = 1; ; attempt += 1) {
        const called = yield* Activity.make({
          name: `call/${attempt}`,
          success: Called,
          execute: call(attempt),
        });
        if (called._tag === "Stopped") return;
        const after =
          called._tag === "Ended"
            ? called.after
            : yield* Activity.make({
                name: `record/${attempt}`,
                success: After,
                execute: recording
                  .send(
                    EndCall.make({
                      articleId,
                      socialAccountId,
                      round,
                      attempt,
                      outcome: called.outcome,
                    }),
                  )
                  .pipe(Effect.map(({ reply }) => reply.after)),
              });
        if (after._tag === "Stop") return;
        if (after._tag === "Retry") {
          yield* DurableClock.sleep({
            name: `retry/${attempt}`,
            duration: Duration.millis(after.delayMillis),
            inMemoryThreshold: Duration.zero,
          });
        }
      }
    });
  }),
);
