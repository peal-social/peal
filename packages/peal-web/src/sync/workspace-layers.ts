import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Query } from "effect/ui";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import {
  AccessUI,
  InboxUI,
  makeBrowserAccessLayer,
  makeBrowserWorkspaceDomainLayers,
  PublishingUI,
  SocialAccountsUI,
} from "#sync/domain";
import {
  makePersonAccessPersistenceLayer,
  makeWorkspacePersistenceLayer,
  type IdbBackend,
} from "#sync/idb-kvs";

export interface PersonDomainScope {
  readonly userId: string;
  readonly impersonated: boolean;
}

export interface WorkspaceDomainScope extends PersonDomainScope {
  readonly workspaceId: string;
}

export type AccessLayerServices =
  | Layer.Success<typeof AccessUI.layer>
  | Layer.Success<ReturnType<typeof Query.layer>>;

export type WorkspaceLayerServices =
  | Layer.Success<typeof PublishingUI.layer>
  | Layer.Success<typeof SocialAccountsUI.layer>
  | Layer.Success<typeof InboxUI.layer>
  | Layer.Success<ReturnType<typeof Query.layer>>;

/**
 * Injectable factory building person-scoped (`AccessUI` + `Query.layer`) and
 * workspace-scoped (`PublishingUI` + `SocialAccountsUI` + `Query.layer`)
 * Effect layers for `Component.provide` boundaries.
 *
 * Production provides `BrowserWorkspaceDomainsLayer`; tests provide
 * `makeTestWorkspaceDomainsLayer(...)` with deterministic in-memory clients.
 */
export class WorkspaceDomains extends Context.Service<
  WorkspaceDomains,
  {
    readonly makeAccessLayer: (scope: PersonDomainScope) => Layer.Layer<AccessLayerServices>;
    readonly makeWorkspaceLayer: (
      scope: WorkspaceDomainScope,
    ) => Layer.Layer<WorkspaceLayerServices>;
  }
>()("peal/sync/WorkspaceDomains") {}

export const makeBrowserWorkspaceDomainsLayer = (options?: {
  readonly baseUrl?: string | undefined;
  readonly backend?: IdbBackend | undefined;
}): Layer.Layer<WorkspaceDomains> =>
  Layer.succeed(WorkspaceDomains, {
    makeAccessLayer: ({ userId, impersonated }) =>
      Layer.fresh(
        Layer.merge(makeBrowserAccessLayer({ baseUrl: options?.baseUrl }), Query.layer()).pipe(
          Layer.provide(
            makePersonAccessPersistenceLayer({
              userId,
              impersonated,
              backend: options?.backend,
            }),
          ),
        ),
      ),
    makeWorkspaceLayer: ({ userId, workspaceId, impersonated }) =>
      Layer.fresh(
        Layer.merge(
          makeBrowserWorkspaceDomainLayers({
            baseUrl: options?.baseUrl,
            workspaceId,
          }),
          Query.layer(),
        ).pipe(
          Layer.provide(
            makeWorkspacePersistenceLayer({
              userId,
              workspaceId,
              impersonated,
              backend: options?.backend,
            }),
          ),
        ),
      ),
  });

export const BrowserWorkspaceDomainsLayer: Layer.Layer<WorkspaceDomains> =
  makeBrowserWorkspaceDomainsLayer();

const defaultStudioWorkspace: Belonging = {
  workspaceId: Schema.decodeSync(WorkspaceId)("ws-studio"),
  name: "Peal Studio",
  slug: Schema.decodeSync(Slug)("studio"),
  role: "owner",
  twoStepRequired: false,
};

/**
 * Builds an in-memory `WorkspaceDomains` test layer with optional custom
 * clients (defaulting to one `"studio"` workspace with empty posts & roster).
 */
export const makeTestWorkspaceDomainsLayer = (options?: {
  readonly accessClient?: unknown;
  readonly publishingClient?: unknown;
  readonly socialAccountsClient?: unknown;
  readonly inboxClient?: unknown;
  readonly backend?: IdbBackend | undefined;
}): Layer.Layer<WorkspaceDomains> => {
  const defaultAccessClient = {
    Workspaces: () => Effect.succeed({ workspaces: [defaultStudioWorkspace] }),
    BySlug: () => Effect.succeed(defaultStudioWorkspace),
    CreateWorkspace: () =>
      Effect.succeed({
        commandId: "cmd-create-ws",
        reply: { members: {} },
        receipt: { stream: "Workspace/ws-studio", version: 1 },
        commits: [{ stream: "Workspace/ws-studio", version: 1 }],
      }),
  };

  const defaultPublishingClient = {
    List: () => Effect.succeed({ entries: [], cursor: null }),
    Abilities: () => Effect.succeed({ accounts: [] }),
    Details: {
      snapshot: () => Effect.succeed({ state: { _tag: "Absent" }, cursor: 0 }),
      watch: () => Stream.never,
    },
  };

  const defaultSocialAccountsClient = {
    Roster: {
      snapshot: () => Effect.succeed({ state: { accounts: {} }, cursor: 0 }),
      watch: () => Stream.never,
    },
    Details: {
      snapshot: () => Effect.succeed({ state: { _tag: "Unknown" }, cursor: 0 }),
      watch: () => Stream.never,
    },
  };

  const defaultInboxClient = {
    Threads: () => Effect.succeed({ entries: [], cursor: null }),
    Comments: () => Effect.succeed({ entries: [], cursor: null }),
    Conversations: () => Effect.succeed({ entries: [], cursor: null }),
    Messages: () => Effect.succeed({ entries: [], cursor: null }),
    UnreadCount: () => Effect.succeed({ total: 0, bySocialAccount: [] }),
    Reviews: () => Effect.succeed({ entries: [], cursor: null }),
    Abilities: () => Effect.succeed({ accounts: [] }),
  };

  const access = options?.accessClient ?? defaultAccessClient;
  const publishing = options?.publishingClient ?? defaultPublishingClient;
  const social = options?.socialAccountsClient ?? defaultSocialAccountsClient;
  const inbox = options?.inboxClient ?? defaultInboxClient;

  return Layer.succeed(WorkspaceDomains, {
    makeAccessLayer: ({ userId, impersonated }) =>
      Layer.fresh(
        Layer.merge(
          AccessUI.layer.pipe(Layer.provide(Layer.succeed(AccessApi.Client, access as never))),
          Query.layer(),
        ).pipe(
          Layer.provide(
            options?.backend === undefined
              ? Layer.empty
              : makePersonAccessPersistenceLayer({
                  userId,
                  impersonated,
                  backend: options.backend,
                }),
          ),
        ),
      ),
    makeWorkspaceLayer: ({ userId, workspaceId, impersonated }) =>
      Layer.fresh(
        Layer.mergeAll(
          PublishingUI.layer.pipe(
            Layer.provide(Layer.succeed(PublishingApi.Client, publishing as never)),
          ),
          SocialAccountsUI.layer.pipe(
            Layer.provide(Layer.succeed(SocialAccountsApi.Client, social as never)),
          ),
          InboxUI.layer.pipe(Layer.provide(Layer.succeed(InboxApi.Client, inbox as never))),
          Query.layer(),
        ).pipe(
          Layer.provide(
            options?.backend === undefined
              ? Layer.empty
              : makeWorkspacePersistenceLayer({
                  userId,
                  workspaceId,
                  impersonated,
                  backend: options.backend,
                }),
          ),
        ),
      ),
  });
};

export const DefaultTestWorkspaceDomainsLayer: Layer.Layer<WorkspaceDomains> =
  makeTestWorkspaceDomainsLayer();
