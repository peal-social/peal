import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** What every fact names: the event it comes from, the article, where and when. */
interface Told {
  /** The told event's `<stream>:<seq>`: told twice, each model acts once. */
  readonly eventId: string;
  readonly workspaceId: WorkspaceId;
  readonly occurredAt: DateTime.Utc;
  readonly articleId: string;
  readonly socialAccountId: SocialAccountId;
  readonly platform: string;
}

/**
 * What became of an article's round on its website, as the workspace's
 * webhook endpoints hear it: `Published`, with the site's id and address
 * and the status it was given there, or `Failed`, with the reason's code.
 * Never its title or body.
 */
export type Fact =
  | (Told & {
      readonly _tag: "Published";
      readonly platformPostId: string;
      readonly permalink: string | null;
      readonly publishedAt: DateTime.Utc;
      readonly siteStatus: string;
    })
  | (Told & { readonly _tag: "Failed"; readonly reason: string; readonly code: string | null });

/**
 * The models that hear what became of an article: the workspace's webhook
 * endpoints. The server sends `PublishEvent` under an id made from
 * `eventId`, so a second telling publishes once. A port.
 */
export class Announcements extends Context.Service<
  Announcements,
  { readonly announce: (fact: Fact) => Effect.Effect<void> }
>()("Peal/Blogs/Announcements") {}
