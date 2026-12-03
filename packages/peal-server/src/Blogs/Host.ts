import * as Layer from "effect/Layer";
import { Blogs, BlogsHandlers } from "peal-domain-blogs/Blogs.model";
import { grants } from "peal-domain-blogs/Grants";
import { InternalApi as BlogsInternalApi } from "peal-domain-blogs/InternalApi.api";
import { MemberApi as BlogsApi } from "peal-domain-blogs/MemberApi.api";
import { PlatformCallsLive } from "../Platforms/Calls.ts";
import { ArticleReaderSlot, fillArticles } from "./ArticleReader.ts";
import { ClearanceLive } from "./ClearanceLive.ts";
import { ArticleHoldsLive, MediaLive } from "./MediaLive.ts";
import { PlanLive, PlanStandingLive } from "./PlanLive.ts";
import { SiteGateLive, SiteLive } from "./SiteLive.ts";
import { SitesLive } from "./SitesLive.ts";
import { WorkspaceApprovalsLive } from "./WorkspaceApprovals.ts";

const blogsModel = Blogs.layer(BlogsHandlers);

/** The Apis the blogs model's routes serve, for the session to judge: the member Api only (the internal one is in process). */
export const blogsApis = [BlogsApi] as const;

/** What the blogs model grants each role, to join into the role table. */
export { grants as blogsGrants };

/**
 * Hosts the blogs model with every port it declares:
 *
 * - `Site` over the social accounts' gate (`SiteGate`) and the site
 *   adapters, with the files each site took (`SiteFiles`);
 * - `Plan` over billing's `Limits`, the social accounts' index and access's
 *   `Standing` (`PlanStanding`);
 * - `Media` over media's `ReleaseAsset`, and the holds the `Clearance`
 *   middleware makes with `HoldAsset`;
 * - the `Clearance` and `Sites` middlewares, the first over the publishing
 *   model's `Approvals` (read as the system, through `publishing`);
 * - the `ArticleIndex` store its projection writes and its list reads.
 *
 * `platform` is the one every model shares; `services` gives the other
 * models' in-process internal clients (billing, access, social accounts,
 * media), the token vault, the social accounts' gate, the site adapters
 * (`SiteAdapters`: `fakeSite` or `NoSites` until the real ones are
 * ported), and the stores (`ArticleIndex`, `SiteFiles`, the social
 * accounts' `AccountIndex`); `member` the `Session` and `Audited`
 * middlewares; `publishing` the publishing host. Answers the host, the
 * in-process clients of both Apis, the Apis to serve and the grants.
 */
export const hostBlogs = <P, EP, RP, S, ES, RS, M, EM, RM, Pub, EPub, RPub>(parts: {
  readonly platform: Layer.Layer<P, EP, RP>;
  readonly services: Layer.Layer<S, ES, RS>;
  readonly member: Layer.Layer<M, EM, RM>;
  readonly publishing: Layer.Layer<Pub, EPub, RPub>;
}) => {
  const shared = Layer.merge(parts.platform, parts.services);
  const holds = ArticleHoldsLive.pipe(Layer.provide(shared));
  const plan = PlanStandingLive.pipe(Layer.provide(shared));
  const gate = SiteGateLive.pipe(Layer.provide(PlatformCallsLive), Layer.provide(shared));
  const approvals = WorkspaceApprovalsLive(parts.publishing);
  const core = Layer.mergeAll(
    parts.member,
    ClearanceLive.pipe(Layer.provide(Layer.mergeAll(holds, plan, approvals))),
    SitesLive.pipe(Layer.provide(shared)),
  ).pipe(
    Layer.provideMerge(blogsModel),
    Layer.provide(
      Layer.mergeAll(
        SiteLive.pipe(Layer.provide(gate)),
        PlanLive.pipe(Layer.provide(plan)),
        MediaLive.pipe(Layer.provide(holds)),
      ),
    ),
    Layer.provide(ArticleReaderSlot),
    Layer.provide(shared),
  );
  // The ports read the model they serve: handed its client once the model is up.
  const blogs = Layer.mergeAll(
    core,
    fillArticles.pipe(
      Layer.provide(BlogsInternalApi.layerClientInProcess.pipe(Layer.provide(core))),
      Layer.provide(ArticleReaderSlot),
    ),
  );
  const clients = Layer.mergeAll(
    BlogsInternalApi.layerClientInProcess,
    BlogsApi.layerClientInProcess,
  ).pipe(Layer.provide(blogs));
  return { blogs, clients, apis: blogsApis, grants };
};
