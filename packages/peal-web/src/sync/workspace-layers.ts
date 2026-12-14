import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Query } from "effect/ui";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { MemberApi as AgentApi } from "peal-domain-agent/MemberApi.api";
import { MemberApi as AnalyticsApi } from "peal-domain-analytics/MemberApi.api";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { MemberApi as BlogsApi } from "peal-domain-blogs/MemberApi.api";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as NotificationsApi } from "peal-domain-notifications/MemberApi.api";
import { defaultEmail } from "peal-domain-notifications/Preferences/Email";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { MemberApi as WebhooksApi } from "peal-domain-webhooks/MemberApi.api";
import {
  AccessUI,
  AgentUI,
  AnalyticsUI,
  AuditLogsUI,
  BillingUI,
  BlogsUI,
  InboxUI,
  makeBrowserAccessLayer,
  makeBrowserWorkspaceDomainLayers,
  MediaUI,
  NotificationsUI,
  PublishingUI,
  ShortLinksUI,
  SocialAccountsUI,
  WebhooksUI,
} from "#sync/domain";
import {
  makePersonAccessPersistenceLayer,
  makeWorkspacePersistenceLayer,
  type IdbBackend,
} from "#sync/idb-kvs";
import {
  makeWorkspaceRestCommandsLayer,
  OfflineWorkspaceRestCommandsLayer,
  type WorkspaceRestCommandsOptions,
} from "#sync/rest";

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
  | Layer.Success<typeof AccessUI.layer>
  | Layer.Success<typeof PublishingUI.layer>
  | Layer.Success<typeof SocialAccountsUI.layer>
  | Layer.Success<typeof InboxUI.layer>
  | Layer.Success<typeof AgentUI.layer>
  | Layer.Success<typeof MediaUI.layer>
  | Layer.Success<typeof AnalyticsUI.layer>
  | Layer.Success<typeof WebhooksUI.layer>
  | Layer.Success<typeof NotificationsUI.layer>
  | Layer.Success<typeof BillingUI.layer>
  | Layer.Success<typeof ShortLinksUI.layer>
  | Layer.Success<typeof AuditLogsUI.layer>
  | Layer.Success<typeof BlogsUI.layer>
  | Layer.Success<typeof OfflineWorkspaceRestCommandsLayer>
  | Layer.Success<ReturnType<typeof Query.layer>>;

/**
 * Injectable factory building person-scoped (`AccessUI` + `Query.layer`) and
 * workspace-scoped (`AccessUI` + `PublishingUI` + `SocialAccountsUI` +
 * `InboxUI` + `AgentUI` + `MediaUI` + `AnalyticsUI` + `WebhooksUI` +
 * `NotificationsUI` + `BillingUI` + `Query.layer`) Effect layers for
 * `Component.provide` boundaries.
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
  readonly restOptions?: WorkspaceRestCommandsOptions | undefined;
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
        Layer.mergeAll(
          makeBrowserWorkspaceDomainLayers({
            baseUrl: options?.baseUrl,
            workspaceId,
          }),
          makeWorkspaceRestCommandsLayer(options?.restOptions),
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
  workspaceId: WorkspaceId.make("ws-studio"),
  name: "Peal Studio",
  slug: Slug.make("studio"),
  role: "owner",
  twoStepRequired: false,
};

const emptyTotals = {
  posts: 0,
  likes: 0,
  comments: 0,
  shares: 0,
  quotes: null,
  impressions: null,
  clicks: null,
  reach: null,
  saves: null,
  views: null,
};

/**
 * Builds an in-memory `WorkspaceDomains` test layer with optional custom
 * clients (defaulting to one `"studio"` workspace with empty domain state).
 */
export const makeTestWorkspaceDomainsLayer = (options?: {
  readonly accessClient?: unknown;
  readonly publishingClient?: unknown;
  readonly socialAccountsClient?: unknown;
  readonly inboxClient?: unknown;
  readonly agentClient?: unknown;
  readonly mediaClient?: unknown;
  readonly analyticsClient?: unknown;
  readonly webhooksClient?: unknown;
  readonly notificationsClient?: unknown;
  readonly billingClient?: unknown;
  readonly shortLinksClient?: unknown;
  readonly auditLogsClient?: unknown;
  readonly blogsClient?: unknown;
  readonly restCommandsLayer?: Layer.Layer<Layer.Success<typeof OfflineWorkspaceRestCommandsLayer>>;
  readonly backend?: IdbBackend | undefined;
}): Layer.Layer<WorkspaceDomains> => {
  const defaultAccessClient = {
    Workspaces: () => Effect.succeed({ workspaces: [defaultStudioWorkspace] }),
    BySlug: () => Effect.succeed(defaultStudioWorkspace),
    PendingInvitations: () => Effect.succeed({ invitations: [] }),
    Members: {
      snapshot: () =>
        Effect.succeed({
          state: {
            name: defaultStudioWorkspace.name,
            slug: defaultStudioWorkspace.slug,
            members: {},
            invitations: {},
            twoStepRequired: false,
          },
          cursor: 0,
        }),
      watch: () => Stream.never,
    },
    Keys: {
      snapshot: () => Effect.succeed({ state: { keys: {} }, cursor: 0 }),
      watch: () => Stream.never,
    },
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
    Approvals: {
      snapshot: () => Effect.succeed({ state: { approvals: "never" }, cursor: 0 }),
      watch: () => Stream.never,
    },
    Shelf: {
      snapshot: () =>
        Effect.succeed({
          state: {
            queue: [],
            tag: [],
            signature: [],
            set: [],
            defaultQueue: null,
            defaultSignatures: [],
            feed: [],
            recyclingRule: [],
            followUpRule: [],
            endedRecyclingRule: [],
            endedFollowUpRule: [],
          },
          cursor: 0,
        }),
      watch: () => Stream.never,
    },
    TagCard: {
      snapshot: () => Effect.succeed({ state: { _tag: "Absent" }, cursor: 0 }),
      watch: () => Stream.never,
    },
    Timetable: {
      snapshot: () => Effect.succeed({ state: { _tag: "Absent" }, cursor: 0 }),
      watch: () => Stream.never,
    },
    SignatureCard: {
      snapshot: () => Effect.succeed({ state: { _tag: "Absent" }, cursor: 0 }),
      watch: () => Stream.never,
    },
    SetCard: {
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

  const defaultAgentClient = {
    History: {
      snapshot: () => Effect.succeed({ state: { listed: [] }, cursor: 0 }),
      watch: () => Stream.never,
    },
    Details: {
      snapshot: () =>
        Effect.succeed({
          state: {
            workspaceId: null,
            userId: null,
            title: null,
            starred: false,
            messages: [],
            approvals: {},
          },
          cursor: 0,
        }),
      watch: () => Stream.never,
    },
  };

  const defaultMediaClient = {
    List: () => Effect.succeed({ entries: [], cursor: null }),
    Usage: {
      snapshot: () => Effect.succeed({ state: { bytes: 0 }, cursor: 0 }),
      watch: () => Stream.never,
    },
    Details: {
      snapshot: () =>
        Effect.succeed({
          state: {
            workspaceId: null,
            status: null,
            contentType: null,
            kind: null,
            byteSize: 0,
            fileName: null,
            altText: null,
            aiGenerated: false,
            createdAt: null,
            probe: null,
            probeFinal: false,
            metadata: null,
            rejection: null,
            holders: [],
          },
          cursor: 0,
        }),
      watch: () => Stream.never,
    },
  };

  const defaultAnalyticsClient = {
    Comparison: () =>
      Effect.succeed({
        current: { socialAccounts: [], totals: emptyTotals },
        previousRange: {
          from: CalendarDay.make("2026-01-01"),
          to: CalendarDay.make("2026-01-30"),
        },
        previous: { socialAccounts: [], totals: emptyTotals },
        previousKept: false,
      }),
    Days: () => Effect.succeed({ days: [] }),
    Posts: () => Effect.succeed({ posts: [], cursor: null }),
    Summary: () => Effect.succeed({ socialAccounts: [], totals: emptyTotals }),
  };

  const defaultWebhooksClient = {
    Endpoints: {
      snapshot: () => Effect.succeed({ state: { endpoints: {} }, cursor: 0 }),
      watch: () => Stream.never,
    },
  };

  const defaultNotificationsClient = {
    List: () => Effect.succeed({ entries: [], cursor: null }),
    Unread: () => Effect.succeed({ count: 0 }),
    Choices: {
      snapshot: () =>
        Effect.succeed({
          state: { email: defaultEmail, everyPost: false },
          cursor: 0,
        }),
      watch: () => Stream.never,
    },
  };

  const defaultShortLinksClient = {
    List: () => Effect.succeed({ entries: [], cursor: null }),
    ChooseDefault: () => Effect.void,
    Default: {
      snapshot: () => Effect.succeed({ state: { byDefault: false }, cursor: 0 }),
      watch: () => Stream.never,
    },
    Clicks: {
      snapshot: () =>
        Effect.succeed({
          state: {
            workspaceId: null,
            socialAccountId: null,
            postId: null,
            targetId: null,
            part: null,
            destination: null,
            createdAt: null,
            disabled: false,
            days: {},
          },
          cursor: 0,
        }),
      watch: () => Stream.never,
    },
  };

  const defaultAuditLogsClient = {
    List: () => Effect.succeed({ entries: [], cursor: null }),
  };

  const defaultBillingClient = {
    Prices: () => Effect.succeed({ _tag: "Unmetered" as const }),
    Billed: {
      snapshot: () => Effect.succeed({ state: { customerId: null }, cursor: 0 }),
      watch: () => Stream.never,
    },
    Standing: {
      snapshot: () =>
        Effect.succeed({
          state: {
            plan: "free",
            standing: "free",
            freeTier: true,
            paid: false,
            spendCaps: { assistant: null, x: null },
            subscriptions: {},
            connected: 0,
            workspaces: 1,
          },
          cursor: 0,
        }),
      watch: () => Stream.never,
    },
  };

  const defaultBlogsClient = {
    List: () => Effect.succeed({ entries: [], nextCursor: null }),
    Details: {
      snapshot: () => Effect.succeed({ state: { _tag: "Absent" }, cursor: 0 }),
      watch: () => Stream.never,
    },
  };

  const access = options?.accessClient ?? defaultAccessClient;
  const publishing = options?.publishingClient ?? defaultPublishingClient;
  const social = options?.socialAccountsClient ?? defaultSocialAccountsClient;
  const inbox = options?.inboxClient ?? defaultInboxClient;
  const agent = options?.agentClient ?? defaultAgentClient;
  const media = options?.mediaClient ?? defaultMediaClient;
  const analytics = options?.analyticsClient ?? defaultAnalyticsClient;
  const webhooks = options?.webhooksClient ?? defaultWebhooksClient;
  const notifications = options?.notificationsClient ?? defaultNotificationsClient;
  const billing = options?.billingClient ?? defaultBillingClient;
  const shortLinks = options?.shortLinksClient ?? defaultShortLinksClient;
  const auditLogs = options?.auditLogsClient ?? defaultAuditLogsClient;
  const blogs = options?.blogsClient ?? defaultBlogsClient;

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
          AccessUI.layer.pipe(Layer.provide(Layer.succeed(AccessApi.Client, access as never))),
          PublishingUI.layer.pipe(
            Layer.provide(Layer.succeed(PublishingApi.Client, publishing as never)),
          ),
          SocialAccountsUI.layer.pipe(
            Layer.provide(Layer.succeed(SocialAccountsApi.Client, social as never)),
          ),
          InboxUI.layer.pipe(Layer.provide(Layer.succeed(InboxApi.Client, inbox as never))),
          AgentUI.layer.pipe(Layer.provide(Layer.succeed(AgentApi.Client, agent as never))),
          MediaUI.layer.pipe(Layer.provide(Layer.succeed(MediaApi.Client, media as never))),
          AnalyticsUI.layer.pipe(
            Layer.provide(Layer.succeed(AnalyticsApi.Client, analytics as never)),
          ),
          WebhooksUI.layer.pipe(
            Layer.provide(Layer.succeed(WebhooksApi.Client, webhooks as never)),
          ),
          NotificationsUI.layer.pipe(
            Layer.provide(Layer.succeed(NotificationsApi.Client, notifications as never)),
          ),
          BillingUI.layer.pipe(Layer.provide(Layer.succeed(BillingApi.Client, billing as never))),
          ShortLinksUI.layer.pipe(
            Layer.provide(Layer.succeed(ShortLinksApi.Client, shortLinks as never)),
          ),
          AuditLogsUI.layer.pipe(
            Layer.provide(Layer.succeed(AuditLogsApi.Client, auditLogs as never)),
          ),
          BlogsUI.layer.pipe(Layer.provide(Layer.succeed(BlogsApi.Client, blogs as never))),
          options?.restCommandsLayer ?? OfflineWorkspaceRestCommandsLayer,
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
