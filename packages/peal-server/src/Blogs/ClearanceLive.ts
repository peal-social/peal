import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { assetsShown, Content } from "peal-domain-blogs/Article/Content";
import { CurrentClearance, type HeldFile } from "peal-domain-blogs/Clearance/Clearance.context";
import { Clearance } from "peal-domain-blogs/Clearance/Clearance.middleware";
import { admissionOf } from "peal-domain-publishing/Approval/Admission";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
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
 * 5. The command runs with the answer; if it fails, each file held that
 *    the article did not hold before (in its `held`, or its pending
 *    update's) is given back under `refused:<holdId>`, and the holds it had
 *    stay.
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

        const before = [
          ...article.held,
          ...(article.change?._tag === "Update" ? article.change.held : []),
        ];
        const fresh: Array<HeldFile["assetId"]> = [];
        const files = yield* Effect.forEach(assetsShown(content), (assetId) =>
          Effect.map(
            holds.hold({ assetId, workspaceId, articleId: input.articleId, commandId: holdId }),
            (hold): HeldFile => {
              if (hold._tag === "Missing") return { assetId, answer: "missing" };
              if (!before.includes(assetId)) fresh.push(assetId);
              return { assetId, answer: hold.image ? "image" : "notImage" };
            },
          ),
        );
        const exit = yield* Effect.exit(
          Effect.provideService(effect, CurrentClearance, { approvalRequired, overPlan, files }),
        );
        if (Exit.isFailure(exit)) {
          yield* Effect.forEach(fresh, (assetId) =>
            holds.release({
              assetId,
              articleId: input.articleId,
              occurrence: `refused:${holdId}`,
            }),
          );
        }
        return yield* exit;
      });
  }),
);
