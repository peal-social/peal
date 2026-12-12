import * as EffectUI from "@alchemy.run/domain/EffectUI";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Component, UiSchema } from "effect/ui";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { PostRow } from "peal-domain-publishing/Post/PostIndex";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";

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

export const AccessUI = EffectUI.make(AccessApi, {
  staleTime: "30 seconds",
  queries: {
    Workspaces: { persist: true },
    BySlug: { persist: true },
  },
});

const patchPostRow = (
  rows: ReadonlyArray<PostRow>,
  postId: string,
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
    changed = true;
    if (updated !== null) {
      next.push(updated);
    }
  }
  return changed ? next : rows;
};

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
    Details: { persist: true },
    TagCard: { persist: true },
    Approvals: { persist: true },
  },
  commands: {
    DeletePost: {
      optimistic: ({ input }, queries) => [
        queries.List.patchAll((page) => ({
          ...page,
          entries: patchPostRow(page.entries, input.postId, () => null),
        })),
        queries.Details.patch({ key: input.postId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) =>
            state._tag === "Created"
              ? { _tag: "Deleted" as const, workspaceId: state.workspaceId }
              : state,
          ),
        })),
      ],
    },
    CancelPost: {
      optimistic: ({ input }, queries) => [
        queries.List.patchAll((page) => ({
          ...page,
          entries: patchPostRow(page.entries, input.postId, (row) =>
            row.status === "scheduled" || row.status === "pendingApproval"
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
            if (state.status._tag === "Publishing") {
              return {
                ...state,
                targets: state.targets.map((target) =>
                  target.status._tag === "Publishing"
                    ? { ...target, status: { ...target.status, cancelRequested: true } }
                    : target,
                ),
              };
            }
            if (state.status._tag !== "Scheduled" && state.status._tag !== "PendingApproval") {
              return state;
            }
            const cancelledAt = DateTime.nowUnsafe();
            return {
              ...state,
              targets: state.targets.map((target) => ({
                ...target,
                status: { _tag: "Cancelled" as const, cancelledAt },
              })),
              status: {
                _tag: "Cancelled" as const,
                cancelledAt,
                schedule: state.status.schedule,
              },
            };
          }),
        })),
      ],
    },
    UnschedulePost: {
      optimistic: ({ input }, queries) => [
        queries.List.patchAll((page) => ({
          ...page,
          entries: patchPostRow(page.entries, input.postId, (row) =>
            row.status === "scheduled" || row.status === "pendingApproval"
              ? { ...row, status: "draft", scheduledAt: null, queueId: null }
              : row,
          ),
        })),
        queries.Details.patch({ key: input.postId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) =>
            state._tag === "Created" &&
            (state.status._tag === "Scheduled" || state.status._tag === "PendingApproval")
              ? { ...state, status: { _tag: "Draft" as const } }
              : state,
          ),
        })),
      ],
    },
    ApprovePost: {
      optimistic: ({ input }, queries) => [
        queries.List.patchAll((page) => ({
          ...page,
          entries: patchPostRow(page.entries, input.postId, (row) =>
            row.status === "pendingApproval" ? { ...row, status: "scheduled" } : row,
          ),
        })),
        queries.Details.patch({ key: input.postId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) => {
            if (state._tag !== "Created" || state.status._tag !== "PendingApproval") {
              return state;
            }
            return {
              ...state,
              approvedSubject: state.status.subjectHash,
              status: {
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
        queries.List.patchAll((page) => ({
          ...page,
          entries: patchPostRow(page.entries, input.postId, (row) =>
            row.status === "pendingApproval"
              ? { ...row, status: "draft", scheduledAt: null, queueId: null }
              : row,
          ),
        })),
        queries.Details.patch({ key: input.postId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) =>
            state._tag === "Created" && state.status._tag === "PendingApproval"
              ? { ...state, status: { _tag: "Draft" as const } }
              : state,
          ),
        })),
      ],
    },
  },
});

const enabledStatusOf = (
  status: "pending" | "active" | "reconnectNeeded" | "disabled",
  reconnectNeeded: boolean,
): "pending" | "active" | "reconnectNeeded" =>
  status === "pending" ? "pending" : reconnectNeeded ? "reconnectNeeded" : "active";

export const SocialAccountsUI = EffectUI.make(SocialAccountsApi, {
  staleTime: "30 seconds",
  views: {
    Roster: { persist: true },
    Details: { persist: true },
  },
  commands: {
    DisableAccount: {
      optimistic: ({ input }, queries) => [
        queries.Roster.patchAll((snap) => ({
          ...snap,
          state: Option.map(snap.state, (roster) => {
            const current = roster.accounts[input.accountId];
            if (current === undefined) {
              return roster;
            }
            return {
              ...roster,
              accounts: {
                ...roster.accounts,
                [input.accountId]: { ...current, status: "disabled" as const },
              },
            };
          }),
        })),
        queries.Details.patch({ key: input.accountId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) =>
            state._tag === "Present" ? { ...state, status: "disabled" as const } : state,
          ),
        })),
      ],
    },
    EnableAccount: {
      optimistic: ({ input }, queries) => [
        queries.Roster.patchAll((snap) => ({
          ...snap,
          state: Option.map(snap.state, (roster) => {
            const current = roster.accounts[input.accountId];
            if (current === undefined) {
              return roster;
            }
            return {
              ...roster,
              accounts: {
                ...roster.accounts,
                [input.accountId]: {
                  ...current,
                  status: enabledStatusOf(current.status, current.reconnectNeeded),
                },
              },
            };
          }),
        })),
        queries.Details.patch({ key: input.accountId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) =>
            state._tag === "Present"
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
          state: Option.map(snap.state, (roster) => {
            if (!(input.accountId in roster.accounts)) {
              return roster;
            }
            const { [input.accountId]: _removed, ...rest } = roster.accounts;
            return { ...roster, accounts: rest };
          }),
        })),
        queries.Details.patch({ key: input.accountId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) =>
            state._tag === "Present"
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
          state: Option.map(snap.state, (roster) => {
            const current = roster.accounts[input.accountId];
            if (current === undefined) {
              return roster;
            }
            return {
              ...roster,
              accounts: {
                ...roster.accounts,
                [input.accountId]: { ...current, label: input.label },
              },
            };
          }),
        })),
        queries.Details.patch({ key: input.accountId }, (snap) => ({
          ...snap,
          state: Option.map(snap.state, (state) =>
            state._tag === "Present" ? { ...state, label: input.label } : state,
          ),
        })),
      ],
    },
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

const browserHttpLayer = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { credentials: "include" })),
);

const workspaceHeadersLayer = (workspaceId: string | undefined) =>
  Layer.succeed(EffectUI.CommandHeaders, {
    get: () => Effect.succeed(workspaceId === undefined ? {} : { [workspaceHeader]: workspaceId }),
  });

/**
 * Builds browser RPC layers for Access (person-scoped) and optional active
 * workspace domains (`Publishing`, `SocialAccounts`) over `/api/rpc/<api>`.
 */
export const makeBrowserDomainLayers = (options?: {
  readonly baseUrl?: string | undefined;
  readonly workspaceId?: string | undefined;
}) => {
  const baseUrl = (options?.baseUrl ?? "").replace(/\/$/u, "");
  const headers = workspaceHeadersLayer(options?.workspaceId);

  const accessLayer = AccessUI.layer.pipe(
    Layer.provide(headers),
    Layer.provide(AccessApi.layerClientHttp(`${baseUrl}/api/rpc/access`)),
    Layer.provide(browserHttpLayer),
  );

  const publishingLayer = PublishingUI.layer.pipe(
    Layer.provide(headers),
    Layer.provide(PublishingApi.layerClientHttp(`${baseUrl}/api/rpc/publishing`)),
    Layer.provide(browserHttpLayer),
  );

  const socialAccountsLayer = SocialAccountsUI.layer.pipe(
    Layer.provide(headers),
    Layer.provide(SocialAccountsApi.layerClientHttp(`${baseUrl}/api/rpc/social-accounts`)),
    Layer.provide(browserHttpLayer),
  );

  return Layer.mergeAll(accessLayer, publishingLayer, socialAccountsLayer);
};
