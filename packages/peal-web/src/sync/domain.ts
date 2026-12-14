import * as EffectUI from "@alchemy.run/domain/EffectUI";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Component, UiSchema } from "effect/ui";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { MemberApi as AgentApi } from "peal-domain-agent/MemberApi.api";
import { MemberApi as AnalyticsApi } from "peal-domain-analytics/MemberApi.api";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { MemberApi as BlogsApi } from "peal-domain-blogs/MemberApi.api";
import type { CommentRow } from "peal-domain-inbox/Comment/CommentStore";
import type { ConversationRow } from "peal-domain-inbox/Conversation/ConversationStore";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import type { ReviewRow } from "peal-domain-inbox/Review/Reviews.query";
import type { AssetRow } from "peal-domain-media/Asset/AssetIndex";
import { altTextOf, maxAltTextLength } from "peal-domain-media/Asset/Text";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as NotificationsApi } from "peal-domain-notifications/MemberApi.api";
import {
  changed as applyEmailChange,
  defaultEmail,
} from "peal-domain-notifications/Preferences/Email";
import { hasChangeCallInFlight } from "peal-domain-publishing/Change/Change";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { PostRow } from "peal-domain-publishing/Post/PostIndex";
import type { PostState, Written } from "peal-domain-publishing/Post/PostState";
import {
  hasCallInFlight,
  isDropped,
  isSettled,
  resultOf,
} from "peal-domain-publishing/Post/Target";
import { grace, isPast } from "peal-domain-publishing/Schedule/Schedule";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { Entry as RosterEntrySchema } from "peal-domain-social-accounts/Account/Roster.view";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { MemberApi as WebhooksApi } from "peal-domain-webhooks/MemberApi.api";
import { extractQueryDenialTag, isRejectionQueryCause } from "#sync/refusals";

/**
 * Explicit PII-safe IndexedDB persistence allowlist audited by tests.
 * Never persists secrets, API keys (`Keys`, `PartnerKeys`), billing, legal,
 * audit logs, staff data, or third-party inbox personal messages.
 */
export const PERSISTED_DOMAIN_ALLOWLIST = {
  access: {
    queries: ["Workspaces", "BySlug"] as const,
    views: [] as const,
  },
  publishing: {
    queries: ["List", "Abilities"] as const,
    views: ["Details", "TagCard", "Approvals"] as const,
  },
  "social-accounts": {
    queries: [] as const,
    views: ["Roster", "Details"] as const,
  },
} as const;

/**
 * Person-scoped `AccessApi` operations that must NOT send `peal-workspace`,
 * so users can always list/switch workspaces even when the active workspace is
 * revoked (`WorkspaceNotFound`) or requires 2FA (`SecondStepRequired`).
 */
export const PERSON_SCOPED_ACCESS_OPERATIONS: ReadonlySet<string> = new Set([
  "Workspaces",
  "BySlug",
  "CreateWorkspace",
  "CloseAccount",
  "Closure",
]);

export const headersForAccessOperation = (
  operationName: string,
  workspaceId: string | undefined,
): Readonly<Record<string, string>> =>
  workspaceId === undefined || PERSON_SCOPED_ACCESS_OPERATIONS.has(operationName)
    ? {}
    : { [workspaceHeader]: workspaceId };

const ownerCountOf = (members: Readonly<Record<string, string>>): number =>
  Object.values(members).filter((role) => role === "owner").length;

/**
 * Short idle TTL for Domain.View stream queries so unwatched HTTP/1.1 `watch`
 * streams close promptly on route/inspector/tab unmount instead of holding
 * browser per-origin connection slots for Effect UI's 5-minute default, while
 * surviving same-frame handoffs (e.g., Posts -> Drafts) without reconnecting.
 */
export const VIEW_IDLE_TTL = "500 millis" as const;

export const AccessUI = EffectUI.make(AccessApi, {
  staleTime: "30 seconds",
  queries: {
    Workspaces: { persist: true },
    BySlug: { persist: true },
  },
  views: {
    Members: { idleTimeToLive: VIEW_IDLE_TTL },
    Keys: { idleTimeToLive: VIEW_IDLE_TTL },
    Closure: { idleTimeToLive: VIEW_IDLE_TTL },
    Partnership: { idleTimeToLive: VIEW_IDLE_TTL },
    PartnerKeys: { idleTimeToLive: VIEW_IDLE_TTL },
  },
  commands: {
    CreateWorkspace: {
      consistency: "strong",
      invalidates: (_args, queries) => [queries.Workspaces, queries.BySlug],
    },
    RenameWorkspace: {
      optimistic: ({ input }, queries) => [
        queries.Members.patch({ key: input.workspaceId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (roster) => ({ ...roster, name: input.name })),
        })),
      ],
      invalidates: (_args, queries) => [queries.Workspaces, queries.BySlug, queries.Members],
    },
    ChangeSlug: {
      invalidates: (_args, queries) => [queries.Workspaces, queries.BySlug, queries.Members],
    },
    DeleteWorkspace: {
      invalidates: (_args, queries) => [queries.Workspaces, queries.BySlug],
    },
    RequireTwoStep: {
      optimistic: ({ input }, queries) => [
        queries.Members.patch({ key: input.workspaceId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (roster) => ({
            ...roster,
            twoStepRequired: input.required,
          })),
        })),
      ],
      invalidates: (_args, queries) => [queries.Members, queries.Workspaces, queries.BySlug],
    },
    ChangeRole: {
      optimistic: ({ input }, queries) => [
        queries.Members.patch({ key: input.workspaceId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (roster) => {
            const currentRole = roster.members[input.userId];
            if (currentRole === undefined) {
              return roster;
            }
            if (
              currentRole === "owner" &&
              input.role !== "owner" &&
              ownerCountOf(roster.members) <= 1
            ) {
              return roster;
            }
            return { ...roster, members: { ...roster.members, [input.userId]: input.role } };
          }),
        })),
      ],
      invalidates: (_args, queries) => [queries.Members],
    },
    RemoveMember: {
      optimistic: ({ input }, queries) => [
        queries.Members.patch({ key: input.workspaceId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (roster) => {
            const currentRole = roster.members[input.userId];
            if (
              currentRole === undefined ||
              (currentRole === "owner" && ownerCountOf(roster.members) <= 1)
            ) {
              return roster;
            }
            const { [input.userId]: _removed, ...members } = roster.members;
            return { ...roster, members };
          }),
        })),
      ],
      invalidates: (_args, queries) => [queries.Members],
    },
    Invite: {
      invalidates: (_args, queries) => [queries.Members, queries.PendingInvitations],
    },
    CancelInvitation: {
      optimistic: ({ input }, queries) => [
        queries.Members.patch({ key: input.workspaceId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (roster) => {
            if (roster.invitations[input.invitationId] === undefined) {
              return roster;
            }
            const { [input.invitationId]: _removed, ...invitations } = roster.invitations;
            return { ...roster, invitations };
          }),
        })),
      ],
      invalidates: (_args, queries) => [queries.Members, queries.PendingInvitations],
    },
    RevokeKey: {
      optimistic: ({ input }, queries) => [
        queries.Keys.patchAll((snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) => {
            const existing = state.keys[input.keyId];
            if (existing === undefined || existing.revokedAt !== null) {
              return state;
            }
            return {
              keys: {
                ...state.keys,
                [input.keyId]: { ...existing, revokedAt: DateTime.nowUnsafe() },
              },
            };
          }),
        })),
      ],
      invalidates: (_args, queries) => [queries.Keys],
    },
  },
});

const matchesListInput = (
  row: PostRow,
  input: {
    readonly status?: PostRow["status"] | undefined;
    readonly statuses?: ReadonlyArray<PostRow["status"]> | undefined;
    readonly result?: PostRow["result"] | undefined;
  },
): boolean => {
  if (input.status !== undefined && row.status !== input.status) {
    return false;
  }
  if (input.statuses !== undefined && !input.statuses.includes(row.status)) {
    return false;
  }
  if (input.result !== undefined && row.result !== input.result) {
    return false;
  }
  return true;
};

const patchPostRow = (
  rows: ReadonlyArray<PostRow>,
  postId: string,
  listInput: {
    readonly status?: PostRow["status"] | undefined;
    readonly statuses?: ReadonlyArray<PostRow["status"]> | undefined;
    readonly result?: PostRow["result"] | undefined;
  },
  update: (row: PostRow) => PostRow | null,
): ReadonlyArray<PostRow> => {
  let changed = false;
  const next: Array<PostRow> = [];
  for (const row of rows) {
    if (row.postId !== postId) {
      next.push(row);
      continue;
    }
    const updated = update(row);
    if (updated === row) {
      next.push(row);
      continue;
    }
    changed = true;
    if (updated !== null && matchesListInput(updated, listInput)) {
      next.push(updated);
    }
  }
  return changed ? next : rows;
};

const unscheduledWritten = ({ scheduledBy: _by, scheduledVia: _via, ...post }: Written): Written =>
  post;

const isInstantPastGrace = (at: DateTime.Utc, now: DateTime.Utc): boolean =>
  DateTime.isLessThan(at, DateTime.subtractDuration(now, grace));

export const PublishingUI = EffectUI.make(PublishingApi, {
  staleTime: "30 seconds",
  queries: {
    List: {
      key: (row) => row.postId,
      take: 50,
      persist: true,
    },
    Abilities: { persist: true },
  },
  views: {
    Details: { persist: true, idleTimeToLive: VIEW_IDLE_TTL },
    TagCard: { persist: true, idleTimeToLive: VIEW_IDLE_TTL },
    Approvals: { persist: true, idleTimeToLive: VIEW_IDLE_TTL },
    Shelf: { idleTimeToLive: VIEW_IDLE_TTL },
    Timetable: { idleTimeToLive: VIEW_IDLE_TTL },
    SignatureCard: { idleTimeToLive: VIEW_IDLE_TTL },
    SetCard: { idleTimeToLive: VIEW_IDLE_TTL },
  },
  commands: {
    DeletePost: {
      optimistic: ({ input }, queries) => [
        queries.List.patchAll((page, args) => ({
          ...page,
          entries: patchPostRow(page.entries, input.postId, args.input, (row) =>
            row.status === "scheduled" || row.status === "pendingApproval" ? row : null,
          ),
        })),
        queries.Details.patch({ key: input.postId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) => {
            if (state._tag !== "Created") {
              return state;
            }
            const deleted: PostState = { _tag: "Deleted", workspaceId: state.workspaceId };
            return Match.value(state.status).pipe(
              Match.withReturnType<PostState>(),
              Match.tagsExhaustive({
                Draft: () => deleted,
                Cancelled: () => deleted,
                Publishing: () => (state.targets.some(hasCallInFlight) ? state : deleted),
                Finished: () =>
                  state.targets.some((target) => hasChangeCallInFlight(target.change))
                    ? state
                    : deleted,
                Scheduled: () => state,
                PendingApproval: () => state,
              }),
            );
          }),
        })),
      ],
    },
    CancelPost: {
      optimistic: ({ input }, queries) => [
        queries.List.patchAll((page, args) => ({
          ...page,
          entries: patchPostRow(page.entries, input.postId, args.input, (row) =>
            row.status === "draft" || row.status === "scheduled" || row.status === "pendingApproval"
              ? { ...row, status: "cancelled", result: null }
              : row,
          ),
        })),
        queries.Details.patch({ key: input.postId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) => {
            if (state._tag !== "Created") {
              return state;
            }
            const cancelledAt = DateTime.nowUnsafe();
            if (state.status._tag === "Publishing") {
              const hadPending = state.targets.some((target) => target.status._tag === "Pending");
              const targets = state.targets.map((target) => {
                if (target.status._tag === "Publishing") {
                  return { ...target, status: { ...target.status, cancelRequested: true } };
                }
                if (target.status._tag === "Pending") {
                  return { ...target, status: { _tag: "Cancelled" as const, cancelledAt } };
                }
                return target;
              });
              if (hadPending && targets.every(isSettled)) {
                return {
                  ...state,
                  targets,
                  status: {
                    _tag: "Finished" as const,
                    schedule: state.status.schedule,
                    month: state.status.month,
                    startedAt: state.status.startedAt,
                    finishedAt: cancelledAt,
                    result: resultOf(targets),
                  },
                };
              }
              return { ...state, targets };
            }
            if (
              state.status._tag !== "Draft" &&
              state.status._tag !== "Scheduled" &&
              state.status._tag !== "PendingApproval"
            ) {
              return state;
            }
            return {
              ...state,
              targets: state.targets.map((target) => ({
                ...target,
                status: { _tag: "Cancelled" as const, cancelledAt },
              })),
              status: {
                _tag: "Cancelled" as const,
                cancelledAt,
                schedule: state.status._tag === "Draft" ? null : state.status.schedule,
              },
            };
          }),
        })),
      ],
    },
    UnschedulePost: {
      optimistic: ({ input }, queries) => [
        queries.List.patchAll((page, args) => ({
          ...page,
          entries: patchPostRow(page.entries, input.postId, args.input, (row) =>
            row.status === "scheduled" || row.status === "pendingApproval"
              ? { ...row, status: "draft" }
              : row,
          ),
        })),
        queries.Details.patch({ key: input.postId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) =>
            state._tag === "Created" &&
            (state.status._tag === "Scheduled" || state.status._tag === "PendingApproval")
              ? {
                  ...unscheduledWritten(state),
                  revision: state.revision + 1,
                  status: { _tag: "Draft" as const },
                }
              : state,
          ),
        })),
      ],
    },
    ApprovePost: {
      optimistic: ({ input }, queries) => [
        queries.List.patchAll((page, args) => {
          const now = DateTime.nowUnsafe();
          return {
            ...page,
            entries: patchPostRow(page.entries, input.postId, args.input, (row) => {
              if (row.status !== "pendingApproval") {
                return row;
              }
              const late = row.scheduledAt !== null && isInstantPastGrace(row.scheduledAt, now);
              return { ...row, status: late ? "draft" : "scheduled" };
            }),
          };
        }),
        queries.Details.patch({ key: input.postId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) => {
            if (
              state._tag !== "Created" ||
              state.status._tag !== "PendingApproval" ||
              state.status.requestId !== input.requestId ||
              state.status.subjectHash !== input.subjectHash
            ) {
              return state;
            }
            const now = DateTime.nowUnsafe();
            const late =
              isPast(state.status.schedule, now) ||
              state.targets.some(
                (target) =>
                  !isDropped(target) &&
                  target.schedule !== undefined &&
                  isPast(target.schedule, now),
              );
            return {
              ...state,
              revision: state.revision + 1,
              approvedSubject: state.status.subjectHash,
              status: late
                ? { _tag: "Draft" as const }
                : {
                    _tag: "Scheduled" as const,
                    schedule: state.status.schedule,
                    slot: state.status.slot,
                    month: state.status.month,
                  },
            };
          }),
        })),
      ],
    },
    RejectPost: {
      optimistic: ({ input }, queries) => [
        queries.List.patchAll((page, args) => ({
          ...page,
          entries: patchPostRow(page.entries, input.postId, args.input, (row) =>
            row.status === "pendingApproval" ? { ...row, status: "draft" } : row,
          ),
        })),
        queries.Details.patch({ key: input.postId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) =>
            state._tag === "Created" &&
            state.status._tag === "PendingApproval" &&
            state.status.requestId === input.requestId &&
            state.status.subjectHash === input.subjectHash
              ? {
                  ...unscheduledWritten(state),
                  revision: state.revision + 1,
                  status: { _tag: "Draft" as const },
                }
              : state,
          ),
        })),
      ],
    },
    ChooseApprovals: {
      optimistic: ({ input }, queries) => [
        queries.Approvals.patch({ key: input.workspaceId }, (snap) => ({
          ...snap,
          state: Option.some({ approvals: input.approvals }),
        })),
      ],
      invalidates: (_args, queries) => [queries.Approvals],
    },
    CreateTag: {
      invalidates: (_args, queries) => [queries.Shelf, queries.TagCard],
    },
    ChangeTag: {
      invalidates: (_args, queries) => [queries.Shelf, queries.TagCard],
    },
    RemoveTag: {
      invalidates: (_args, queries) => [queries.Shelf, queries.TagCard],
    },
    CreateQueue: {
      invalidates: (_args, queries) => [queries.Shelf, queries.Timetable],
    },
    ChangeQueue: {
      invalidates: (_args, queries) => [queries.Shelf, queries.Timetable],
    },
    RemoveQueue: {
      invalidates: (_args, queries) => [queries.Shelf, queries.Timetable],
    },
    CreateSignature: {
      invalidates: (_args, queries) => [queries.Shelf, queries.SignatureCard],
    },
    ChangeSignature: {
      invalidates: (_args, queries) => [queries.Shelf, queries.SignatureCard],
    },
    RemoveSignature: {
      invalidates: (_args, queries) => [queries.Shelf, queries.SignatureCard],
    },
    CreateSocialAccountSet: {
      invalidates: (_args, queries) => [queries.Shelf, queries.SetCard],
    },
    ChangeSocialAccountSet: {
      invalidates: (_args, queries) => [queries.Shelf, queries.SetCard],
    },
    RemoveSocialAccountSet: {
      invalidates: (_args, queries) => [queries.Shelf, queries.SetCard],
    },
  },
});

const enabledStatusOf = (
  status: RosterEntry["status"],
  reconnectNeeded: boolean,
): RosterEntry["status"] => {
  if (status === "pending") {
    return "pending";
  }
  return reconnectNeeded ? "reconnectNeeded" : "active";
};

const patchRosterEntry = (
  accounts: Readonly<Record<string, RosterEntry>>,
  accountId: string,
  update: (entry: RosterEntry) => RosterEntry | null,
) => {
  const current = accounts[accountId];
  if (current === undefined || current.status === "pending") {
    return accounts;
  }
  const updated = update(current);
  if (updated === current) {
    return accounts;
  }
  if (updated === null) {
    const { [accountId]: _removed, ...rest } = accounts;
    return rest;
  }
  return { ...accounts, [accountId]: updated };
};

export const SocialAccountsUI = EffectUI.make(SocialAccountsApi, {
  staleTime: "30 seconds",
  views: {
    Roster: { persist: true, idleTimeToLive: VIEW_IDLE_TTL },
    Details: { persist: true, idleTimeToLive: VIEW_IDLE_TTL },
  },
  commands: {
    DisableAccount: {
      optimistic: ({ input }, queries) => [
        queries.Roster.patchAll((snap) => ({
          ...snap,
          state: Option.map(snap.state, (roster) => ({
            ...roster,
            accounts: patchRosterEntry(roster.accounts, input.accountId, (current) => ({
              ...current,
              status: "disabled" as const,
            })),
          })),
        })),
        queries.Details.patch({ key: input.accountId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) =>
            state._tag === "Present" && state.status !== "pending"
              ? { ...state, status: "disabled" as const }
              : state,
          ),
        })),
      ],
    },
    EnableAccount: {
      optimistic: ({ input }, queries) => [
        queries.Roster.patchAll((snap) => ({
          ...snap,
          state: Option.map(snap.state, (roster) => ({
            ...roster,
            accounts: patchRosterEntry(roster.accounts, input.accountId, (current) => ({
              ...current,
              status: enabledStatusOf(current.status, current.reconnectNeeded),
            })),
          })),
        })),
        queries.Details.patch({ key: input.accountId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) =>
            state._tag === "Present" && state.status !== "pending"
              ? { ...state, status: enabledStatusOf(state.status, state.reconnectNeeded) }
              : state,
          ),
        })),
      ],
    },
    DisconnectAccount: {
      optimistic: ({ input }, queries) => [
        queries.Roster.patchAll((snap) => ({
          ...snap,
          state: Option.map(snap.state, (roster) => ({
            ...roster,
            accounts: patchRosterEntry(roster.accounts, input.accountId, () => null),
          })),
        })),
        queries.Details.patch({ key: input.accountId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) =>
            state._tag === "Present" && state.status !== "pending"
              ? { _tag: "Gone" as const, workspaceId: state.workspaceId }
              : state,
          ),
        })),
      ],
    },
    RenameAccount: {
      optimistic: ({ input }, queries) => [
        queries.Roster.patchAll((snap) => ({
          ...snap,
          state: Option.map(snap.state, (roster) => ({
            ...roster,
            accounts: patchRosterEntry(roster.accounts, input.accountId, (current) => ({
              ...current,
              label: input.label,
            })),
          })),
        })),
        queries.Details.patch({ key: input.accountId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) =>
            state._tag === "Present" && state.status !== "pending"
              ? { ...state, label: input.label }
              : state,
          ),
        })),
      ],
    },
  },
});

const patchCommentRow = (
  rows: ReadonlyArray<CommentRow>,
  commentId: string,
  update: (row: CommentRow) => CommentRow,
): ReadonlyArray<CommentRow> => {
  let changed = false;
  const next = rows.map((row) => {
    if (row.commentId !== commentId) {
      return row;
    }
    const updated = update(row);
    if (updated !== row) {
      changed = true;
    }
    return updated;
  });
  return changed ? next : rows;
};

const patchConversationRow = (
  rows: ReadonlyArray<ConversationRow>,
  conversationId: string,
  listInput: {
    readonly status?: ConversationRow["status"] | undefined;
    readonly unread?: boolean | undefined;
    readonly folder?: "inbox" | "requests" | undefined;
  },
  update: (row: ConversationRow) => ConversationRow,
): ReadonlyArray<ConversationRow> => {
  let changed = false;
  const next: Array<ConversationRow> = [];
  for (const row of rows) {
    if (row.conversationId !== conversationId) {
      next.push(row);
      continue;
    }
    const updated = update(row);
    if (updated === row) {
      next.push(row);
      continue;
    }
    changed = true;
    const statusOk =
      listInput.status === undefined || (updated.status ?? "active") === listInput.status;
    const unreadOk = listInput.unread === undefined || updated.unread === listInput.unread;
    const folderOk =
      listInput.folder === undefined ||
      (listInput.folder === "requests" ? updated.request : !updated.request);
    if (statusOk && unreadOk && folderOk) {
      next.push(updated);
    }
  }
  return changed ? next : rows;
};

const reviewRowWaitingWhenOpen = (row: ReviewRow): boolean => {
  if (row.locationReply !== null) {
    return false;
  }
  const withdrawnAt =
    row.withdrawal?._tag === "Done" ? DateTime.toEpochMillis(row.withdrawal.at) : null;
  return !row.replies.some(
    (reply) =>
      reply.status._tag !== "Failed" &&
      (withdrawnAt === null || DateTime.toEpochMillis(reply.writtenAt) > withdrawnAt),
  );
};

const patchReviewRow = (
  rows: ReadonlyArray<ReviewRow>,
  reviewId: string,
  listInput: { readonly status?: "active" | "archived" | undefined },
  update: (row: ReviewRow) => ReviewRow,
): ReadonlyArray<ReviewRow> => {
  let changed = false;
  const next: Array<ReviewRow> = [];
  for (const row of rows) {
    if (row.reviewId !== reviewId) {
      next.push(row);
      continue;
    }
    const updated = update(row);
    if (updated === row) {
      next.push(row);
      continue;
    }
    changed = true;
    const statusOk =
      listInput.status === undefined || (listInput.status === "archived") === updated.archived;
    if (statusOk) {
      next.push(updated);
    }
  }
  return changed ? next : rows;
};

/**
 * Strictly in-memory Inbox domain client: NEVER sets `persist: true` on any
 * query or view so third-party commenter, DM, and reviewer personal data is
 * never written to IndexedDB.
 */
export const InboxUI = EffectUI.make(InboxApi, {
  staleTime: "15 seconds",
  queries: {
    Threads: { key: (row) => row.threadId, take: 50 },
    Comments: { key: (row) => row.commentId, take: 50 },
    Conversations: { key: (row) => row.conversationId, take: 50 },
    Messages: { key: (row) => row.platformMessageId, take: 50 },
    Reviews: { key: (row) => row.reviewId, take: 50 },
  },
  views: {
    Handling: { idleTimeToLive: VIEW_IDLE_TTL },
    ThreadHandling: { idleTimeToLive: VIEW_IDLE_TTL },
    Details: { idleTimeToLive: VIEW_IDLE_TTL },
    PrivateReplies: { idleTimeToLive: VIEW_IDLE_TTL },
    Messaging: { idleTimeToLive: VIEW_IDLE_TTL },
    Applications: { idleTimeToLive: VIEW_IDLE_TTL },
    Outbox: { idleTimeToLive: VIEW_IDLE_TTL },
  },
  commands: {
    ArchiveComment: {
      optimistic: ({ input }, queries) => [
        queries.Comments.patchAll((page) => ({
          ...page,
          entries: patchCommentRow(page.entries, input.commentId, (row) =>
            row.archived ? row : { ...row, archived: true },
          ),
        })),
      ],
      invalidates: (_args, queries) => [queries.Threads, queries.Comments],
    },
    OpenComment: {
      optimistic: ({ input }, queries) => [
        queries.Comments.patchAll((page) => ({
          ...page,
          entries: patchCommentRow(page.entries, input.commentId, (row) =>
            !row.archived ? row : { ...row, archived: false },
          ),
        })),
      ],
      invalidates: (_args, queries) => [queries.Threads, queries.Comments],
    },
    ReplyToComment: {
      optimistic: ({ input }, queries) => [
        queries.Comments.patchAll((page) => ({
          ...page,
          entries: patchCommentRow(page.entries, input.commentId, (row) =>
            row.answered ? row : { ...row, answered: true },
          ),
        })),
      ],
      invalidates: (_args, queries) => [queries.Threads, queries.Comments],
    },
    ModerateComment: {
      invalidates: (_args, queries) => [queries.Threads, queries.Comments],
    },
    MarkConversationRead: {
      optimistic: ({ input }, queries) => [
        queries.Conversations.patchAll((page, args) => ({
          ...page,
          entries: patchConversationRow(page.entries, input.conversationId, args.input, (row) =>
            row.unread ? { ...row, unread: false, readAt: DateTime.nowUnsafe() } : row,
          ),
        })),
      ],
      invalidates: (_args, queries) => [queries.Conversations, queries.UnreadCount],
    },
    SetConversationStatus: {
      optimistic: ({ input }, queries) => [
        queries.Conversations.patchAll((page, args) => ({
          ...page,
          entries: patchConversationRow(page.entries, input.conversationId, args.input, (row) =>
            (row.status ?? "active") === input.status ? row : { ...row, status: input.status },
          ),
        })),
      ],
      invalidates: (_args, queries) => [queries.Conversations, queries.UnreadCount],
    },
    AcceptConversation: {
      optimistic: ({ input }, queries) => [
        queries.Conversations.patchAll((page, args) => ({
          ...page,
          entries: patchConversationRow(page.entries, input.conversationId, args.input, (row) =>
            row.request ? { ...row, request: false } : row,
          ),
        })),
      ],
      invalidates: (_args, queries) => [queries.Conversations],
    },
    SendMessage: {
      invalidates: (_args, queries) => [
        queries.Conversations,
        queries.Messages,
        queries.UnreadCount,
      ],
    },
    ArchiveReview: {
      optimistic: ({ input }, queries) => [
        queries.Reviews.patchAll((page, args) => ({
          ...page,
          entries: patchReviewRow(page.entries, input.reviewId, args.input, (row) =>
            row.archived ? row : { ...row, archived: true, waiting: false },
          ),
        })),
      ],
      invalidates: (_args, queries) => [queries.Reviews],
    },
    OpenReview: {
      optimistic: ({ input }, queries) => [
        queries.Reviews.patchAll((page, args) => ({
          ...page,
          entries: patchReviewRow(page.entries, input.reviewId, args.input, (row) =>
            !row.archived
              ? row
              : { ...row, archived: false, waiting: reviewRowWaitingWhenOpen(row) },
          ),
        })),
      ],
      invalidates: (_args, queries) => [queries.Reviews],
    },
    ReplyToReview: {
      invalidates: (_args, queries) => [queries.Reviews],
    },
    WithdrawReviewReply: {
      invalidates: (_args, queries) => [queries.Reviews],
    },
  },
});

const patchAssetRow = (
  rows: ReadonlyArray<AssetRow>,
  assetId: string,
  update: (row: AssetRow) => AssetRow,
): ReadonlyArray<AssetRow> => {
  let changed = false;
  const next = rows.map((row) => {
    if (row.assetId !== assetId) {
      return row;
    }
    const updated = update(row);
    if (updated !== row) {
      changed = true;
    }
    return updated;
  });
  return changed ? next : rows;
};

/**
 * Strictly in-memory Agent domain client: personal prompts, conversation
 * history, and approval digests must never be written to IndexedDB.
 */
export const AgentUI = EffectUI.make(AgentApi, {
  staleTime: "15 seconds",
  views: {
    Details: { idleTimeToLive: VIEW_IDLE_TTL },
    History: { idleTimeToLive: VIEW_IDLE_TTL },
    PersonalSkills: { idleTimeToLive: VIEW_IDLE_TTL },
    WorkspaceSkills: { idleTimeToLive: VIEW_IDLE_TTL },
  },
  commands: {
    StartConversation: {
      consistency: "strong",
      invalidates: (_args, queries) => [queries.History, queries.Details],
    },
    SendMessage: {
      invalidates: (_args, queries) => [queries.History, queries.Details],
    },
    RenameConversation: {
      optimistic: ({ input }, queries) => [
        queries.History.patchAll((snap) => ({
          ...snap,
          state: Option.map(snap.state, (history) => ({
            listed: history.listed.map((item) =>
              item.conversationId === input.conversationId ? { ...item, title: input.title } : item,
            ),
          })),
        })),
        queries.Details.patch({ key: input.conversationId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (details) => ({ ...details, title: input.title })),
        })),
      ],
      invalidates: (_args, queries) => [queries.History, queries.Details],
    },
    StarConversation: {
      optimistic: ({ input }, queries) => [
        queries.History.patchAll((snap) => ({
          ...snap,
          state: Option.map(snap.state, (history) => ({
            listed: history.listed.map((item) =>
              item.conversationId === input.conversationId
                ? { ...item, starred: input.starred }
                : item,
            ),
          })),
        })),
        queries.Details.patch({ key: input.conversationId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (details) => ({ ...details, starred: input.starred })),
        })),
      ],
      invalidates: (_args, queries) => [queries.History, queries.Details],
    },
    DeleteConversation: {
      optimistic: ({ input }, queries) => [
        queries.History.patchAll((snap) => ({
          ...snap,
          state: Option.map(snap.state, (history) => ({
            listed: history.listed.filter((item) => item.conversationId !== input.conversationId),
          })),
        })),
      ],
      invalidates: (_args, queries) => [queries.History, queries.Details],
    },
    ApproveChange: {
      optimistic: ({ input }, queries) => [
        queries.Details.patch({ key: input.conversationId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (details) => {
            const current = details.approvals[input.approvalId];
            if (
              current === undefined ||
              current.status !== "asked" ||
              current.digest !== input.digest
            ) {
              return details;
            }
            return {
              ...details,
              approvals: {
                ...details.approvals,
                [input.approvalId]: { ...current, status: "approved" as const },
              },
            };
          }),
        })),
      ],
      invalidates: (_args, queries) => [queries.Details],
    },
    RejectChange: {
      optimistic: ({ input }, queries) => [
        queries.Details.patch({ key: input.conversationId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (details) => {
            const current = details.approvals[input.approvalId];
            if (current === undefined || current.status !== "asked") {
              return details;
            }
            return {
              ...details,
              approvals: {
                ...details.approvals,
                [input.approvalId]: { ...current, status: "rejected" as const },
              },
            };
          }),
        })),
      ],
      invalidates: (_args, queries) => [queries.Details],
    },
  },
});

/**
 * Strictly in-memory Media domain client: signed 15-minute bucket URLs,
 * user-supplied filenames, and alt-text personal data never persist to IndexedDB.
 */
export const MediaUI = EffectUI.make(MediaApi, {
  staleTime: "15 seconds",
  queries: {
    List: { key: (row) => row.assetId, take: 30 },
  },
  views: {
    Details: { idleTimeToLive: VIEW_IDLE_TTL },
    Usage: { idleTimeToLive: VIEW_IDLE_TTL },
  },
  commands: {
    CreateUpload: {
      consistency: "strong",
      invalidates: (_args, queries) => [queries.List, queries.Usage],
    },
    CompleteUpload: {
      invalidates: (_args, queries) => [queries.List, queries.Details, queries.Usage],
    },
    DescribeAsset: {
      optimistic: ({ input }, queries) => [
        queries.Details.patch({ key: input.assetId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (details) => {
            const cleaned = altTextOf(input.altText);
            if (cleaned !== null && cleaned.length > maxAltTextLength) {
              return details;
            }
            return { ...details, altText: cleaned };
          }),
        })),
      ],
      invalidates: (_args, queries) => [queries.Details],
    },
    MarkAiGenerated: {
      optimistic: ({ input }, queries) => [
        queries.List.patchAll((page) => ({
          ...page,
          entries: patchAssetRow(page.entries, input.assetId, (row) =>
            row.aiGenerated === input.aiGenerated
              ? row
              : { ...row, aiGenerated: input.aiGenerated },
          ),
        })),
        queries.Details.patch({ key: input.assetId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (details) =>
            details.aiGenerated === input.aiGenerated
              ? details
              : { ...details, aiGenerated: input.aiGenerated },
          ),
        })),
      ],
      invalidates: (_args, queries) => [queries.List, queries.Details],
    },
    DeleteAsset: {
      invalidates: (_args, queries) => [queries.List, queries.Details, queries.Usage],
    },
  },
});

/** Strictly in-memory Analytics domain client. */
export const AnalyticsUI = EffectUI.make(AnalyticsApi, {
  staleTime: "60 seconds",
});

/** Strictly in-memory Webhooks domain client. */
export const WebhooksUI = EffectUI.make(WebhooksApi, {
  staleTime: "30 seconds",
  views: {
    Endpoints: { idleTimeToLive: VIEW_IDLE_TTL },
    Standing: { idleTimeToLive: VIEW_IDLE_TTL },
  },
  commands: {
    DeleteEndpoint: {
      optimistic: ({ input }, queries) => [
        queries.Endpoints.patch({ key: input.workspaceId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) => {
            if (state.endpoints[input.endpointId] === undefined) {
              return state;
            }
            const { [input.endpointId]: _removed, ...endpoints } = state.endpoints;
            return { endpoints };
          }),
        })),
      ],
      invalidates: (_args, queries) => [queries.Endpoints],
    },
    SendTest: {},
  },
});

/** Strictly in-memory Notifications domain client. */
export const NotificationsUI = EffectUI.make(NotificationsApi, {
  staleTime: "30 seconds",
  queries: {
    List: { key: (row) => row.noticeId, take: 30 },
  },
  views: {
    Choices: { idleTimeToLive: VIEW_IDLE_TTL },
  },
  commands: {
    MarkRead: {
      optimistic: ({ input }, queries) => [
        queries.List.patchAll((page, args) => ({
          ...page,
          entries:
            args.input.unread === true
              ? page.entries.filter((row) => row.noticeId !== input.noticeId)
              : page.entries.map((row) =>
                  row.noticeId === input.noticeId ? { ...row, read: true } : row,
                ),
        })),
      ],
      invalidates: (_args, queries) => [queries.List, queries.Unread],
    },
    MarkAllRead: {
      optimistic: (_args, queries) => [
        queries.List.patchAll((page, args) => ({
          ...page,
          entries:
            args.input.unread === true ? [] : page.entries.map((row) => ({ ...row, read: true })),
        })),
      ],
      invalidates: (_args, queries) => [queries.List, queries.Unread],
    },
    ChoosePreferences: {
      optimistic: ({ input }, queries) => [
        queries.Choices.patch({ key: input.userId }, (snap) => {
          const choice = Option.getOrElse(snap.state, () => ({
            email: defaultEmail,
            everyPost: false,
          }));
          return {
            ...snap,
            state: Option.some({
              email:
                input.email === undefined
                  ? choice.email
                  : applyEmailChange(choice.email, input.email),
              everyPost: input.everyPost ?? choice.everyPost,
            }),
          };
        }),
      ],
      invalidates: (_args, queries) => [queries.Choices],
    },
  },
});

/** Strictly in-memory Short Links domain client. */
export const ShortLinksUI = EffectUI.make(ShortLinksApi, {
  staleTime: "30 seconds",
  queries: {
    List: { key: (row) => row.code, take: 50 },
  },
  views: {
    Default: { idleTimeToLive: VIEW_IDLE_TTL },
    Clicks: { idleTimeToLive: VIEW_IDLE_TTL },
  },
  commands: {
    ChooseDefault: {
      optimistic: ({ input }, queries) => [
        queries.Default.patch({ key: input.workspaceId }, (snap) => ({
          ...snap,
          state: Option.some({ byDefault: input.byDefault }),
        })),
      ],
      invalidates: (_args, queries) => [queries.Default],
    },
  },
});

/** Strictly in-memory Audit Logs domain client: audit trails never persist to IndexedDB. */
export const AuditLogsUI = EffectUI.make(AuditLogsApi, {
  staleTime: "30 seconds",
  queries: {
    List: { key: (row) => row.id, take: 30 },
  },
});

/** Workspace blog articles domain client: drafts, schedules, published site posts, and updates. */
export const BlogsUI = EffectUI.make(BlogsApi, {
  staleTime: "30 seconds",
  queries: {
    List: { key: (row) => row.articleId, take: 50 },
  },
  views: {
    Details: { idleTimeToLive: VIEW_IDLE_TTL },
  },
  commands: {
    CreateArticle: {
      consistency: "strong",
      invalidates: (_args, queries) => [queries.List],
    },
    EditArticle: {
      consistency: "strong",
      invalidates: (_args, queries) => [queries.List, queries.Details],
    },
    ScheduleArticle: {
      consistency: "strong",
      invalidates: (_args, queries) => [queries.List, queries.Details],
    },
    UnscheduleArticle: {
      consistency: "strong",
      invalidates: (_args, queries) => [queries.List, queries.Details],
    },
    RetryArticle: {
      consistency: "strong",
      invalidates: (_args, queries) => [queries.List, queries.Details],
    },
    DeleteArticle: {
      consistency: "strong",
      invalidates: (_args, queries) => [queries.List, queries.Details],
    },
    UpdateArticle: {
      consistency: "strong",
      invalidates: (_args, queries) => [queries.List, queries.Details],
    },
    UnpublishArticle: {
      consistency: "strong",
      invalidates: (_args, queries) => [queries.List, queries.Details],
    },
  },
});

/** Strictly in-memory Billing domain client: billing state is never persisted to IndexedDB. */
export const BillingUI = EffectUI.make(BillingApi, {
  staleTime: "60 seconds",
  views: {
    Standing: { idleTimeToLive: VIEW_IDLE_TTL },
    Usage: { idleTimeToLive: VIEW_IDLE_TTL },
    Billed: { idleTimeToLive: VIEW_IDLE_TTL },
    AccountDays: { idleTimeToLive: VIEW_IDLE_TTL },
    ContractRequests: { idleTimeToLive: VIEW_IDLE_TTL },
  },
});

const InboxUnreadMsg = UiSchema.TaggedEnum({
  SyncedUnread: { hasUnread: Schema.Boolean },
});

/**
 * Isolated unread-inbox indicator provider mounted at the workspace boundary
 * so navigation chrome reflects live unread DMs without ever re-rendering
 * `<main>` screen content.
 */
export const InboxUnreadProvider = Component.define({
  name: "InboxUnreadProvider",
  restore: false,
  model: Schema.Struct({ hasUnread: Schema.Boolean }),
  message: InboxUnreadMsg,
  queries: {
    unreadCount: {
      query: InboxUI.UnreadCount,
      args: () => ({ input: {} }),
      restore: false,
      onChange: (result) => {
        if (
          AsyncResult.isFailure(result) &&
          (isRejectionQueryCause(result.cause, "MissingPermission") ||
            isRejectionQueryCause(result.cause, "ConsentNeeded") ||
            extractQueryDenialTag(result.cause) !== null)
        ) {
          return InboxUnreadMsg.SyncedUnread({ hasUnread: false });
        }
        const value = Option.getOrUndefined(AsyncResult.value(result));
        return InboxUnreadMsg.SyncedUnread({ hasUnread: value !== undefined && value.total > 0 });
      },
    },
  },
  shares: {
    value: ({ model }) => model.hasUnread,
    receives: [],
  },
}).make({
  init: () => ({ hasUnread: false }),
  update: {
    SyncedUnread: ($, { hasUnread }) =>
      $.model.hasUnread === hasUnread ? $.model : $.evolve({ hasUnread }),
  },
});

export const PostPreviewMessage = UiSchema.TaggedEnum({
  SetPreview: { post: Schema.NullOr(PostRow) },
  Cleared: {},
});

/**
 * Shared ephemeral preview state seeded from the Posts list row so clicking a
 * post renders instant metadata in `SplitInspector` on frame 0 while
 * `PublishingUI.Details` resolves full content and targets from cache/network.
 */
export const PostPreviewProvider = Component.define({
  name: "PostPreviewProvider",
  restore: false,
  model: Schema.Struct({ preview: Schema.NullOr(PostRow) }),
  message: PostPreviewMessage,
  shares: {
    value: ({ model }) => model.preview,
    receives: ["SetPreview", "Cleared"],
  },
}).make({
  init: () => ({ preview: null }),
  update: {
    SetPreview: ($, { post }) => $.evolve({ preview: post }),

    Cleared: ($) => $.evolve({ preview: null }),
  },
});

export const ChannelPreviewSchema = Schema.Struct({
  accountId: SocialAccountId,
  entry: RosterEntrySchema,
});
export type ChannelPreview = typeof ChannelPreviewSchema.Type;

export const ChannelPreviewMessage = UiSchema.TaggedEnum({
  SetPreview: { channel: Schema.NullOr(ChannelPreviewSchema) },
  Cleared: {},
});

/**
 * Shared ephemeral preview state seeded from the Channels roster row so clicking
 * a channel renders instant metadata in `SplitInspector` on frame 0 while
 * `SocialAccountsUI.Details` resolves full scopes and token metadata.
 */
export const ChannelPreviewProvider = Component.define({
  name: "ChannelPreviewProvider",
  restore: false,
  model: Schema.Struct({ preview: Schema.NullOr(ChannelPreviewSchema) }),
  message: ChannelPreviewMessage,
  shares: {
    value: ({ model }) => model.preview,
    receives: ["SetPreview", "Cleared"],
  },
}).make({
  init: () => ({ preview: null }),
  update: {
    SetPreview: ($, { channel }) => $.evolve({ preview: channel }),

    Cleared: ($) => $.evolve({ preview: null }),
  },
});

const browserHttpLayer = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { credentials: "include" })),
);

const workspaceHeadersLayer = (workspaceId: string | undefined) =>
  Layer.succeed(EffectUI.CommandHeaders, {
    get: () => Effect.succeed(workspaceId === undefined ? {} : { [workspaceHeader]: workspaceId }),
  });

const accessHeadersLayer = (workspaceId: string | undefined) =>
  Layer.succeed(EffectUI.CommandHeaders, {
    get: (name) => Effect.succeed(headersForAccessOperation(name, workspaceId)),
  });

export const makeBrowserAccessLayer = (options?: {
  readonly baseUrl?: string | undefined;
  readonly workspaceId?: string | undefined;
}) => {
  const baseUrl = (options?.baseUrl ?? "").replace(/\/$/u, "");
  return AccessUI.layer.pipe(
    Layer.provide(accessHeadersLayer(options?.workspaceId)),
    Layer.provide(AccessApi.layerClientHttp(`${baseUrl}/api/rpc/access`)),
    Layer.provide(browserHttpLayer),
  );
};

export const makeBrowserWorkspaceDomainLayers = (options?: {
  readonly baseUrl?: string | undefined;
  readonly workspaceId?: string | undefined;
}) => {
  const baseUrl = (options?.baseUrl ?? "").replace(/\/$/u, "");
  const wsHeaders = workspaceHeadersLayer(options?.workspaceId);

  const publishingLayer = PublishingUI.layer.pipe(
    Layer.provide(wsHeaders),
    Layer.provide(PublishingApi.layerClientHttp(`${baseUrl}/api/rpc/publishing`)),
    Layer.provide(browserHttpLayer),
  );

  const socialAccountsLayer = SocialAccountsUI.layer.pipe(
    Layer.provide(wsHeaders),
    Layer.provide(SocialAccountsApi.layerClientHttp(`${baseUrl}/api/rpc/social-accounts`)),
    Layer.provide(browserHttpLayer),
  );

  const inboxLayer = InboxUI.layer.pipe(
    Layer.provide(wsHeaders),
    Layer.provide(InboxApi.layerClientHttp(`${baseUrl}/api/rpc/inbox`)),
    Layer.provide(browserHttpLayer),
  );

  const agentLayer = AgentUI.layer.pipe(
    Layer.provide(wsHeaders),
    Layer.provide(AgentApi.layerClientHttp(`${baseUrl}/api/rpc/agent`)),
    Layer.provide(browserHttpLayer),
  );

  const mediaLayer = MediaUI.layer.pipe(
    Layer.provide(wsHeaders),
    Layer.provide(MediaApi.layerClientHttp(`${baseUrl}/api/rpc/media`)),
    Layer.provide(browserHttpLayer),
  );

  const analyticsLayer = AnalyticsUI.layer.pipe(
    Layer.provide(wsHeaders),
    Layer.provide(AnalyticsApi.layerClientHttp(`${baseUrl}/api/rpc/analytics`)),
    Layer.provide(browserHttpLayer),
  );

  const webhooksLayer = WebhooksUI.layer.pipe(
    Layer.provide(wsHeaders),
    Layer.provide(WebhooksApi.layerClientHttp(`${baseUrl}/api/rpc/webhooks`)),
    Layer.provide(browserHttpLayer),
  );

  // NotificationsApi is person-scoped (`owner(userId)`), so omit `peal-workspace`
  // so members can manage their email preferences even if a workspace requires 2FA.
  const notificationsLayer = NotificationsUI.layer.pipe(
    Layer.provide(workspaceHeadersLayer(undefined)),
    Layer.provide(NotificationsApi.layerClientHttp(`${baseUrl}/api/rpc/notifications`)),
    Layer.provide(browserHttpLayer),
  );

  const billingLayer = BillingUI.layer.pipe(
    Layer.provide(wsHeaders),
    Layer.provide(BillingApi.layerClientHttp(`${baseUrl}/api/rpc/billing`)),
    Layer.provide(browserHttpLayer),
  );

  const shortLinksLayer = ShortLinksUI.layer.pipe(
    Layer.provide(wsHeaders),
    Layer.provide(ShortLinksApi.layerClientHttp(`${baseUrl}/api/rpc/short-links`)),
    Layer.provide(browserHttpLayer),
  );

  const auditLogsLayer = AuditLogsUI.layer.pipe(
    Layer.provide(wsHeaders),
    Layer.provide(AuditLogsApi.layerClientHttp(`${baseUrl}/api/rpc/audit-logs`)),
    Layer.provide(browserHttpLayer),
  );

  const blogsLayer = BlogsUI.layer.pipe(
    Layer.provide(wsHeaders),
    Layer.provide(BlogsApi.layerClientHttp(`${baseUrl}/api/rpc/blogs`)),
    Layer.provide(browserHttpLayer),
  );

  // Also mount workspace-scoped AccessUI inside WorkspaceBoundary so Settings
  // reads/commands (`Members`, `Keys`, `PendingInvitations`, `RenameWorkspace`,
  // `RequireTwoStep`, etc.) send `peal-workspace` while person-scoped ops still omit it.
  const workspaceAccessLayer = makeBrowserAccessLayer(options);

  return Layer.mergeAll(
    workspaceAccessLayer,
    publishingLayer,
    socialAccountsLayer,
    inboxLayer,
    agentLayer,
    mediaLayer,
    analyticsLayer,
    webhooksLayer,
    notificationsLayer,
    billingLayer,
    shortLinksLayer,
    auditLogsLayer,
    blogsLayer,
  );
};

/**
 * Builds browser RPC layers for Access (omitting `peal-workspace` on
 * person-scoped operations) and workspace domains (`Publishing`,
 * `SocialAccounts`, `Inbox`, `Agent`, `Media`, `Analytics`, `Webhooks`,
 * `Notifications`, `Billing`) over `/api/rpc/<api>`.
 */
export const makeBrowserDomainLayers = (options?: {
  readonly baseUrl?: string | undefined;
  readonly workspaceId?: string | undefined;
}) => makeBrowserWorkspaceDomainLayers(options);
