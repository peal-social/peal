import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { assetsShown, Content } from "peal-domain-blogs/Article/Content";
import type { ArticleState } from "peal-domain-blogs/Article/State";
import { CurrentClearance, type HeldFile } from "peal-domain-blogs/Clearance/Clearance.context";
import { Clearance } from "peal-domain-blogs/Clearance/Clearance.middleware";
import { admissionOf } from "peal-domain-publishing/Approval/Admission";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { randomUuid } from "../RandomIds.ts";
import { ArticleReader } from "./ArticleReader.ts";
import { ArticleHolds } from "./MediaLive.ts";
import { PlanStanding } from "./PlanLive.ts";
import { WorkspaceApprovals } from "./WorkspaceApprovals.ts";

const Asked = Schema.Struct({
  commandId: Schema.optional(Schema.String),
  input: Schema.Struct({ articleId: ArticleId, content: Schema.optional(Content) }),
});
const askedOf = Schema.decodeUnknownOption(Asked);

/** Nothing asked of the outside: what an article that does not exist is cleared with, for its decision to refuse it. */
const nothing = { approvalRequired: false, overPlan: false, files: [] };

/** Every asset the article currently holds in its live aggregate state (scheduled/publishing or pending update). */
const heldAssetsOf = (state: ArticleState): ReadonlyArray<MediaAssetId> =>
  state._tag === "Created"
    ? [...state.held, ...(state.change?._tag === "Update" ? state.change.held : [])]
    : [];

/**
 * The `Clearance` middleware, as the model's documentation lays it out,
 * before `ScheduleArticle`, `RetryArticle` and `UpdateArticle`:
 *
 * 1. The content the command sends: `UpdateArticle`'s own, else the
 *    article's, read directly from its live aggregate state (`ArticleSnapshot`,
 *    with no `Outgoing` view lag).
 * 2. `approvalRequired`: whether the publishing model's `admissionOf`
 *    would hold a post of this actor in the workspace, by the workspace's
 *    choice ({@link WorkspaceApprovals}). An actor it refuses outright is
 *    left to the decision, which checks the permission itself.
 * 3. `overPlan`: {@link PlanStanding}.
 * 4. Each file the content shows held for the article ({@link ArticleHolds},
 *    under a fresh per-attempt key `<commandId>:<attemptId>` so a retry after
 *    a refused attempt never replays a rolled-back `HoldAsset` receipt), an
 *    image or not, or missing.
 * 5. The command runs with the answer; if it fails, `ArticleSnapshot` is
 *    re-read and only freshly held files NOT held by the live article (in
 *    its `held` or its pending update's `held`) are given back under
 *    `refused:<holdId>`, so neither a concurrent commit nor a post-commit
 *    `ConsistencyTimeout` can strip active Media holds.
 */
export const ClearanceLive = Layer.effect(
  Clearance,
  Effect.gen(function* () {
    const reader = yield* ArticleReader;
    const approvals = yield* WorkspaceApprovals;
    const plan = yield* PlanStanding;
    const holds = yield* ArticleHolds;

    return (effect, { payload }) =>
      Effect.gen(function* () {
        const asked = askedOf(payload);
        if (Option.isNone(asked))
          return yield* Effect.die(new Error("Clearance needs the article's id"));
        const { input } = asked.value;
        const attemptId = yield* randomUuid;
        const holdId =
          asked.value.commandId === undefined ? attemptId : `${asked.value.commandId}:${attemptId}`;
        const article = yield* reader.current(input.articleId);
        if (article._tag !== "Created")
          return yield* Effect.provideService(effect, CurrentClearance, nothing);
        const { workspaceId } = article;
        const content = input.content ?? article.content;

        const actor = yield* Effect.serviceOption(CurrentActor);
        const choice = yield* approvals.of(workspaceId);
        const admission = Option.isNone(actor)
          ? Option.none()
          : yield* admissionOf(choice, workspaceId, `article:${input.articleId}`, null).pipe(
              Effect.provideService(CurrentActor, actor.value),
              Effect.option,
            );
        const approvalRequired = Option.isSome(admission) && admission.value.admission === "held";
        const overPlan = yield* plan.over(workspaceId);

        const before = heldAssetsOf(article);
        const fresh: Array<HeldFile["assetId"]> = [];
        return yield* Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            const files = yield* Effect.forEach(
              assetsShown(content),
              (assetId) =>
                Effect.map(
                  holds.hold({
                    assetId,
                    workspaceId,
                    articleId: input.articleId,
                    commandId: holdId,
                  }),
                  (hold): HeldFile => {
                    if (hold._tag === "Missing") return { assetId, answer: "missing" };
                    if (!before.includes(assetId)) fresh.push(assetId);
                    return { assetId, answer: hold.image ? "image" : "notImage" };
                  },
                ),
              { concurrency: 1 },
            );
            const exit = yield* Effect.exit(
              restore(
                Effect.provideService(effect, CurrentClearance, {
                  approvalRequired,
                  overPlan,
                  files,
                }),
              ),
            );
            if (Exit.isFailure(exit) && fresh.length > 0) {
              // Re-read authoritative `ArticleSnapshot` before releasing: a
              // concurrent `ScheduleArticle`/`UpdateArticle` may have committed
              // a hold on the same asset, or this command may have committed
              // and failed post-commit (e.g. `ConsistencyTimeout`). Media holds
              // are a set per `(assetId, articleId)`, not ref-counted, so never
              // release an asset the live article currently holds.
              const after = yield* reader.current(input.articleId);
              const afterHeld = new Set(heldAssetsOf(after));
              const toRelease = fresh.filter((assetId) => !afterHeld.has(assetId));
              yield* Effect.forEach(
                toRelease,
                (assetId) =>
                  holds.release({
                    assetId,
                    articleId: input.articleId,
                    occurrence: `refused:${holdId}`,
                  }),
                { concurrency: 1 },
              );
            }
            return yield* exit;
          }),
        );
      });
  }),
);
