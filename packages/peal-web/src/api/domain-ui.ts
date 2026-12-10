import * as Domain from "@alchemy.run/domain";
import * as DomainEffectUI from "@alchemy.run/domain/EffectUI";
import { Effect, Layer, Option, Schema } from "effect";
import { FetchHttpClient, HttpServerRequest } from "effect/http";
import { Socket } from "effect/socket";
import { Command, Query } from "effect/ui";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import {
  AccessApi,
  AccessStaffApi,
  AdsApi,
  AgentApi,
  AnalyticsApi,
  AssistantApi,
  AuditLogsApi,
  AuditLogsStaffApi,
  BillingApi,
  BillingStaffApi,
  BlogsApi,
  browserRpcPath,
  clientsAt,
  InboxApi,
  LegalApi,
  LegalStaffApi,
  MediaApi,
  NotificationsApi,
  PublishingApi,
  PublishingStaffApi,
  ReviewVisitorApi,
  serverRpcPath,
  ShortLinksApi,
  ShortLinksStaffApi,
  SocialAccountsApi,
  WebhooksApi,
  WebhooksStaffApi,
} from "#api/domain.ts";
import type { DomainApiName, DomainClients } from "#api/domain.ts";
import { noticingRefusals } from "#api/noticing-refusals.ts";
import { serverUrl } from "#api/server-url.ts";
import { boundedReauthWebSocket, byWorkspace } from "#api/workspace-protocol.ts";
import { generateTraceparent, rememberTraceId } from "#errors/trace-context.ts";
import { namedSession, sessionHeader } from "#measurement/session-header.ts";
import { browserTransfer, Transfer } from "#media/transfer.ts";
import { uploadApiOf } from "#media/upload-api.ts";
import { UploadFailed } from "#media/upload-failed.ts";
import { uploadFile } from "#media/upload-file.ts";

const viewIdle = { idleTimeToLive: "30 seconds" } as const;

// Effect UI Command, Query, View stream query, and Subscription services
// derived from every Peal Domain Api via `@alchemy.run/domain/EffectUI`.
// Every paged query declares `{ take, key }` for deduplicated infinite paging,
// critical write commands configure `consistency` / `invalidates` / set-style
// `optimistic` patches, and Views tighten `idleTimeToLive` from the 5-minute default.

export const AccessUI = DomainEffectUI.make(AccessApi, {
  commands: {
    ChangeSlug: {
      consistency: "strong",
      invalidates: (_, q) => [q.Workspaces],
    },
    ClosePartner: { consistency: "strong" },
    CreateWorkspace: {
      consistency: "strong",
      invalidates: (_, q) => [q.Workspaces],
    },
    DeleteWorkspace: {
      consistency: "strong",
      invalidates: (_, q) => [q.Workspaces],
    },
    OpenPartner: { consistency: "strong" },
    RenameWorkspace: {
      consistency: "strong",
      invalidates: (_, q) => [q.Workspaces],
    },
    RevokePartnerKey: { consistency: "strong" },
    UpdatePartner: { consistency: "strong" },
    RequireTwoStep: {
      consistency: "strong",
      invalidates: (_, q) => [q.Workspaces],
      optimistic: ({ input }, q) => [
        q.Members.patch({ key: input.workspaceId }, (snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (roster) => ({
            ...roster,
            twoStepRequired: input.required,
          })),
        })),
      ],
    },
  },
  views: {
    Closure: viewIdle,
    Keys: viewIdle,
    Members: viewIdle,
    PartnerKeys: viewIdle,
    Partnership: viewIdle,
  },
});

export const AdsUI = DomainEffectUI.make(AdsApi, {
  commands: {
    PauseBoost: {
      consistency: "strong",
      optimistic: ({ input }, q) => [
        q.Boosts.patchAll((page) => ({
          ...page,
          entries: page.entries.map((row) =>
            row.boostId === input.boostId ? { ...row, status: "Paused" as const } : row,
          ),
        })),
      ],
    },
    RequestBoost: { consistency: "strong" },
    ResumeBoost: {
      consistency: "strong",
      optimistic: ({ input }, q) => [
        q.Boosts.patchAll((page) => ({
          ...page,
          entries: page.entries.map((row) =>
            row.boostId === input.boostId ? { ...row, status: "Active" as const } : row,
          ),
        })),
      ],
    },
    StopBoost: {
      consistency: "strong",
      optimistic: ({ input }, q) => [
        q.Boosts.patchAll((page) => ({
          ...page,
          entries: page.entries.map((row) =>
            row.boostId === input.boostId ? { ...row, status: "Stopped" as const } : row,
          ),
        })),
      ],
    },
  },
  queries: {
    Accounts: { key: (row) => row.adAccountId, take: 50 },
    Boosts: { key: (row) => row.boostId, take: 30 },
    Campaigns: { key: (row) => row.campaignId, take: 50 },
  },
  views: {
    Account: viewIdle,
    Details: viewIdle,
    SignIns: viewIdle,
    Spending: viewIdle,
  },
});

export const AnalyticsUI = DomainEffectUI.make(AnalyticsApi);

export const AgentUI = DomainEffectUI.make(AgentApi, {
  commands: {
    DeleteConversation: {
      consistency: "strong",
      optimistic: ({ input }, q) => [
        q.History.patchAll((snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (history) => ({
            ...history,
            listed: history.listed.filter((one) => one.conversationId !== input.conversationId),
          })),
        })),
      ],
    },
    RenameConversation: {
      optimistic: ({ input }, q) => [
        q.Details.patch({ key: input.conversationId }, (snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (details) => ({
            ...details,
            title: input.title,
          })),
        })),
        q.History.patchAll((snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (history) => ({
            ...history,
            listed: history.listed.map((one) =>
              one.conversationId === input.conversationId ? { ...one, title: input.title } : one,
            ),
          })),
        })),
      ],
    },
    SendMessage: { consistency: "strong" },
    StarConversation: {
      optimistic: ({ input }, q) => [
        q.Details.patch({ key: input.conversationId }, (snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (details) => ({
            ...details,
            starred: input.starred,
          })),
        })),
        q.History.patchAll((snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (history) => ({
            ...history,
            listed: history.listed.map((one) =>
              one.conversationId === input.conversationId
                ? { ...one, starred: input.starred }
                : one,
            ),
          })),
        })),
      ],
    },
    StartConversation: { consistency: "strong" },
  },
  views: {
    Details: viewIdle,
    History: viewIdle,
    PersonalSkills: viewIdle,
    WorkspaceSkills: viewIdle,
  },
});

export const AssistantUI = DomainEffectUI.make(AssistantApi, {
  views: {
    Progress: viewIdle,
    Providers: viewIdle,
  },
});

export const AuditLogsUI = DomainEffectUI.make(AuditLogsApi, {
  queries: {
    List: { key: (row) => row.id, take: 50 },
  },
});

export const BillingUI = DomainEffectUI.make(BillingApi, {
  views: {
    AccountDays: viewIdle,
    Billed: viewIdle,
    ContractRequests: viewIdle,
    Standing: viewIdle,
    Usage: viewIdle,
  },
});

export const BlogsUI = DomainEffectUI.make(BlogsApi, {
  commands: {
    CreateArticle: { consistency: "strong" },
    DeleteArticle: { consistency: "strong" },
    EditArticle: { consistency: "strong" },
    ScheduleArticle: { consistency: "strong" },
  },
  queries: {
    List: { key: (row) => row.articleId, take: 30 },
  },
  views: {
    Details: viewIdle,
  },
});

export const InboxUI = DomainEffectUI.make(InboxApi, {
  commands: {
    ArchiveComment: {
      optimistic: ({ input }, q) => [
        q.Handling.patch({ key: input.commentId }, (snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (handling) =>
            handling._tag === "Known" ? { ...handling, archived: true } : handling,
          ),
        })),
      ],
    },
    ArchiveReview: {
      optimistic: ({ input }, q) => [
        q.Reviews.patchAll((page) => ({
          ...page,
          entries: page.entries.map((row) =>
            row.reviewId === input.reviewId ? { ...row, archived: true, waiting: false } : row,
          ),
        })),
      ],
    },
    MarkConversationRead: {
      optimistic: ({ input }, q) => [
        q.Conversations.patchAll((page) => ({
          ...page,
          entries: page.entries.map((row) =>
            row.conversationId === input.conversationId ? { ...row, unread: false } : row,
          ),
        })),
      ],
    },
    OpenComment: {
      optimistic: ({ input }, q) => [
        q.Handling.patch({ key: input.commentId }, (snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (handling) =>
            handling._tag === "Known" ? { ...handling, archived: false } : handling,
          ),
        })),
      ],
    },
    OpenReview: {
      optimistic: ({ input }, q) => [
        q.Reviews.patchAll((page) => ({
          ...page,
          entries: page.entries.map((row) =>
            row.reviewId === input.reviewId ? { ...row, archived: false } : row,
          ),
        })),
      ],
    },
    TurnOffMessages: {
      optimistic: ({ input }, q) => [
        q.Messaging.patch({ key: input.socialAccountId }, (snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (messaging) => ({
            _tag: "Off" as const,
            workspaceId: messaging.workspaceId,
          })),
        })),
      ],
    },
  },
  queries: {
    Comments: { key: (row) => row.commentId, take: 50 },
    Conversations: { key: (row) => row.conversationId, take: 30 },
    Messages: { key: (row) => row.platformMessageId, take: 50 },
    Reviews: { key: (row) => row.reviewId, take: 30 },
    Threads: { key: (row) => row.threadId, take: 30 },
  },
  views: {
    Applications: viewIdle,
    Details: viewIdle,
    Handling: viewIdle,
    Messaging: viewIdle,
    Outbox: viewIdle,
    PrivateReplies: viewIdle,
    ThreadHandling: viewIdle,
  },
});

export const LegalUI = DomainEffectUI.make(LegalApi, {
  queries: {
    Connections: { key: (row) => row.id, take: 50 },
  },
});

export const MediaUI = DomainEffectUI.make(MediaApi, {
  commands: {
    CompleteUpload: { consistency: "strong" },
    DeleteAsset: {
      consistency: "strong",
      optimistic: ({ input }, q) => [
        q.List.patchAll((page) => ({
          ...page,
          entries: page.entries.filter((row) => row.assetId !== input.assetId),
        })),
        q.Details.patch({ key: input.assetId }, (snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (details) => ({
            ...details,
            status: null,
          })),
        })),
      ],
    },
    DescribeAsset: {
      optimistic: ({ input }, q) => [
        q.Details.patch({ key: input.assetId }, (snapshot) => {
          const trimmed = input.altText.trim();

          return {
            ...snapshot,
            state: Option.map(snapshot.state, (details) => ({
              ...details,
              altText: trimmed === "" ? null : trimmed,
            })),
          };
        }),
      ],
    },
    MarkAiGenerated: {
      optimistic: ({ input }, q) => [
        q.List.patchAll((page) => ({
          ...page,
          entries: page.entries.map((row) =>
            row.assetId === input.assetId ? { ...row, aiGenerated: input.aiGenerated } : row,
          ),
        })),
        q.Details.patch({ key: input.assetId }, (snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (details) => ({
            ...details,
            aiGenerated: input.aiGenerated,
          })),
        })),
      ],
    },
  },
  queries: {
    List: { key: (row) => row.assetId, take: 40 },
  },
  views: {
    Details: viewIdle,
    Usage: viewIdle,
  },
});

export const NotificationsUI = DomainEffectUI.make(NotificationsApi, {
  commands: {
    ChoosePreferences: {
      optimistic: ({ input }, q) => [
        q.Choices.patch({ key: input.userId }, (snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (choice) => ({
            email: input.email === undefined ? choice.email : { ...choice.email, ...input.email },
            everyPost: input.everyPost ?? choice.everyPost,
          })),
        })),
      ],
    },
    MarkAllRead: {
      invalidates: ({ input }, q) => [q.List, q.Unread.entry({ input: { userId: input.userId } })],
      optimistic: ({ input }, q) => [
        q.List.patchAll((page, args) =>
          args.input.userId !== input.userId
            ? page
            : {
                ...page,
                entries:
                  args.input.unread === true
                    ? []
                    : page.entries.map((row) => ({ ...row, read: true })),
              },
        ),
        q.Unread.patch({ input: { userId: input.userId } }, () => ({ count: 0 })),
      ],
    },
    MarkRead: {
      invalidates: ({ input }, q) => [q.List, q.Unread.entry({ input: { userId: input.userId } })],
      optimistic: ({ input }, q) => [
        q.List.patchAll((page, args) =>
          args.input.userId !== input.userId
            ? page
            : {
                ...page,
                entries:
                  args.input.unread === true
                    ? page.entries.filter((row) => row.noticeId !== input.noticeId)
                    : page.entries.map((row) =>
                        row.noticeId === input.noticeId ? { ...row, read: true } : row,
                      ),
              },
        ),
      ],
    },
  },
  queries: {
    List: { key: (row) => row.noticeId, take: 30 },
  },
  views: {
    Choices: viewIdle,
  },
});

export const PublishingUI = DomainEffectUI.make(PublishingApi, {
  commands: {
    CancelPost: {
      optimistic: ({ input }, q) => [
        q.List.patchAll((page) => ({
          ...page,
          entries: page.entries.map((row) =>
            row.postId === input.postId ? { ...row, status: "cancelled" as const } : row,
          ),
        })),
      ],
    },
    CreatePost: { consistency: "strong" },
    DeletePost: {
      consistency: "strong",
      optimistic: ({ input }, q) => [
        q.List.patchAll((page) => ({
          ...page,
          entries: page.entries.filter((row) => row.postId !== input.postId),
        })),
      ],
    },
    ImportPosts: { consistency: "strong" },
    SchedulePost: { consistency: "strong" },
    SendPost: { consistency: "strong" },
    UnschedulePost: {
      optimistic: ({ input }, q) => [
        q.List.patchAll((page) => ({
          ...page,
          entries: page.entries.map((row) =>
            row.postId === input.postId
              ? { ...row, scheduledAt: null, status: "draft" as const }
              : row,
          ),
        })),
      ],
    },
  },
  queries: {
    List: { key: (row) => row.postId, take: 30 },
  },
  views: {
    ApprovalHistory: viewIdle,
    Approvals: viewIdle,
    DefaultOptions: viewIdle,
    Details: viewIdle,
    Discussion: viewIdle,
    FeedCard: viewIdle,
    FeedItems: viewIdle,
    FollowUpDetails: viewIdle,
    ImportProgress: viewIdle,
    Maker: viewIdle,
    PostAttempts: viewIdle,
    PostChanges: viewIdle,
    PostLinkList: viewIdle,
    PostTagList: viewIdle,
    RecyclingCard: viewIdle,
    ReviewThreads: viewIdle,
    RuleDetails: viewIdle,
    RuleFollowUps: viewIdle,
    SetCard: viewIdle,
    Shelf: viewIdle,
    SignatureCard: viewIdle,
    TagCard: viewIdle,
    Timetable: viewIdle,
  },
});

export const ReviewVisitorUI = DomainEffectUI.make(ReviewVisitorApi, {
  views: {
    LinkPage: viewIdle,
  },
});

export const ShortLinksUI = DomainEffectUI.make(ShortLinksApi, {
  queries: {
    List: { key: (row) => row.code, take: 50 },
  },
  views: {
    Clicks: viewIdle,
    Default: viewIdle,
  },
});

export const SocialAccountsUI = DomainEffectUI.make(SocialAccountsApi, {
  commands: {
    DisableAccount: {
      consistency: "strong",
      optimistic: ({ input }, q) => [
        q.Details.patch({ key: input.accountId }, (snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (details) =>
            details._tag === "Present" ? { ...details, status: "disabled" as const } : details,
          ),
        })),
        q.Roster.patchAll((snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (roster) => {
            const entry = roster.accounts[input.accountId];

            if (entry === undefined) {
              return roster;
            }

            return {
              ...roster,
              accounts: {
                ...roster.accounts,
                [input.accountId]: { ...entry, status: "disabled" as const },
              },
            };
          }),
        })),
      ],
    },
    DisconnectAccount: {
      consistency: "strong",
      optimistic: ({ input }, q) => [
        q.Details.patch({ key: input.accountId }, (snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (details) =>
            details._tag === "Present"
              ? { _tag: "Gone" as const, workspaceId: details.workspaceId }
              : details,
          ),
        })),
        q.Roster.patchAll((snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (roster) => {
            if (!(input.accountId in roster.accounts)) {
              return roster;
            }

            const { [input.accountId]: _gone, ...rest } = roster.accounts;

            return { ...roster, accounts: rest };
          }),
        })),
      ],
    },
    EnableAccount: {
      consistency: "strong",
      optimistic: ({ input }, q) => [
        q.Details.patch({ key: input.accountId }, (snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (details) =>
            details._tag === "Present"
              ? {
                  ...details,
                  status: details.reconnectNeeded
                    ? ("reconnectNeeded" as const)
                    : ("active" as const),
                }
              : details,
          ),
        })),
        q.Roster.patchAll((snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (roster) => {
            const entry = roster.accounts[input.accountId];

            if (entry === undefined) {
              return roster;
            }

            return {
              ...roster,
              accounts: {
                ...roster.accounts,
                [input.accountId]: {
                  ...entry,
                  status: entry.reconnectNeeded
                    ? ("reconnectNeeded" as const)
                    : ("active" as const),
                },
              },
            };
          }),
        })),
      ],
    },
    RenameAccount: {
      optimistic: ({ input }, q) => [
        q.Details.patch({ key: input.accountId }, (snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (details) =>
            details._tag === "Present" ? { ...details, label: input.label } : details,
          ),
        })),
        q.Roster.patchAll((snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (roster) => {
            const entry = roster.accounts[input.accountId];

            if (entry === undefined) {
              return roster;
            }

            return {
              ...roster,
              accounts: {
                ...roster.accounts,
                [input.accountId]: { ...entry, label: input.label },
              },
            };
          }),
        })),
      ],
    },
  },
  views: {
    Details: viewIdle,
    LinkStatus: viewIdle,
    Offer: viewIdle,
    PendingLinks: viewIdle,
    Roster: viewIdle,
  },
});

export const WebhooksUI = DomainEffectUI.make(WebhooksApi, {
  queries: {
    List: { key: (row) => row.deliveryId, take: 30 },
  },
  views: {
    Endpoints: viewIdle,
    Standing: viewIdle,
  },
});

// Staff Console Domain EffectUI wrappers (all 7 StaffApis, including the 3 paged Staff queries).
export const AccessStaffUI = DomainEffectUI.make(AccessStaffApi, {
  commands: {
    GrantPartner: { consistency: "strong" },
  },
});

export const AuditLogsStaffUI = DomainEffectUI.make(AuditLogsStaffApi, {
  queries: {
    StaffEntries: { key: (row) => row.id, take: 30 },
  },
});

export const BillingStaffUI = DomainEffectUI.make(BillingStaffApi, {
  commands: {
    ApplyRequest: { consistency: "strong" },
    CloseRequest: { consistency: "strong" },
    GrantLimitOverride: { consistency: "strong" },
    RequirePaymentMethod: { consistency: "strong" },
    RestoreFreeTier: { consistency: "strong" },
    RevokeLimitOverride: { consistency: "strong" },
    SettleCreditProblem: { consistency: "strong" },
  },
  views: {
    CreditProblems: viewIdle,
    LimitOverrides: viewIdle,
    OpenRequests: viewIdle,
    Oversight: viewIdle,
  },
});

export const LegalStaffUI = DomainEffectUI.make(LegalStaffApi, {
  commands: {
    AnswerRequest: {
      consistency: "strong",
      invalidates: (_, q) => [q.Requests],
    },
  },
  queries: {
    Requests: { key: (row) => row.requestId, take: 25 },
  },
});

export const PublishingStaffUI = DomainEffectUI.make(PublishingStaffApi);

export const ShortLinksStaffUI = DomainEffectUI.make(ShortLinksStaffApi, {
  commands: {
    DisableLink: { consistency: "strong" },
    EnableLink: { consistency: "strong" },
  },
  views: {
    Oversight: viewIdle,
  },
});

export const WebhooksStaffUI = DomainEffectUI.make(WebhooksStaffApi, {
  queries: {
    Deliveries: { key: (row) => row.deliveryId, take: 30 },
  },
  views: {
    Oversight: viewIdle,
  },
});

/** Checks whether the signed-in user already belongs to a workspace (for `/` auto-open). */
export class CheckExistingWorkspaceCommand extends Command.Service<CheckExistingWorkspaceCommand>()(
  "peal/CheckExistingWorkspace",
  {
    args: Schema.Struct({}),
    success: Schema.NullOr(Schema.String),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* checkExistingLayer() {
      const workspaces = yield* AccessUI.Workspaces;

      return () =>
        workspaces({ input: {} }).pipe(
          Effect.map((response) => response.workspaces[0]?.workspaceId ?? null),
          Effect.orElseSucceed(() => null),
        );
    }),
  );
}

const runMediaUpload = (
  client: (typeof MediaApi.Client)["Service"],
  args: {
    readonly altText?: string | undefined;
    readonly file: File;
    readonly workspaceId: string;
  },
) =>
  Effect.gen(function* runUploadEffect() {
    const transfer = Option.getOrElse(yield* Effect.serviceOption(Transfer), () => browserTransfer);

    return yield* uploadFile(uploadApiOf(client, args.workspaceId), args.file, {
      altText: args.altText ?? "",
      events: {
        onCompleting: () => {},
        onPrepared: () => {},
        onProgress: () => {},
      },
    }).pipe(
      Effect.provideService(Transfer, transfer),
      Effect.map((media) => ({ assetId: media.id })),
    );
  });

/** Uploads a browser `File` into the workspace's media library via the shared `MediaApi.Client`. */
export class UploadMediaFileCommand extends Command.Service<UploadMediaFileCommand>()(
  "peal/UploadMediaFile",
  {
    args: Schema.Struct({
      file: Schema.instanceOf(File),
      workspaceId: Schema.String,
    }),
    error: Schema.String,
    success: Schema.Struct({ assetId: Schema.String }),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* uploadMediaFileLayer() {
      const client = yield* MediaApi.Client;

      return ({ file, workspaceId }) =>
        runMediaUpload(client, { file, workspaceId }).pipe(Effect.mapError((err) => err.reason));
    }),
  );
}

/**
 * Structured media upload command for the Media Library: supports optional
 * alt-text carryover on retry and preserves typed `UploadFailed` (`reason` +
 * byte/length `limit`) for localized error rendering.
 */
export class UploadMediaAssetCommand extends Command.Service<UploadMediaAssetCommand>()(
  "peal/UploadMediaAsset",
  {
    args: Schema.Struct({
      altText: Schema.optionalKey(Schema.String),
      file: Schema.instanceOf(File),
      workspaceId: Schema.String,
    }),
    error: UploadFailed,
    success: Schema.Struct({ assetId: Schema.String }),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* uploadMediaAssetLayer() {
      const client = yield* MediaApi.Client;

      return ({ altText, file, workspaceId }) =>
        runMediaUpload(client, { altText, file, workspaceId });
    }),
  );
}

const BaseDomainUILayers = Layer.mergeAll(
  AccessUI.layer,
  AccessStaffUI.layer,
  AdsUI.layer,
  AnalyticsUI.layer,
  AgentUI.layer,
  AssistantUI.layer,
  AuditLogsUI.layer,
  AuditLogsStaffUI.layer,
  BillingUI.layer,
  BillingStaffUI.layer,
  BlogsUI.layer,
  InboxUI.layer,
  LegalUI.layer,
  LegalStaffUI.layer,
  MediaUI.layer,
  NotificationsUI.layer,
  PublishingUI.layer,
  PublishingStaffUI.layer,
  ReviewVisitorUI.layer,
  ShortLinksUI.layer,
  ShortLinksStaffUI.layer,
  SocialAccountsUI.layer,
  WebhooksUI.layer,
  WebhooksStaffUI.layer,
);

/** All 24 Domain EffectUI layers (17 Member/Visitor + 7 Staff) + derived domain commands. */
export const AllDomainUILayers = Layer.provideMerge(
  Layer.mergeAll(
    CheckExistingWorkspaceCommand.layer,
    UploadMediaFileCommand.layer,
    UploadMediaAssetCommand.layer,
  ),
  BaseDomainUILayers,
);

/**
 * Concurrency-safe `CommandHeaders` scoped to a single workspace (or `null`
 * outside workspace routes).
 *
 * - On SSR (`HttpServerRequest` present): forwards that request's `cookie`,
 *   `traceparent`, and `tracestate` headers plus `peal-workspace` only when
 *   `workspaceId !== null`. Zero mutable globals are read or written.
 * - In the browser (`HttpServerRequest` absent): attaches `peal-workspace`
 *   only when `workspaceId !== null`, plus PostHog session header and W3C
 *   `traceparent`.
 */
export const commandHeadersFor = (workspaceId: string | null) =>
  Layer.succeed(DomainEffectUI.CommandHeaders, {
    get: () =>
      Effect.serviceOption(HttpServerRequest.HttpServerRequest).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () =>
              Effect.sync(() => {
                const headers: Record<string, string> = {};

                if (workspaceId !== null) {
                  headers[workspaceHeader] = workspaceId;
                }

                const sessionId = namedSession();

                if (sessionId !== null) {
                  headers[sessionHeader] = sessionId;
                }

                const { traceId, traceparent } = generateTraceparent();

                rememberTraceId(traceId);
                headers["traceparent"] = traceparent;

                return headers;
              }),
            onSome: (request) =>
              Effect.sync(() => {
                const headers: Record<string, string> = {};
                const { cookie, traceparent, tracestate } = request.headers;

                if (cookie !== undefined) {
                  headers["cookie"] = cookie;
                }

                if (traceparent !== undefined) {
                  headers["traceparent"] = traceparent;
                }

                if (tracestate !== undefined) {
                  headers["tracestate"] = tracestate;
                }

                if (workspaceId !== null) {
                  headers[workspaceHeader] = workspaceId;
                }

                return headers;
              }),
          }),
        ),
      ),
  });

/**
 * Workspace-scoped Domain EffectUI services + isolated `Query.Cache`.
 *
 * Provided inside `WorkspaceBoundary` keyed by `workspaceId`, wrapped in
 * `Layer.fresh` so the child `Component.provide` gets a fresh `MemoMap` and
 * never reuses the root's `commandHeadersFor(null)` memoized UI layers.
 * Switching workspaces tears down the old cache/receipts/headers and mounts
 * fresh ones with zero cross-workspace cache collisions.
 */
export const workspaceDomainLayer = (workspaceId: string) =>
  Layer.fresh(
    Layer.merge(
      AllDomainUILayers.pipe(Layer.provide(commandHeadersFor(workspaceId))),
      Query.layer(),
    ),
  );

const browserProtocol = (name: DomainApiName) =>
  Layer.unwrap(
    Effect.sync(() =>
      noticingRefusals(
        byWorkspace(
          `${globalThis.location.origin}${browserRpcPath(name)}`,
          Domain.protocolWebSocket,
        ),
      ),
    ),
  );

const serverProtocol = (name: DomainApiName) =>
  Layer.unwrap(
    serverUrl.pipe(
      Effect.orDie,
      Effect.map((base) =>
        Domain.protocolHttp(`${base.replace(/\/+$/u, "")}${serverRpcPath(name)}`),
      ),
    ),
  );

/** Shared Domain RPC clients in the browser (one set per tab). */
export const BrowserClientsLayer: Layer.Layer<DomainClients> = clientsAt(browserProtocol).pipe(
  Layer.provide(
    Layer.mergeAll(
      FetchHttpClient.layer,
      boundedReauthWebSocket().pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal)),
    ),
  ),
);

/** Shared Domain RPC clients on the SSR server. */
export const ServerClientsLayer: Layer.Layer<DomainClients> = clientsAt(serverProtocol).pipe(
  Layer.provide(FetchHttpClient.layer),
);

/**
 * Root Domain EffectUI layer for the browser: provides both non-workspace
 * EffectUI services (`workspaceId = null`) and `DomainClients` for nested
 * workspace boundaries.
 */
export const BrowserDomainLayer = Layer.provideMerge(
  AllDomainUILayers.pipe(Layer.provide(commandHeadersFor(null))),
  BrowserClientsLayer,
);

/**
 * Root Domain EffectUI layer for SSR on the server: provides both
 * non-workspace EffectUI services (`workspaceId = null`) and `DomainClients`
 * for nested workspace boundaries.
 */
export const ServerDomainLayer = Layer.provideMerge(
  AllDomainUILayers.pipe(Layer.provide(commandHeadersFor(null))),
  ServerClientsLayer,
);
