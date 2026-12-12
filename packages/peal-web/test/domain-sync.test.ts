import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Query, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { DetailsState as AccountDetailsState } from "peal-domain-social-accounts/Account/Details.view";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import {
  AccessUI,
  PERSISTED_DOMAIN_ALLOWLIST,
  PublishingUI,
  SocialAccountsUI,
} from "../src/sync/domain.ts";

const queryDefPersist = (svc: unknown): boolean => {
  if (typeof svc !== "function" && (typeof svc !== "object" || svc === null)) {
    return false;
  }
  const def = (svc as Record<PropertyKey, unknown>)[Query.TypeId];
  return (
    typeof def === "object" &&
    def !== null &&
    "persist" in def &&
    (def as { readonly persist?: unknown }).persist === true
  );
};

const apiNamesByKind = (
  serves: ReadonlyArray<unknown>,
): { readonly queries: ReadonlyArray<string>; readonly views: ReadonlyArray<string> } => {
  const queries: Array<string> = [];
  const views: Array<string> = [];
  for (const entry of serves) {
    if (typeof entry !== "function" && (typeof entry !== "object" || entry === null)) {
      continue;
    }
    const rec = entry as Record<string, unknown>;
    if (typeof rec["queryName"] === "string") {
      queries.push(rec["queryName"]);
    } else if (typeof rec["viewName"] === "string") {
      views.push(rec["viewName"]);
    }
  }
  return { queries, views };
};

const sortStrings = (items: ReadonlyArray<string>): ReadonlyArray<string> =>
  [...items].toSorted((a, b) => a.localeCompare(b));

const persistedNamesIn = (
  ui: Record<string, unknown>,
  names: ReadonlyArray<string>,
): ReadonlyArray<string> => sortStrings(names.filter((name) => queryDefPersist(ui[name])));

describe("peal-web Alchemy Domain persistence allowlist & optimistic patches", () => {
  it("enforces the exact PII-safe persistence allowlist across Access, Publishing, and SocialAccounts", () => {
    const access = apiNamesByKind(AccessApi.serves);
    expect(access.views).toContain("Keys");
    expect(access.views).toContain("PartnerKeys");
    expect(
      persistedNamesIn(AccessUI as unknown as Record<string, unknown>, access.queries),
    ).toEqual(sortStrings(PERSISTED_DOMAIN_ALLOWLIST.access.queries));
    expect(persistedNamesIn(AccessUI as unknown as Record<string, unknown>, access.views)).toEqual(
      sortStrings(PERSISTED_DOMAIN_ALLOWLIST.access.views),
    );

    const publishing = apiNamesByKind(PublishingApi.serves);
    expect(publishing.views).toContain("Discussion");
    expect(publishing.views).toContain("ReviewThreads");
    expect(
      persistedNamesIn(PublishingUI as unknown as Record<string, unknown>, publishing.queries),
    ).toEqual(sortStrings(PERSISTED_DOMAIN_ALLOWLIST.publishing.queries));
    expect(
      persistedNamesIn(PublishingUI as unknown as Record<string, unknown>, publishing.views),
    ).toEqual(sortStrings(PERSISTED_DOMAIN_ALLOWLIST.publishing.views));

    const social = apiNamesByKind(SocialAccountsApi.serves);
    expect(social.views).toContain("Offer");
    expect(social.views).toContain("PendingLinks");
    expect(
      persistedNamesIn(SocialAccountsUI as unknown as Record<string, unknown>, social.queries),
    ).toEqual(sortStrings(PERSISTED_DOMAIN_ALLOWLIST["social-accounts"].queries));
    expect(
      persistedNamesIn(SocialAccountsUI as unknown as Record<string, unknown>, social.views),
    ).toEqual(sortStrings(PERSISTED_DOMAIN_ALLOWLIST["social-accounts"].views));
  });

  it.effect(
    "applies optimistic patches to both PublishingUI.List and PublishingUI.Details and rolls back on failure",
    () =>
      Effect.gen(function* () {
        const wsId = Schema.decodeSync(WorkspaceId)("ws-1");
        const postId = Schema.decodeSync(PostId)("post-1");
        const accountId = Schema.decodeSync(SocialAccountId)("acc-1");
        const targetId = Schema.decodeSync(PostTargetId)("tgt-1");
        const userId = Schema.decodeSync(UserId)("user-1");
        const when = DateTime.makeUnsafe("2026-06-01T10:00:00Z");

        const initialRow: PostRow = {
          postId,
          workspaceId: wsId,
          status: "pendingApproval",
          result: null,
          scheduledAt: when,
          createdAt: when,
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
            schedule: { at: when, timeZone: "UTC" as never },
            slot: null,
            month: "2026-06" as never,
            requestId: "req-1" as never,
            subjectHash: "hash-abc" as never,
            requestedBy: userId,
            asker: "person",
          },
        };

        const approveGate = yield* Deferred.make<void>();
        const deleteGate = yield* Deferred.make<void, Error>();

        let listEntries: ReadonlyArray<PostRow> = [initialRow];
        let detailsState: PostState = initialDetails;

        const mockClient = {
          List: () => Effect.succeed({ entries: listEntries, cursor: null }),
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
          DeletePost: () =>
            Deferred.await(deleteGate).pipe(
              Effect.as({
                commandId: "cmd-delete",
                reply: undefined,
                receipt: { stream: `Post/${postId}`, version: 3 },
                commits: [{ stream: `Post/${postId}`, version: 3 }],
              }),
            ),
        };

        const ProbeMsg = UiSchema.TaggedEnum({
          ClickedApprove: {},
          ClickedDelete: {},
          CommandSettled: { ok: Schema.Boolean },
        });

        const Probe = Html.component({
          name: "PublishingOptimisticProbe",
          model: Schema.Struct({ lastOk: Schema.NullOr(Schema.Boolean) }),
          message: ProbeMsg,
          queries: {
            list: { query: PublishingUI.List, args: () => ({ input: {} }) },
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

            const detailsRes = h.queries.details;
            let detailsStatus: string = detailsRes._tag;
            if (detailsRes._tag === "Success" && Option.isSome(detailsRes.value.state)) {
              const st = detailsRes.value.state.value;
              detailsStatus =
                st._tag === "Created"
                  ? `${st.status._tag}:${st.approvedSubject ?? "none"}`
                  : st._tag;
            }

            return h.div.children(
              h.output.attrs({ "aria-label": "List status" }).children(listStatus),
              h.output.attrs({ "aria-label": "Details status" }).children(detailsStatus),
              h.button
                .attrs({ type: "button" })
                .on("click", ProbeMsg.ClickedApprove())
                .children("Approve"),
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
          const detailsStatus = HtmlLocator.role("status", { name: "Details status" });

          yield* play.expect(listStatus).toHaveText("pendingApproval");
          yield* play.expect(detailsStatus).toHaveText("PendingApproval:none");

          // 1. Click Approve -> immediate optimistic update BEFORE Deferred resolves
          yield* play.click(HtmlLocator.role("button", { name: "Approve" }));
          yield* play.expect(listStatus).toHaveText("scheduled");
          yield* play.expect(detailsStatus).toHaveText("Scheduled:hash-abc");

          yield* Deferred.succeed(approveGate, undefined);
          yield* Effect.yieldNow;

          // 2. Click Delete -> immediate optimistic removal + Deleted Details state
          yield* play.click(HtmlLocator.role("button", { name: "Delete" }));
          yield* play.expect(listStatus).toHaveText("empty");
          yield* play.expect(detailsStatus).toHaveText("Deleted");

          // 3. Server fails Delete -> Effect UI rolls back BOTH List and Details cleanly
          yield* Deferred.fail(deleteGate, new Error("network failure"));
          yield* play.expect(listStatus).toHaveText("scheduled");
          yield* play.expect(detailsStatus).toHaveText("Scheduled:hash-abc");
        }).pipe(Effect.provide([TestHost.layer(), domainLayer]));
      }),
  );

  it.effect(
    "optimistically patches both SocialAccountsUI.Roster and Details with reconnectNeeded semantics",
    () =>
      Effect.gen(function* () {
        const wsId = Schema.decodeSync(WorkspaceId)("ws-1");
        const accId = Schema.decodeSync(SocialAccountId)("acc-1");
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
        const mockClient = {
          Roster: {
            snapshot: () => Effect.succeed({ state: { accounts: { [accId]: entry } }, cursor: 1 }),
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
        };

        const ProbeMsg = UiSchema.TaggedEnum({
          ClickedEnable: {},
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
          },
          view: (h) => {
            const rosterRes = h.queries.roster;
            const rosterStatus =
              rosterRes._tag === "Success" && Option.isSome(rosterRes.value.state)
                ? (rosterRes.value.state.value.accounts[accId]?.status ?? "missing")
                : rosterRes._tag;

            const detailsRes = h.queries.details;
            const detailsStatus =
              detailsRes._tag === "Success" && Option.isSome(detailsRes.value.state)
                ? detailsRes.value.state.value._tag === "Present"
                  ? detailsRes.value.state.value.status
                  : detailsRes.value.state.value._tag
                : detailsRes._tag;

            return h.div.children(
              h.output.attrs({ "aria-label": "Roster status" }).children(rosterStatus),
              h.output.attrs({ "aria-label": "Account details status" }).children(detailsStatus),
              h.button
                .attrs({ type: "button" })
                .on("click", ProbeMsg.ClickedEnable())
                .children("Enable"),
            );
          },
        });

        const domainLayer = Layer.merge(SocialAccountsUI.layer, Query.layer()).pipe(
          Layer.provide(Layer.succeed(SocialAccountsApi.Client, mockClient as never)),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(Probe, {});
          const rosterStatus = HtmlLocator.role("status", { name: "Roster status" });
          const detailsStatus = HtmlLocator.role("status", { name: "Account details status" });

          yield* play.expect(rosterStatus).toHaveText("disabled");
          yield* play.expect(detailsStatus).toHaveText("disabled");

          // Clicking Enable immediately transitions BOTH Roster & Details to "reconnectNeeded"
          yield* play.click(HtmlLocator.role("button", { name: "Enable" }));
          yield* play.expect(rosterStatus).toHaveText("reconnectNeeded");
          yield* play.expect(detailsStatus).toHaveText("reconnectNeeded");

          yield* Deferred.succeed(gate, undefined);
          yield* Effect.yieldNow;
        }).pipe(Effect.provide([TestHost.layer(), domainLayer]));
      }),
  );
});
