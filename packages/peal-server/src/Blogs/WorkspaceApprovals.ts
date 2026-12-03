import * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { readArticles } from "peal-domain-blogs/Permissions";
import type { Approvals } from "peal-domain-publishing/Approval/ChooseApprovals.command";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { Session, workspaceHeader } from "peal-domain-shared/Session.middleware";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * Which of a workspace's posts wait for an approval (`never` until it
 * chooses), as the publishing model's `Approvals` view holds it: articles
 * have no approval of their own, and are refused where a post of the same
 * member would wait.
 */
export class WorkspaceApprovals extends Context.Service<
  WorkspaceApprovals,
  { readonly of: (workspaceId: WorkspaceId) => Effect.Effect<Approvals> }
>()("Peal/Blogs/WorkspaceApprovals") {}

/**
 * The server reading for the blogs model, as the system: a member of the
 * workspace the request names, who may read posts and nothing else. It
 * serves only the client {@link WorkspaceApprovalsLive} builds, never a
 * route.
 */
const SystemReader = Layer.succeed(Session, (effect, { headers }) =>
  Effect.provideService(
    effect,
    CurrentActor,
    member(headers[workspaceHeader] ?? "", [readArticles], "system-blogs"),
  ),
);

/**
 * {@link WorkspaceApprovals} over the publishing model's `Approvals` view,
 * read through a client of its own, served in process by the publishing
 * host given and the system reader. The host is the same Layer value the
 * server built: in one build it is built once.
 */
export const WorkspaceApprovalsLive = <P, E, R>(publishing: Layer.Layer<P, E, R>) =>
  Layer.effect(
    WorkspaceApprovals,
    Effect.map(PublishingApi.client, (client) =>
      WorkspaceApprovals.of({
        of: (workspaceId) =>
          client.Approvals.get(workspaceId, {
            headers: { [workspaceHeader]: workspaceId },
            atLeast: [],
          }).pipe(
            Effect.map((state): Approvals => state?.approvals ?? "never"),
            Effect.orDie,
          ),
      }),
    ),
  ).pipe(
    Layer.provide(Domain.protocolInProcess(PublishingApi)),
    Layer.provide(Layer.merge(publishing, SystemReader)),
  );

/** The same choice for every workspace: for tests and a server with no publishing model. */
export const fixedApprovals = (approvals: Approvals) =>
  Layer.succeed(WorkspaceApprovals, { of: () => Effect.succeed(approvals) });
