import type * as DomainApi from "@alchemy.run/domain/Api";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Query, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { MemberApi as AgentApi } from "peal-domain-agent/MemberApi.api";
import { MemberApi as AnalyticsApi } from "peal-domain-analytics/MemberApi.api";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import type { CommentRow } from "peal-domain-inbox/Comment/CommentStore";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import type { ConversationRow } from "peal-domain-inbox/Conversation/ConversationStore";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import type { ReviewRow } from "peal-domain-inbox/Review/Reviews.query";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as NotificationsApi } from "peal-domain-notifications/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import type { DetailsState as AccountDetailsState } from "peal-domain-social-accounts/Account/Details.view";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { MemberApi as WebhooksApi } from "peal-domain-webhooks/MemberApi.api";
import {
  AccessUI,
  AgentUI,
  AnalyticsUI,
  AuditLogsUI,
  BillingUI,
  headersForAccessOperation,
  InboxUI,
  MediaUI,
  NotificationsUI,
  PERSISTED_DOMAIN_ALLOWLIST,
  PublishingUI,
  ShortLinksUI,
  SocialAccountsUI,
  WebhooksUI,
} from "../src/sync/domain.ts";

type DomainUi =
  | typeof AccessUI
  | typeof PublishingUI
  | typeof SocialAccountsUI
  | typeof InboxUI
  | typeof AgentUI
  | typeof MediaUI
  | typeof AnalyticsUI
  | typeof WebhooksUI
  | typeof NotificationsUI
  | typeof BillingUI
  | typeof ShortLinksUI
  | typeof AuditLogsUI;

const QueryDefMeta = Schema.Struct({
  persist: Schema.optional(Schema.Boolean),
  idleMs: Schema.optional(Schema.Finite),
});

const isQueryDefMeta = Schema.is(QueryDefMeta);

const queryDefIdleMs = (svc: Query.Query.Any): number | undefined => {
  const def = svc[Query.TypeId];
  return isQueryDefMeta(def) ? def.idleMs : undefined;
};

interface ApiNamesByKind {
  readonly queries: ReadonlyArray<string>;
  readonly views: ReadonlyArray<string>;
}

const apiNamesByKind = (serves: ReadonlyArray<DomainApi.Servable>): ApiNamesByKind => {
  const queries: Array<string> = [];
  const views: Array<string> = [];
  for (const entry of serves) {
    if (entry.kind === "Query") {
      queries.push(entry.queryName);
    } else if (entry.kind === "View") {
      views.push(entry.viewName);
    }
  }
  return { queries, views };
};

const sortStrings = (items: ReadonlyArray<string>): ReadonlyArray<string> =>
  [...items].toSorted((a, b) => a.localeCompare(b));

const persistedNamesIn = (ui: DomainUi, names: ReadonlyArray<string>): ReadonlyArray<string> => {
  const wanted = new Set(names);
  const persisted: Array<string> = [];
  for (const [key, value] of Object.entries(ui)) {
    if (
      wanted.has(key) &&
      Predicate.hasProperty(value, Query.TypeId) &&
      isQueryDefMeta(value[Query.TypeId]) &&
      value[Query.TypeId].persist === true
    ) {
      persisted.push(key);
    }
  }
  return sortStrings(persisted);
};

describe("peal-web Alchemy Domain persistence allowlist, headers, & optimistic patches", () => {
  it("enforces the exact PII-safe persistence allowlist and omits peal-workspace on person-scoped Access ops", () => {
    const access = apiNamesByKind(AccessApi.serves);
    expect(access.views).toContain("Keys");
    expect(access.views).toContain("PartnerKeys");
    expect(persistedNamesIn(AccessUI, access.queries)).toEqual(
      sortStrings(PERSISTED_DOMAIN_ALLOWLIST.access.queries),
    );
    expect(persistedNamesIn(AccessUI, access.views)).toEqual(
      sortStrings(PERSISTED_DOMAIN_ALLOWLIST.access.views),
    );

    const publishing = apiNamesByKind(PublishingApi.serves);
    expect(publishing.views).toContain("Discussion");
    expect(publishing.views).toContain("ReviewThreads");
    expect(persistedNamesIn(PublishingUI, publishing.queries)).toEqual(
      sortStrings(PERSISTED_DOMAIN_ALLOWLIST.publishing.queries),
    );
    expect(persistedNamesIn(PublishingUI, publishing.views)).toEqual(
      sortStrings(PERSISTED_DOMAIN_ALLOWLIST.publishing.views),
    );

    const social = apiNamesByKind(SocialAccountsApi.serves);
    expect(social.views).toContain("Offer");
    expect(social.views).toContain("PendingLinks");
    expect(persistedNamesIn(SocialAccountsUI, social.queries)).toEqual(
      sortStrings(PERSISTED_DOMAIN_ALLOWLIST["social-accounts"].queries),
    );
    expect(persistedNamesIn(SocialAccountsUI, social.views)).toEqual(
      sortStrings(PERSISTED_DOMAIN_ALLOWLIST["social-accounts"].views),
    );

    // Inbox holds third-party personal data (comments, DMs, reviews) and must NEVER persist to IndexedDB
    expect("inbox" in PERSISTED_DOMAIN_ALLOWLIST).toBe(false);
    const inbox = apiNamesByKind(InboxApi.serves);
    expect(inbox.queries).toContain("Threads");
    expect(inbox.queries).toContain("Comments");
    expect(inbox.queries).toContain("Conversations");
    expect(inbox.queries).toContain("Messages");
    expect(inbox.queries).toContain("UnreadCount");
    expect(inbox.queries).toContain("Reviews");
    expect(inbox.views).toContain("Handling");
    expect(inbox.views).toContain("Outbox");
    expect(persistedNamesIn(InboxUI, inbox.queries)).toEqual([]);
    expect(persistedNamesIn(InboxUI, inbox.views)).toEqual([]);

    // Agent, Media, Analytics, Webhooks, Notifications, and Billing must NEVER persist to IndexedDB
    const nonPersistedDomains: ReadonlyArray<
      readonly [string, ReadonlyArray<DomainApi.Servable>, DomainUi]
    > = [
      ["agent", AgentApi.serves, AgentUI],
      ["media", MediaApi.serves, MediaUI],
      ["analytics", AnalyticsApi.serves, AnalyticsUI],
      ["webhooks", WebhooksApi.serves, WebhooksUI],
      ["notifications", NotificationsApi.serves, NotificationsUI],
      ["billing", BillingApi.serves, BillingUI],
      ["short-links", ShortLinksApi.serves, ShortLinksUI],
      ["audit-logs", AuditLogsApi.serves, AuditLogsUI],
    ];
    for (const [domainName, serves, ui] of nonPersistedDomains) {
      expect(domainName in PERSISTED_DOMAIN_ALLOWLIST).toBe(false);
      const names = apiNamesByKind(serves);
      expect(persistedNamesIn(ui, names.queries)).toEqual([]);
      expect(persistedNamesIn(ui, names.views)).toEqual([]);
    }

    // Person-scoped AccessApi operations must never carry `peal-workspace`
    for (const op of ["Workspaces", "BySlug", "CreateWorkspace", "CloseAccount", "Closure"]) {
      expect(headersForAccessOperation(op, "ws-1")).toEqual({});
    }
    // Workspace-scoped AccessApi operations carry `peal-workspace`
    expect(headersForAccessOperation("Keys", "ws-1")).toEqual({ [workspaceHeader]: "ws-1" });
    expect(headersForAccessOperation("Members", "ws-1")).toEqual({ [workspaceHeader]: "ws-1" });

    // Every mounted Domain.View stream closes promptly after unmount (short idleTimeToLive,
    // never Effect UI's 5-minute default) so browser HTTP/1.1 connection pools stay unblocked.
    const mountedViews: ReadonlyArray<Query.Query.Any> = [
      AccessUI.Members,
      AccessUI.Keys,
      PublishingUI.Details,
      SocialAccountsUI.Roster,
      SocialAccountsUI.Details,
      AgentUI.History,
      AgentUI.Details,
      MediaUI.Usage,
      MediaUI.Details,
      WebhooksUI.Endpoints,
      NotificationsUI.Choices,
      BillingUI.Billed,
      BillingUI.Standing,
      ShortLinksUI.Default,
      PublishingUI.Shelf,
      PublishingUI.Approvals,
      PublishingUI.TagCard,
      PublishingUI.Timetable,
      PublishingUI.SignatureCard,
      PublishingUI.SetCard,
    ];
    for (const view of mountedViews) {
      const idleMs = queryDefIdleMs(view);
      expect(idleMs).toBeGreaterThan(0);
      expect(idleMs).toBeLessThanOrEqual(1000);
    }
  });

  it.effect(
    "applies optimistic patches across PublishingUI.List (including filtered lists) and Details, guards invalid deletes, and rolls back on failure",
    () =>
      Effect.gen(function* () {
        const wsId = Schema.decodeSync(WorkspaceId)("ws-1");
        const postId = Schema.decodeSync(PostId)("post-1");
        const accountId = Schema.decodeSync(SocialAccountId)("acc-1");
        const targetId = Schema.decodeSync(PostTargetId)("tgt-1");
        const userId = Schema.decodeSync(UserId)("user-1");
        // Future schedule so approval transitions to Scheduled (not late Draft)
        const futureWhen = DateTime.makeUnsafe("2099-06-01T10:00:00Z");

        const initialRow: PostRow = {
          postId,
          workspaceId: wsId,
          status: "pendingApproval",
          result: null,
          scheduledAt: futureWhen,
          createdAt: futureWhen,
          socialAccountIds: [accountId],
          tagIds: [],
          queueId: null,
          firstLine: "Launch teaser",
        };

        const initialDetails: PostState = {
          _tag: "Created",
          workspaceId: wsId,
          authorId: userId,
          content: {
            parts: [{ text: "Launch teaser", media: [], delaySeconds: 0 }],
          },
          targets: [
            {
              targetId,
              socialAccountId: accountId,
              round: 1,
              liveParts: [],
              calls: [],
              dueAt: null,
              status: { _tag: "Pending" },
            },
          ],
          revision: 1,
          requests: 1,
          approvedSubject: null,
          status: {
            _tag: "PendingApproval",
            schedule: { at: futureWhen, timeZone: "UTC" as never },
            slot: null,
            month: "2099-06" as never,
            requestId: "req-1" as never,
            subjectHash: "hash-abc" as never,
            requestedBy: userId,
            asker: "person",
          },
        };

        const approveGate = yield* Deferred.make<void>();
        const unscheduleGate = yield* Deferred.make<void>();
        const deleteGate = yield* Deferred.make<void, Error>();

        let listEntries: ReadonlyArray<PostRow> = [initialRow];
        let detailsState: PostState = initialDetails;

        const mockClient = {
          List: (input: { readonly status?: PostRow["status"] | undefined }) =>
            Effect.succeed({
              entries:
                input.status === undefined
                  ? listEntries
                  : listEntries.filter((row) => row.status === input.status),
              cursor: null,
            }),
          Details: {
            snapshot: () => Effect.succeed({ state: detailsState, cursor: 1 }),
            watch: () => Stream.never,
          },
          ApprovePost: () =>
            Deferred.await(approveGate).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  listEntries = [{ ...initialRow, status: "scheduled" }];
                  detailsState =
                    detailsState._tag === "Created" &&
                    detailsState.status._tag === "PendingApproval"
                      ? {
                          ...detailsState,
                          revision: detailsState.revision + 1,
                          approvedSubject: detailsState.status.subjectHash,
                          status: {
                            _tag: "Scheduled",
                            schedule: detailsState.status.schedule,
                            slot: detailsState.status.slot,
                            month: detailsState.status.month,
                          },
                        }
                      : detailsState;
                }),
              ),
              Effect.as({
                commandId: "cmd-approve",
                reply: undefined,
                receipt: { stream: `Post/${postId}`, version: 2 },
                commits: [{ stream: `Post/${postId}`, version: 2 }],
              }),
            ),
          UnschedulePost: () =>
            Deferred.await(unscheduleGate).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  listEntries = [{ ...initialRow, status: "draft" }];
                  detailsState =
                    detailsState._tag === "Created"
                      ? {
                          ...detailsState,
                          revision: detailsState.revision + 1,
                          status: { _tag: "Draft" },
                        }
                      : detailsState;
                }),
              ),
              Effect.as({
                commandId: "cmd-unschedule",
                reply: undefined,
                receipt: { stream: `Post/${postId}`, version: 3 },
                commits: [{ stream: `Post/${postId}`, version: 3 }],
              }),
            ),
          DeletePost: () =>
            Deferred.await(deleteGate).pipe(
              Effect.as({
                commandId: "cmd-delete",
                reply: undefined,
                receipt: { stream: `Post/${postId}`, version: 4 },
                commits: [{ stream: `Post/${postId}`, version: 4 }],
              }),
            ),
        };

        const ProbeMsg = UiSchema.TaggedEnum({
          ClickedApprove: {},
          ClickedUnschedule: {},
          ClickedDelete: {},
          CommandSettled: { ok: Schema.Boolean },
        });

        const Probe = Html.component({
          name: "PublishingOptimisticProbe",
          model: Schema.Struct({ lastOk: Schema.NullOr(Schema.Boolean) }),
          message: ProbeMsg,
          queries: {
            list: { query: PublishingUI.List, args: () => ({ input: {} }) },
            pendingList: {
              query: PublishingUI.List,
              args: () => ({ input: { status: "pendingApproval" as const } }),
            },
            details: { query: PublishingUI.Details, args: () => ({ key: postId }) },
          },
        }).make({
          init: () => ({ lastOk: null }),
          update: {
            CommandSettled: ($, { ok }) => $.evolve({ lastOk: ok }),

            ClickedApprove: ($) =>
              $.run(
                PublishingUI.ApprovePost.make({
                  input: {
                    postId,
                    requestId: "req-1" as never,
                    subjectHash: "hash-abc" as never,
                  },
                }).pipe(
                  Command.match({
                    onSuccess: () => ProbeMsg.CommandSettled({ ok: true }),
                    onFailure: () => ProbeMsg.CommandSettled({ ok: false }),
                  }),
                ),
              ),

            ClickedUnschedule: ($) =>
              $.run(
                PublishingUI.UnschedulePost.make({ input: { postId } }).pipe(
                  Command.match({
                    onSuccess: () => ProbeMsg.CommandSettled({ ok: true }),
                    onFailure: () => ProbeMsg.CommandSettled({ ok: false }),
                  }),
                ),
              ),

            ClickedDelete: ($) =>
              $.run(
                PublishingUI.DeletePost.make({ input: { postId } }).pipe(
                  Command.match({
                    onSuccess: () => ProbeMsg.CommandSettled({ ok: true }),
                    onFailure: () => ProbeMsg.CommandSettled({ ok: false }),
                  }),
                ),
              ),
          },
          view: (h) => {
            const listRes = h.queries.list;
            const listStatus =
              listRes._tag !== "Success"
                ? listRes._tag
                : (listRes.value.items[0]?.status ?? "empty");

            const pendingRes = h.queries.pendingList;
            const pendingCount =
              pendingRes._tag !== "Success"
                ? pendingRes._tag
                : String(pendingRes.value.items.length);

            const detailsRes = h.queries.details;
            let detailsStatus: string = detailsRes._tag;
            if (detailsRes._tag === "Success" && Option.isSome(detailsRes.value.state)) {
              const st = detailsRes.value.state.value;
              detailsStatus =
                st._tag === "Created"
                  ? `${st.status._tag}:r${st.revision}:${st.approvedSubject ?? "none"}`
                  : st._tag;
            }

            return h.div.children(
              h.output.attrs({ "aria-label": "List status" }).children(listStatus),
              h.output.attrs({ "aria-label": "Pending count" }).children(pendingCount),
              h.output.attrs({ "aria-label": "Details status" }).children(detailsStatus),
              h.button
                .attrs({ type: "button" })
                .on("click", ProbeMsg.ClickedApprove())
                .children("Approve"),
              h.button
                .attrs({ type: "button" })
                .on("click", ProbeMsg.ClickedUnschedule())
                .children("Unschedule"),
              h.button
                .attrs({ type: "button" })
                .on("click", ProbeMsg.ClickedDelete())
                .children("Delete"),
            );
          },
        });

        const domainLayer = Layer.merge(PublishingUI.layer, Query.layer()).pipe(
          Layer.provide(Layer.succeed(PublishingApi.Client, mockClient as never)),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(Probe, {});
          const listStatus = HtmlLocator.role("status", { name: "List status" });
          const pendingCount = HtmlLocator.role("status", { name: "Pending count" });
          const detailsStatus = HtmlLocator.role("status", { name: "Details status" });

          yield* play.expect(listStatus).toHaveText("pendingApproval");
          yield* play.expect(pendingCount).toHaveText("1");
          yield* play.expect(detailsStatus).toHaveText("PendingApproval:r1:none");

          // 1. Approve -> transitions List to scheduled, prunes pendingApproval filtered list, bumps Details revision
          yield* play.click(HtmlLocator.role("button", { name: "Approve" }));
          yield* play.expect(listStatus).toHaveText("scheduled");
          yield* play.expect(pendingCount).toHaveText("0");
          yield* play.expect(detailsStatus).toHaveText("Scheduled:r2:hash-abc");

          yield* Deferred.succeed(approveGate, undefined);
          yield* Effect.yieldNow;

          // 2. Unschedule -> moves back to Draft (matching PostLedger: status="draft")
          yield* play.click(HtmlLocator.role("button", { name: "Unschedule" }));
          yield* play.expect(listStatus).toHaveText("draft");
          yield* play.expect(detailsStatus).toHaveText("Draft:r3:hash-abc");

          yield* Deferred.succeed(unscheduleGate, undefined);
          yield* Effect.yieldNow;

          // 3. Delete valid Draft -> immediate optimistic removal + Deleted Details state
          yield* play.click(HtmlLocator.role("button", { name: "Delete" }));
          yield* play.expect(listStatus).toHaveText("empty");
          yield* play.expect(detailsStatus).toHaveText("Deleted");

          // 4. Server fails Delete -> Effect UI rolls back BOTH List and Details cleanly
          yield* Deferred.fail(deleteGate, new Error("network failure"));
          yield* play.expect(listStatus).toHaveText("draft");
          yield* play.expect(detailsStatus).toHaveText("Draft:r3:hash-abc");
        }).pipe(Effect.provide([TestHost.layer(), domainLayer]));
      }),
  );

  it.effect(
    "optimistically patches SocialAccountsUI.Roster and Details with reconnectNeeded semantics and guards pending accounts",
    () =>
      Effect.gen(function* () {
        const wsId = Schema.decodeSync(WorkspaceId)("ws-1");
        const accId = Schema.decodeSync(SocialAccountId)("acc-1");
        const pendingAccId = Schema.decodeSync(SocialAccountId)("acc-pending");
        const when = DateTime.makeUnsafe("2026-06-01T10:00:00Z");

        const entry: RosterEntry = {
          platform: "bluesky",
          login: null,
          handle: "peal.bsky.social",
          displayName: "Peal Studio",
          avatarUrl: null,
          label: null,
          status: "disabled",
          reconnectNeeded: true,
          tokenExpiresAt: null,
          tokenRenews: true,
          connectedAt: when,
        };

        const pendingEntry: RosterEntry = {
          ...entry,
          handle: "pending.bsky.social",
          status: "pending",
          reconnectNeeded: false,
          connectedAt: null,
        };

        const detailsState: AccountDetailsState = {
          _tag: "Present",
          workspaceId: wsId,
          platform: "bluesky",
          login: null,
          handle: "peal.bsky.social",
          displayName: "Peal Studio",
          avatarUrl: null,
          label: null,
          status: "disabled",
          reconnectNeeded: true,
          reconnectReason: "tokenExpired",
          scopes: [],
          tokenExpiresAt: null,
          tokenRenews: true,
          connectedAt: when,
        };

        const gate = yield* Deferred.make<void>();
        const pendingGate = yield* Deferred.make<void>();
        const mockClient = {
          Roster: {
            snapshot: () =>
              Effect.succeed({
                state: { accounts: { [accId]: entry, [pendingAccId]: pendingEntry } },
                cursor: 1,
              }),
            watch: () => Stream.never,
          },
          Details: {
            snapshot: () => Effect.succeed({ state: detailsState, cursor: 1 }),
            watch: () => Stream.never,
          },
          EnableAccount: () =>
            Deferred.await(gate).pipe(
              Effect.as({
                commandId: "cmd-enable",
                reply: { status: "reconnectNeeded", reconnectNeeded: true },
                receipt: { stream: `Account/${accId}`, version: 2 },
                commits: [{ stream: `Account/${accId}`, version: 2 }],
              }),
            ),
          DisableAccount: () =>
            Deferred.await(pendingGate).pipe(
              Effect.as({
                commandId: "cmd-disable",
                reply: { status: "pending", reconnectNeeded: false },
                receipt: { stream: `Account/${pendingAccId}`, version: 2 },
                commits: [{ stream: `Account/${pendingAccId}`, version: 2 }],
              }),
            ),
        };

        const ProbeMsg = UiSchema.TaggedEnum({
          ClickedEnable: {},
          ClickedDisablePending: {},
          Settled: {},
        });

        const Probe = Html.component({
          name: "SocialOptimisticProbe",
          model: Schema.Null,
          message: ProbeMsg,
          queries: {
            roster: { query: SocialAccountsUI.Roster, args: () => ({ key: wsId }) },
            details: { query: SocialAccountsUI.Details, args: () => ({ key: accId }) },
          },
        }).make({
          init: () => null,
          update: {
            Settled: ($) => $.model,

            ClickedEnable: ($) =>
              $.run(
                SocialAccountsUI.EnableAccount.make({ input: { accountId: accId } }).pipe(
                  Command.match({
                    onSuccess: () => ProbeMsg.Settled(),
                    onFailure: () => ProbeMsg.Settled(),
                  }),
                ),
              ),

            ClickedDisablePending: ($) =>
              $.run(
                SocialAccountsUI.DisableAccount.make({ input: { accountId: pendingAccId } }).pipe(
                  Command.match({
                    onSuccess: () => ProbeMsg.Settled(),
                    onFailure: () => ProbeMsg.Settled(),
                  }),
                ),
              ),
          },
          view: (h) => {
            const rosterRes = h.queries.roster;
            const rosterStatus =
              rosterRes._tag === "Success" && Option.isSome(rosterRes.value.state)
                ? (rosterRes.value.state.value.accounts[accId]?.status ?? "missing")
                : rosterRes._tag;
            const pendingStatus =
              rosterRes._tag === "Success" && Option.isSome(rosterRes.value.state)
                ? (rosterRes.value.state.value.accounts[pendingAccId]?.status ?? "missing")
                : rosterRes._tag;

            const detailsRes = h.queries.details;
            let detailsStatus: string;
            if (detailsRes._tag === "Success" && Option.isSome(detailsRes.value.state)) {
              const detail = detailsRes.value.state.value;
              detailsStatus = detail._tag === "Present" ? detail.status : detail._tag;
            } else {
              detailsStatus = detailsRes._tag;
            }

            return h.div.children(
              h.output.attrs({ "aria-label": "Roster status" }).children(rosterStatus),
              h.output.attrs({ "aria-label": "Pending account status" }).children(pendingStatus),
              h.output.attrs({ "aria-label": "Account details status" }).children(detailsStatus),
              h.button
                .attrs({ type: "button" })
                .on("click", ProbeMsg.ClickedEnable())
                .children("Enable"),
              h.button
                .attrs({ type: "button" })
                .on("click", ProbeMsg.ClickedDisablePending())
                .children("Disable pending"),
            );
          },
        });

        const domainLayer = Layer.merge(SocialAccountsUI.layer, Query.layer()).pipe(
          Layer.provide(Layer.succeed(SocialAccountsApi.Client, mockClient as never)),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(Probe, {});
          const rosterStatus = HtmlLocator.role("status", { name: "Roster status" });
          const pendingStatus = HtmlLocator.role("status", { name: "Pending account status" });
          const detailsStatus = HtmlLocator.role("status", { name: "Account details status" });

          yield* play.expect(rosterStatus).toHaveText("disabled");
          yield* play.expect(pendingStatus).toHaveText("pending");
          yield* play.expect(detailsStatus).toHaveText("disabled");

          // Clicking Enable transitions BOTH Roster & Details to "reconnectNeeded"
          yield* play.click(HtmlLocator.role("button", { name: "Enable" }));
          yield* play.expect(rosterStatus).toHaveText("reconnectNeeded");
          yield* play.expect(detailsStatus).toHaveText("reconnectNeeded");

          // Clicking Disable on a "pending" account does NOT optimistically mutate it
          yield* play.click(HtmlLocator.role("button", { name: "Disable pending" }));
          yield* play.expect(pendingStatus).toHaveText("pending");

          yield* Deferred.succeed(gate, undefined);
          yield* Deferred.succeed(pendingGate, undefined);
          yield* Effect.yieldNow;
        }).pipe(Effect.provide([TestHost.layer(), domainLayer]));
      }),
  );

  it.effect(
    "optimistically patches InboxUI Comments, Conversations, and Reviews and rolls back on failure",
    () =>
      Effect.gen(function* () {
        const accId = Schema.decodeSync(SocialAccountId)("acc-ig-inbox");
        const threadId = Schema.decodeSync(ThreadId)("thr-1");
        const commentId = Schema.decodeSync(CommentId)("cmt-1");
        const convId = Schema.decodeSync(ConversationId)("conv-1");
        const reviewId = Schema.decodeSync(ReviewId)("rev-1");
        const when = DateTime.makeUnsafe("2026-06-15T10:00:00Z");

        const initialComment: CommentRow = {
          commentId,
          platformCommentId: "p-cmt-1",
          parentId: null,
          author: { platformId: "u-1", handle: "alex", displayName: "Alex" },
          fromSocialAccount: false,
          text: "Love this launch!",
          permalink: null,
          writtenAt: when,
          shown: true,
          expired: false,
          answered: false,
          archived: false,
        };

        const initialConversation: ConversationRow = {
          conversationId: convId,
          socialAccountId: accId,
          platform: "instagram",
          participants: [{ platformId: "u-2", handle: "maya", displayName: "Maya" }],
          status: "active",
          request: false,
          lastMessageAt: when,
          lastFromOthersAt: when,
          readAt: null,
          unread: true,
        };

        const initialReview: ReviewRow = {
          reviewId,
          socialAccountId: accId,
          platform: "googleBusiness",
          reviewer: "Taylor",
          stars: 5,
          recommendationType: null,
          text: "Great studio!",
          photos: 0,
          updatedAt: when,
          locationReply: null,
          replies: [],
          archived: false,
          withdrawal: null,
          waiting: true,
        };

        const archiveCommentGate = yield* Deferred.make<void, Error>();
        const markReadGate = yield* Deferred.make<void>();
        const archiveReviewGate = yield* Deferred.make<void>();

        let convEntries: ReadonlyArray<ConversationRow> = [initialConversation];
        let reviewEntries: ReadonlyArray<ReviewRow> = [initialReview];

        const mockClient = {
          Comments: () => Effect.succeed({ entries: [initialComment], cursor: null }),
          Conversations: (input: { readonly unread?: boolean | undefined }) =>
            Effect.succeed({
              entries:
                input.unread === undefined
                  ? convEntries
                  : convEntries.filter((row) => row.unread === input.unread),
              cursor: null,
            }),
          UnreadCount: () =>
            Effect.succeed({
              total: convEntries.filter((c) => c.unread).length,
              bySocialAccount: [],
            }),
          Reviews: () => Effect.succeed({ entries: reviewEntries, cursor: null }),
          ArchiveComment: () =>
            Deferred.await(archiveCommentGate).pipe(
              Effect.as({
                commandId: "cmd-arch-cmt",
                reply: undefined,
                receipt: { stream: `Comment/${commentId}`, version: 1 },
                commits: [{ stream: `Comment/${commentId}`, version: 1 }],
              }),
            ),
          MarkConversationRead: () =>
            Deferred.await(markReadGate).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  convEntries = [{ ...initialConversation, unread: false, readAt: when }];
                }),
              ),
              Effect.as({
                commandId: "cmd-mark-read",
                reply: undefined,
                receipt: { stream: `Conversation/${convId}`, version: 1 },
                commits: [{ stream: `Conversation/${convId}`, version: 1 }],
              }),
            ),
          ArchiveReview: () =>
            Deferred.await(archiveReviewGate).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  reviewEntries = [{ ...initialReview, archived: true, waiting: false }];
                }),
              ),
              Effect.as({
                commandId: "cmd-arch-rev",
                reply: undefined,
                receipt: { stream: `Review/${reviewId}`, version: 1 },
                commits: [{ stream: `Review/${reviewId}`, version: 1 }],
              }),
            ),
        };

        const ProbeMsg = UiSchema.TaggedEnum({
          ArchiveComment: {},
          MarkRead: {},
          ArchiveReview: {},
          Settled: {},
        });

        const Probe = Html.component({
          name: "InboxOptimisticProbe",
          restore: false,
          model: Schema.Null,
          message: ProbeMsg,
          queries: {
            comments: { query: InboxUI.Comments, args: () => ({ input: { threadId } }) },
            unreadConvs: {
              query: InboxUI.Conversations,
              args: () => ({ input: { unread: true } }),
            },
            reviews: { query: InboxUI.Reviews, args: () => ({ input: {} }) },
          },
        }).make({
          init: () => null,
          update: {
            Settled: ($) => $.model,

            ArchiveComment: ($) =>
              $.run(
                InboxUI.ArchiveComment.make({ input: { commentId } }).pipe(
                  Command.match({
                    onSuccess: () => ProbeMsg.Settled(),
                    onFailure: () => ProbeMsg.Settled(),
                  }),
                ),
              ),

            MarkRead: ($) =>
              $.run(
                InboxUI.MarkConversationRead.make({ input: { conversationId: convId } }).pipe(
                  Command.match({
                    onSuccess: () => ProbeMsg.Settled(),
                    onFailure: () => ProbeMsg.Settled(),
                  }),
                ),
              ),

            ArchiveReview: ($) =>
              $.run(
                InboxUI.ArchiveReview.make({ input: { reviewId } }).pipe(
                  Command.match({
                    onSuccess: () => ProbeMsg.Settled(),
                    onFailure: () => ProbeMsg.Settled(),
                  }),
                ),
              ),
          },
          view: (h) => {
            let cmtState: string;
            if (h.queries.comments._tag === "Success") {
              cmtState = h.queries.comments.value.items[0]?.archived ? "archived" : "open";
            } else {
              cmtState = h.queries.comments._tag;
            }
            const unreadLen =
              h.queries.unreadConvs._tag === "Success"
                ? String(h.queries.unreadConvs.value.items.length)
                : h.queries.unreadConvs._tag;
            let revState: string;
            if (h.queries.reviews._tag === "Success") {
              revState = h.queries.reviews.value.items[0]?.archived ? "archived" : "waiting";
            } else {
              revState = h.queries.reviews._tag;
            }

            return h.div.children(
              h.output.attrs({ "aria-label": "Comment state" }).children(cmtState),
              h.output.attrs({ "aria-label": "Unread conversations" }).children(unreadLen),
              h.output.attrs({ "aria-label": "Review state" }).children(revState),
              h.button
                .attrs({ type: "button" })
                .on("click", ProbeMsg.ArchiveComment())
                .children("Archive comment"),
              h.button
                .attrs({ type: "button" })
                .on("click", ProbeMsg.MarkRead())
                .children("Mark read"),
              h.button
                .attrs({ type: "button" })
                .on("click", ProbeMsg.ArchiveReview())
                .children("Archive review"),
            );
          },
        });

        const domainLayer = Layer.merge(InboxUI.layer, Query.layer()).pipe(
          Layer.provide(Layer.succeed(InboxApi.Client, mockClient as never)),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(Probe, {});
          const cmtOut = HtmlLocator.role("status", { name: "Comment state" });
          const unreadOut = HtmlLocator.role("status", { name: "Unread conversations" });
          const revOut = HtmlLocator.role("status", { name: "Review state" });

          yield* play.expect(cmtOut).toHaveText("open");
          yield* play.expect(unreadOut).toHaveText("1");
          yield* play.expect(revOut).toHaveText("waiting");

          // Archive comment optimistically updates, then rolls back cleanly on server failure
          yield* play.click(HtmlLocator.role("button", { name: "Archive comment" }));
          yield* play.expect(cmtOut).toHaveText("archived");
          yield* Deferred.fail(archiveCommentGate, new Error("network error"));
          yield* play.expect(cmtOut).toHaveText("open");

          // Mark conversation read immediately removes it from `unread: true` list
          yield* play.click(HtmlLocator.role("button", { name: "Mark read" }));
          yield* play.expect(unreadOut).toHaveText("0");
          yield* Deferred.succeed(markReadGate, undefined);

          // Archive review immediately transitions status
          yield* play.click(HtmlLocator.role("button", { name: "Archive review" }));
          yield* play.expect(revOut).toHaveText("archived");
          yield* Deferred.succeed(archiveReviewGate, undefined);
          yield* Effect.yieldNow;
        }).pipe(Effect.provide([TestHost.layer(), domainLayer]));
      }),
  );
});
