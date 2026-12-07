import * as Domain from "@alchemy.run/domain";
import * as DomainEffectUI from "@alchemy.run/domain/EffectUI";
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Redacted, Schema, Stream } from "effect";
import { FetchHttpClient, HttpServerRequest } from "effect/http";
import * as RpcClientError from "effect/rpc/RpcClientError";
import { Component, MessageLog, Query, Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { Access, AccessHandlers } from "peal-domain-access/Access.model";
import { Erasure } from "peal-domain-access/Erasure/Erasure.external";
import { grants as accessGrants } from "peal-domain-access/Grants";
import { Addressee } from "peal-domain-access/Invitation/Addressee.context";
import { Addressing } from "peal-domain-access/Invitation/Addressing.middleware";
import { Allowance } from "peal-domain-access/Invitation/Allowance.context";
import { InvitationMail } from "peal-domain-access/Invitation/InvitationMail.external";
import { Room } from "peal-domain-access/Invitation/Room.middleware";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Partnering } from "peal-domain-access/Partner/Partnering.middleware";
import { PartnerTerms } from "peal-domain-access/Partner/PartnerTerms.context";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { AuditLogs, AuditLogsHandlers } from "peal-domain-audit-logs/AuditLogs.model";
import { EntryIndex, memoryEntryIndex } from "peal-domain-audit-logs/EntryIndex";
import { grants as auditGrants } from "peal-domain-audit-logs/Grants";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import {
  MemoryStaffIndex,
  memoryStaffIndex,
  StaffIndex,
} from "peal-domain-audit-logs/Staff/StaffIndex";
import { StaffApi as AuditLogsStaffApi } from "peal-domain-audit-logs/StaffApi.api";
import { retention } from "peal-domain-legal/Retention";
import { member, person, staff } from "peal-domain-shared/Actor";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { joinGrants } from "peal-domain-shared/Grants";
import { Session, Unauthorized, workspaceHeader } from "peal-domain-shared/Session.middleware";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  AccessUI,
  AuditLogsStaffUI,
  AuditLogsUI,
  CheckExistingWorkspaceCommand,
  commandHeadersFor,
  LegalStaffUI,
} from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { ShowToastCommand } from "#app-context.ts";
import {
  AuthCommandsLayer,
  AuthConfirmEmailCommand,
  AuthOAuthContinueCommand,
} from "#auth/commands.ts";
import { AuthService } from "#auth/service.ts";
import { BrowserStorage } from "#browser/storage.ts";
import { createTranslator } from "#i18n/translator.ts";
import { ConfirmEmailPage, LoginPage } from "#pages/auth.ts";
import { CreateWorkspaceComponent, OAuthWorkspacePage } from "#pages/public.ts";
import { AuditLogSettingsPage, GeneralSettingsPage, MembersSettingsPage } from "#pages/settings.ts";
import { SecuritySettingsPage } from "#pages/settings/security.ts";
import { StaffLegalPage } from "#pages/staff/legal.ts";
import { StaffAuditPage } from "#pages/staff/operations.ts";
import { AppRoute } from "#routes.ts";

// ---------------------------------------------------------------------------
// Real Domain.InMemory hosts for Access and AuditLogs
// ---------------------------------------------------------------------------

const ownerId = UserId.make("user_owner_synthetic");
const aliceId = UserId.make("user_alice_synthetic");
const bobId = UserId.make("user_bob_synthetic");
const wsAlpha = WorkspaceId.make("ws_alpha_synthetic");
const wsBeta = WorkspaceId.make("ws_beta_synthetic");

const allOwnerPerms = joinGrants(accessGrants, auditGrants).owner;
const sessionCred = { _tag: "Session", secondFactor: true } as const;

const NoopAudited = Layer.succeed(Audited, (effect) => effect);

const StubAccessSupport = Layer.mergeAll(
  Layer.succeed(InvitationMail, { send: () => Effect.void }),
  Layer.succeed(Erasure, {
    close: () => Effect.void,
    erase: () => Effect.succeed("done" as const),
    forget: () => Effect.succeed("done" as const),
    hold: () => Effect.void,
  }),
  Layer.succeed(Addressing, (effect) => Effect.provideService(effect, Addressee, { digest: null })),
  Layer.succeed(Partnering, (effect) =>
    Effect.provideService(effect, PartnerTerms, { selfService: false }),
  ),
  Layer.succeed(Room, (effect) => Effect.provideService(effect, Allowance, { members: null })),
);

const InMemoryVault = Domain.VaultLive.pipe(
  Layer.provide(Layer.merge(Domain.HostKeyStore, Domain.NoKeyWrap)),
);

const hostAccessInMemory = (
  session: (
    headers: Readonly<Record<string, string | undefined>>,
  ) => Effect.Effect<ReturnType<typeof member>, Unauthorized>,
) => {
  const backend = Domain.InMemory;
  const vault = InMemoryVault.pipe(Layer.provide(backend));

  const hosted = Layer.mergeAll(
    Access.layer(AccessHandlers.pipe(Layer.provide(Layer.mergeAll(StubAccessSupport, vault)))).pipe(
      Layer.provide(backend),
    ),
    StubAccessSupport,
    Layer.succeed(Session, (effect, { headers }) =>
      session(headers).pipe(
        Effect.flatMap((actor) => Effect.provideService(effect, CurrentActor, actor)),
      ),
    ),
    NoopAudited,
  );

  return AccessApi.layerClientInProcess.pipe(Layer.provide(hosted));
};

const accessOnlyUI = (workspaceId: string | null) =>
  Layer.provideMerge(CheckExistingWorkspaceCommand.layer, AccessUI.layer).pipe(
    Layer.provide(commandHeadersFor(workspaceId)),
  );

const hostAuditLogsInMemory = (
  session: (
    headers: Readonly<Record<string, string | undefined>>,
  ) => Effect.Effect<ReturnType<typeof member>, Unauthorized>,
) => {
  // Build ONE shared in-memory EntryIndex instance for both seeding and AuditLogs.ListLive
  const sharedEntryIndex = memoryEntryIndex();

  const hosted = Layer.mergeAll(
    AuditLogs.layer(AuditLogsHandlers).pipe(
      Layer.provide(Layer.mergeAll(Domain.InMemory, sharedEntryIndex, MemoryStaffIndex)),
    ),
    Layer.succeed(Session, (effect, { headers }) =>
      session(headers).pipe(
        Effect.flatMap((actor) => Effect.provideService(effect, CurrentActor, actor)),
      ),
    ),
    NoopAudited,
  );

  return Layer.merge(
    AuditLogsApi.layerClientInProcess.pipe(Layer.provide(hosted)),
    sharedEntryIndex,
  );
};

// ---------------------------------------------------------------------------
// 1. Happy path + worded Rejected copy (real Access model + HtmlPlay)
// ---------------------------------------------------------------------------

describe("Domain EffectUI + HtmlPlay (Domain.InMemory)", () => {
  it.effect(
    "creates a workspace against real Access model and words SlugTaken via Refusals catalogue",
    () =>
      Effect.gen(function* () {
        const client = yield* AccessApi.Client;

        // Pre-seed a workspace holding slug "taken-slug"
        yield* client.CreateWorkspace(
          {
            name: "Existing Studio",
            slug: Slug.make("taken-slug"),
            workspaceId: wsAlpha,
          },
          { commandId: "seed-ws-1" },
        );

        let suffixSeq = 0;

        const PinnedIds = Layer.mergeAll(
          Layer.succeed(
            DomainEffectUI.NewCommandId,
            Effect.sync(() => `cmd-create-${++suffixSeq}`),
          ),
          Layer.succeed(
            NewEntitySuffix,
            Effect.sync(() => `000000000000000${++suffixSeq}`),
          ),
        );

        const Page = Component.provide(
          CreateWorkspaceComponent,
          Layer.mergeAll(accessOnlyUI(null), PinnedIds),
        );

        const play = yield* HtmlPlay.make(Page, {
          autoOpen: false,
          defaultName: "",
          locale: "en",
        });

        const tr = createTranslator("en");

        yield* play.type(HtmlLocator.label(tr.t("AppPage.workspaceName")), "New Studio");
        yield* play.type(HtmlLocator.label(tr.t("AppPage.address.label")), "taken-slug");
        yield* play.click(HtmlLocator.role("button", { name: tr.t("AppPage.create") }));

        // Must show worded refusal from Refusals.SlugTaken — never raw "Rejected" or "SlugTaken"
        yield* play.expect(Locator.text(tr.t("Refusals.SlugTaken"))).toExist();
        yield* play.expect(Locator.text("Rejected")).toHaveCount(0);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/create" }),
            hostAccessInMemory(() => Effect.succeed(person(ownerId, sessionCred))),
          ),
        ),
      ),
  );

  // -------------------------------------------------------------------------
  // 2. Unknown idempotent retry reusing exact commandId + entityId
  // -------------------------------------------------------------------------

  it.live(
    "retries Unknown failure with exact same commandId and workspaceId without duplicating writes",
    () =>
      Effect.gen(function* () {
        const realClient = yield* AccessApi.Client;
        const recordedCalls: Array<{
          readonly commandId: string | undefined;
          readonly workspaceId: string;
        }> = [];
        let dropFirstReply = true;

        const FaultyAccessClient = Layer.succeed(AccessApi.Client, {
          ...realClient,
          CreateWorkspace: (input, options) =>
            Effect.gen(function* () {
              recordedCalls.push({
                commandId: options?.commandId,
                workspaceId: input.workspaceId,
              });

              // Commit to the REAL Access model first
              const result = yield* realClient.CreateWorkspace(input, options);

              // Then simulate a dropped reply on the first attempt -> EffectUI classifies as Unknown
              if (dropFirstReply) {
                dropFirstReply = false;

                return yield* RpcClientError.RpcClientError.make({
                  reason: RpcClientError.RpcClientDefect.make({
                    cause: "lost reply",
                    message: "Simulated dropped network reply after commit",
                  }),
                });
              }

              return result;
            }),
        });

        let cmdSeq = 0;
        let entitySeq = 0;

        const PinnedCmdIds = Layer.succeed(
          DomainEffectUI.NewCommandId,
          Effect.sync(() => `cmd-idem-${++cmdSeq}`),
        );
        const PinnedEntityIds = Layer.succeed(
          NewEntitySuffix,
          Effect.sync(() => `idem00000000000${++entitySeq}`),
        );

        const Page = Component.provide(
          CreateWorkspaceComponent,
          Layer.mergeAll(
            accessOnlyUI(null).pipe(Layer.provide(Layer.merge(FaultyAccessClient, PinnedCmdIds))),
            PinnedEntityIds,
          ),
        );

        const play = yield* HtmlPlay.make(Page, {
          autoOpen: false,
          defaultName: "",
          locale: "en",
        });

        const tr = createTranslator("en");

        yield* play.type(HtmlLocator.label(tr.t("AppPage.workspaceName")), "Idempotent Studio");
        yield* play.type(HtmlLocator.label(tr.t("AppPage.address.label")), "idempotent-studio");
        yield* play.click(HtmlLocator.role("button", { name: tr.t("AppPage.create") }));

        // Shows worded Unknown message + Retry button (wait for strong-consistency view commit + dropped reply)
        yield* Effect.sleep("50 millis");
        yield* play.expect(Locator.text(tr.t("Refusals.unknown"))).toExist();
        yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));
        yield* Effect.sleep("50 millis");

        // Must have sent TWO attempts with the EXACT same commandId and workspaceId
        assert.strictEqual(recordedCalls.length, 2);
        assert.strictEqual(recordedCalls[0]?.commandId, "cmd-idem-1");
        assert.strictEqual(recordedCalls[1]?.commandId, "cmd-idem-1");
        assert.strictEqual(recordedCalls[0]?.workspaceId, recordedCalls[1]?.workspaceId);

        // And the real Access model holds exactly ONE workspace (zero duplicates!)
        const listed = yield* realClient.Workspaces({});

        assert.strictEqual(listed.workspaces.length, 1);
        assert.strictEqual(listed.workspaces[0]?.name, "Idempotent Studio");
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/create" }),
            hostAccessInMemory(() => Effect.succeed(person(ownerId, sessionCred))),
          ),
        ),
      ),
  );

  // -------------------------------------------------------------------------
  // 3. Denied recovery + View.invalidate() reopening live View stream
  // -------------------------------------------------------------------------

  it.effect(
    "recovers MembersSettingsPage from Denied via Members.invalidate() once signed in",
    () =>
      Effect.gen(function* () {
        let signedIn = true;

        const AccessClientLayer = hostAccessInMemory((headers) => {
          if (!signedIn) {
            return Effect.fail(Unauthorized.make());
          }

          const ws = headers[workspaceHeader];

          return Effect.succeed(
            ws === undefined
              ? person(ownerId, sessionCred)
              : member(ws, allOwnerPerms, ownerId, sessionCred),
          );
        });

        yield* Effect.gen(function* () {
          const client = yield* AccessApi.Client;

          yield* client.CreateWorkspace(
            {
              name: "Guarded Studio",
              slug: Slug.make("guarded-studio"),
              workspaceId: wsAlpha,
            },
            { commandId: "seed-denied-ws" },
          );

          // Drop session BEFORE mounting the View
          signedIn = false;

          const Page = Component.provide(
            MembersSettingsPage,
            AccessUI.layer.pipe(Layer.provide(commandHeadersFor(wsAlpha))),
          );

          const play = yield* HtmlPlay.make(Page, {
            locale: "en",
            workspaceId: wsAlpha,
          });

          const tr = createTranslator("en");

          // Denied shows Sign in recovery link + Retry button
          yield* play.expect(Locator.text(tr.t("UserMenu.signIn"))).toExist();

          // Re-authenticate and click Retry -> invalidates View and reopens stream
          signedIn = true;
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          yield* play.expect(Locator.text(ownerId)).toExist();
          yield* play.expect(Locator.text("owner")).toExist();
        }).pipe(Effect.provide(Layer.mergeAll(TestHost.layer(), AccessClientLayer)));
      }),
  );

  // -------------------------------------------------------------------------
  // 4. Live View preserves previousSuccess across transient stream drop
  // -------------------------------------------------------------------------

  it.effect(
    "keeps previousSuccess visible on MembersSettingsPage when View stream fails after snapshot",
    () =>
      Effect.gen(function* () {
        const AccessClientLayer = hostAccessInMemory((headers) => {
          const ws = headers[workspaceHeader];

          return Effect.succeed(
            ws === undefined
              ? person(ownerId, sessionCred)
              : member(ws, allOwnerPerms, ownerId, sessionCred),
          );
        });

        yield* Effect.gen(function* () {
          const realClient = yield* AccessApi.Client;

          yield* realClient.CreateWorkspace(
            {
              name: "Resilient Studio",
              slug: Slug.make("resilient-studio"),
              workspaceId: wsAlpha,
            },
            { commandId: "seed-prev-success" },
          );

          // Emit the real initial snapshot, then drop the live stream with Unauthorized
          const DroppingStreamClient = Layer.succeed(AccessApi.Client, {
            ...realClient,
            Members: {
              ...realClient.Members,
              watch: (key, options) =>
                Stream.concat(
                  realClient.Members.watch(key, options).pipe(Stream.take(1)),
                  Stream.fail(Unauthorized.make()),
                ),
            },
          });

          const Page = Component.provide(
            MembersSettingsPage,
            AccessUI.layer.pipe(
              Layer.provide(commandHeadersFor(wsAlpha)),
              Layer.provide(DroppingStreamClient),
            ),
          );

          const play = yield* HtmlPlay.make(Page, {
            locale: "en",
            workspaceId: wsAlpha,
          });

          // Both the previousSuccess member AND the failure alert must be rendered simultaneously
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          yield* play.expect(Locator.text(ownerId)).toExist();
          yield* play.expect(Locator.text("owner")).toExist();
        }).pipe(Effect.provide(Layer.mergeAll(TestHost.layer(), AccessClientLayer)));
      }),
  );

  // -------------------------------------------------------------------------
  // 5. Infinite paging ($.loadMore) on real AuditLogs paged query
  // -------------------------------------------------------------------------

  it.live(
    "loads page 1 (50 rows) then page 2 (remaining 5 rows) via $.loadMore on AuditLogSettingsPage",
    () =>
      Effect.gen(function* () {
        const index = yield* EntryIndex;

        // Seed 55 entries into MemoryEntryIndex (AuditLogsUI.List take = 50)
        const rows = Array.from({ length: 55 }, (_, idx) => {
          const i = idx + 1;
          const n = String(i).padStart(2, "0");

          return {
            action: `synthetic.action${n}`,
            actor: { id: ownerId, type: "user" as const },
            day: CalendarDay.make("2026-11-20"),
            id: `entry_${n}`,
            occurredAt: DateTime.makeUnsafe(`2026-11-20T10:${n}:00Z`),
            reason: null,
            requestId: `req_${n}`,
            result: "success" as const,
            surface: "api" as const,
            targets: [{ id: wsAlpha, type: "workspace" as const }],
            workspaceId: wsAlpha,
          };
        });

        yield* index.insert(rows);

        const Page = Component.provide(
          AuditLogSettingsPage,
          AuditLogsUI.layer.pipe(Layer.provide(commandHeadersFor(wsAlpha))),
        );

        const play = yield* HtmlPlay.make(Page, {
          locale: "en",
          workspaceId: wsAlpha,
        });

        const tr = createTranslator("en");

        // Page 1 shows newest 50 items (55 down to 06) and Show more button
        yield* play.expect(Locator.text("synthetic.action55")).toExist();
        yield* play.expect(Locator.text("synthetic.action06")).toExist();
        yield* play.expect(Locator.text("synthetic.action01")).toHaveCount(0);

        const showMore = HtmlLocator.role("button", { name: tr.t("InboxList.showMore") });

        yield* play.expect(showMore).toExist();

        // Click Show more -> $.loadMore("entries") fetches page 2 (05 down to 01)
        yield* play.click(showMore);

        yield* play.expect(Locator.text("synthetic.action01")).toExist();
        yield* play.expect(showMore).toHaveCount(0);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            TestHost.layer(),
            hostAuditLogsInMemory((headers) =>
              Effect.succeed(
                member(headers[workspaceHeader] ?? wsAlpha, allOwnerPerms, ownerId, sessionCred),
              ),
            ),
          ),
        ),
      ),
  );

  // -------------------------------------------------------------------------
  // 6a. Concurrent SSR isolation (zero globals, zero cross-user/workspace leak)
  // -------------------------------------------------------------------------

  it.live(
    "isolates concurrent SSR renders across two users and two workspaces with zero header or cache bleed",
    () =>
      Effect.gen(function* () {
        const seenHeaders: Array<{
          readonly cookie: string | undefined;
          readonly workspace: string | undefined;
        }> = [];

        const AccessClientLayer = hostAccessInMemory((headers) =>
          Effect.gen(function* () {
            const cookie = headers["cookie"];
            const workspace = headers[workspaceHeader];

            seenHeaders.push({ cookie, workspace });

            // Stagger Alice slightly so Alice & Bob interleave mid-flight
            if (cookie === "session=alice") {
              yield* Effect.sleep("15 millis");
            }

            const uid = cookie === "session=bob" ? bobId : aliceId;

            return workspace === undefined
              ? person(uid, sessionCred)
              : member(workspace, allOwnerPerms, uid, sessionCred);
          }),
        );

        yield* Effect.gen(function* () {
          const client = yield* AccessApi.Client;

          // Seed Alpha under Alice's cookie and Beta under Bob's cookie (strong consistency so Members view is ready)
          yield* client.CreateWorkspace(
            { name: "Alpha Workspace", slug: Slug.make("alpha-ws"), workspaceId: wsAlpha },
            {
              commandId: "seed-ssr-alpha",
              consistency: "strong",
              headers: { cookie: "session=alice" },
            },
          );
          yield* client.CreateWorkspace(
            { name: "Beta Workspace", slug: Slug.make("beta-ws"), workspaceId: wsBeta },
            {
              commandId: "seed-ssr-beta",
              consistency: "strong",
              headers: { cookie: "session=bob" },
            },
          );

          // Render Alpha (Alice) and Beta (Bob) CONCURRENTLY via HtmlServer.renderToHtml
          const renderMemberPage = (ws: WorkspaceId, cookie: string) =>
            HtmlServer.renderToHtml(
              Component.provide(MembersSettingsPage, Layer.merge(accessOnlyUI(ws), Query.layer())),
              { locale: "en", workspaceId: ws },
              { budget: "500 millis" },
            ).pipe(
              Effect.provide(
                Layer.mergeAll(
                  Query.layer(),
                  Layer.succeed(
                    HttpServerRequest.HttpServerRequest,
                    HttpServerRequest.fromWeb(
                      new Request(`http://127.0.0.1:3001/${ws}/settings/members`, {
                        headers: { cookie },
                      }),
                    ),
                  ),
                ),
              ),
            );

          // Also render a non-workspace route (/create) to verify NO peal-workspace header is sent
          const renderNonWorkspace = HtmlServer.renderToHtml(
            Component.provide(CreateWorkspaceComponent, accessOnlyUI(null)),
            { autoOpen: true, defaultName: "", locale: "en" },
          ).pipe(
            Effect.provide(
              Layer.mergeAll(
                Query.layer(),
                Router.static({ routes: AppRoute, url: "/create" }),
                Layer.succeed(
                  HttpServerRequest.HttpServerRequest,
                  HttpServerRequest.fromWeb(
                    new Request("http://127.0.0.1:3001/create", {
                      headers: { cookie: "session=alice" },
                    }),
                  ),
                ),
              ),
            ),
          );

          const [alphaHtml, betaHtml] = yield* Effect.all(
            [
              renderMemberPage(wsAlpha, "session=alice"),
              renderMemberPage(wsBeta, "session=bob"),
              renderNonWorkspace,
            ],
            { concurrency: "unbounded" },
          );

          // Alpha render saw Alice's cookie + wsAlpha, NEVER Beta/Bob
          assert.include(alphaHtml.html, aliceId);
          assert.notInclude(alphaHtml.html, bobId);

          // Beta render saw Bob's cookie + wsBeta, NEVER Alpha/Alice
          assert.include(betaHtml.html, bobId);
          assert.notInclude(betaHtml.html, aliceId);

          // Verify Alice's calls never carried wsBeta and Bob's never carried wsAlpha
          const aliceWorkspaces = seenHeaders
            .filter((h) => h.cookie === "session=alice" && h.workspace !== undefined)
            .map((h) => h.workspace);
          const bobWorkspaces = seenHeaders
            .filter((h) => h.cookie === "session=bob" && h.workspace !== undefined)
            .map((h) => h.workspace);

          assert.strictEqual(aliceWorkspaces.length > 0, true);
          assert.strictEqual(bobWorkspaces.length > 0, true);
          assert.strictEqual(
            aliceWorkspaces.every((w) => w === wsAlpha),
            true,
          );
          assert.strictEqual(
            bobWorkspaces.every((w) => w === wsBeta),
            true,
          );
        }).pipe(Effect.provide(AccessClientLayer));
      }),
  );

  // -------------------------------------------------------------------------
  // 6b. Workspace-switch cache isolation via keyed Component.provide
  // -------------------------------------------------------------------------

  it.live(
    "tears down and rebuilds isolated CommandHeaders and Query.Cache when switching workspaces",
    () =>
      Effect.gen(function* () {
        const headersPerCall: Array<string | undefined> = [];

        const AccessClientLayer = hostAccessInMemory((headers) => {
          const ws = headers[workspaceHeader];

          headersPerCall.push(ws);

          return Effect.succeed(
            ws === undefined
              ? person(ownerId, sessionCred)
              : member(ws, allOwnerPerms, ownerId, sessionCred),
          );
        });

        const SwitchMsg = UiSchema.TaggedEnum({
          SwitchedTo: { workspaceId: Schema.String },
        });

        const ScopedGeneral = Component.provide(GeneralSettingsPage, {
          key: (props) => props.workspaceId,
          layer: (wsId) => Layer.merge(accessOnlyUI(wsId), Query.layer()),
        });

        const ScopedMembers = Component.provide(MembersSettingsPage, {
          key: (props) => props.workspaceId,
          layer: (wsId) => Layer.merge(accessOnlyUI(wsId), Query.layer()),
        });

        const WorkspaceSwitcher = Html.component({
          message: SwitchMsg,
          model: Schema.Struct({ workspaceId: Schema.String }),
          name: "WorkspaceSwitcherTest",
          props: Schema.Struct({ initialWorkspaceId: Schema.String }),
        }).make({
          init: ($) => ({ workspaceId: $.props.initialWorkspaceId }),
          update: {
            SwitchedTo: ($, { workspaceId }) => $.evolve({ workspaceId }),
          },
          view: (h, model) =>
            h.div.children(
              h.button
                .attr("type", "button")
                .on("click", SwitchMsg.SwitchedTo({ workspaceId: wsBeta }))
                .children("Switch to Beta"),
              ScopedMembers(h, {
                key: `members-${model.workspaceId}`,
                props: { locale: "en", workspaceId: model.workspaceId },
              }),
              ScopedGeneral(h, {
                key: `general-${model.workspaceId}`,
                props: {
                  locale: "en",
                  workspaceId: model.workspaceId,
                  workspaceName: model.workspaceId,
                },
              }),
            ),
        });

        yield* Effect.gen(function* () {
          const client = yield* AccessApi.Client;

          yield* client.CreateWorkspace(
            { name: "Alpha", slug: Slug.make("switch-alpha"), workspaceId: wsAlpha },
            { commandId: "seed-switch-alpha" },
          );
          yield* client.CreateWorkspace(
            { name: "Beta", slug: Slug.make("switch-beta"), workspaceId: wsBeta },
            { commandId: "seed-switch-beta" },
          );

          headersPerCall.length = 0;

          const play = yield* HtmlPlay.make(WorkspaceSwitcher, {
            initialWorkspaceId: wsAlpha,
          });

          yield* play.expect(Locator.text(ownerId)).toExist();
          assert.include(headersPerCall, wsAlpha);
          assert.notInclude(headersPerCall, wsBeta);

          yield* play.click(HtmlLocator.role("button", { name: "Switch to Beta" }));
          yield* play.expect(Locator.text(ownerId)).toExist();

          assert.include(headersPerCall, wsBeta);
        }).pipe(Effect.provide(Layer.merge(TestHost.layer(), AccessClientLayer)));
      }),
  );

  // -------------------------------------------------------------------------
  // 7. Schema.Redacted secret safety (MessageLog + SSR state serialization)
  // -------------------------------------------------------------------------

  it.effect(
    "never leaks passwords or confirmation tokens into MessageLog or serialized SSR state",
    () =>
      Effect.gen(function* () {
        const logged: Array<string> = [];
        const syntheticPassword = "synthetic-password-never-leak-999";

        const play = yield* HtmlPlay.make(LoginPage, {
          initialError: null,
          locale: "en",
          next: null,
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              TestHost.layer(),
              AuthCommandsLayer.pipe(
                Layer.provide(
                  Layer.mergeAll(
                    AuthService.testLayer(),
                    BrowserStorage.memoryLayer,
                    FetchHttpClient.layer,
                  ),
                ),
              ),
              Layer.succeed(MessageLog.MessageLog, {
                enabled: true,
                record: (entry) => {
                  try {
                    logged.push(JSON.stringify(entry));
                  } catch {
                    // Redacted values refuse serialization
                  }
                },
              }),
            ),
          ),
        );

        const tr = createTranslator("en");

        yield* play.type(HtmlLocator.label(tr.t("Auth.email")), "ada@peal.social");
        yield* play.type(HtmlLocator.label(tr.t("Auth.password")), syntheticPassword);

        // No logged message may contain the plaintext password
        assert.strictEqual(
          logged.some((line) => line.includes(syntheticPassword)),
          false,
        );

        // Serialized SSR state for ConfirmEmailPage with Schema.Redacted token must omit the secret
        const syntheticToken = "synthetic-confirm-token-888";

        const rendered = yield* HtmlServer.renderToHtml(
          ConfirmEmailPage,
          {
            email: null,
            locale: "en",
            next: null,
            token: Redacted.make(syntheticToken),
          },
          { includeProps: true },
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              Query.layer(),
              Router.static({ routes: AppRoute, url: "/confirm-email" }),
              AuthConfirmEmailCommand.layer.pipe(Layer.provide(AuthService.ssrLayer)),
            ),
          ),
        );

        const serialized = HtmlServer.serializeState(rendered.state);

        assert.notInclude(serialized, syntheticToken);
      }),
  );

  // -------------------------------------------------------------------------
  // 8. Staff Audit Log (StaffApi Domain RPC + $.loadMore)
  // -------------------------------------------------------------------------

  it.live(
    "loads page 1 (30 rows) then page 2 (remaining 5 rows) via $.loadMore on StaffAuditPage",
    () =>
      Effect.gen(function* () {
        const backend = Domain.InMemory;
        const staffId = UserId.make("user_staff_synthetic");
        const sharedStaffIndex = memoryStaffIndex();

        const hosted = Layer.mergeAll(
          AuditLogs.layer(
            AuditLogsHandlers.pipe(
              Layer.provide(Layer.mergeAll(memoryEntryIndex(), sharedStaffIndex)),
            ),
          ).pipe(Layer.provide(backend)),
          Layer.succeed(Session, (effect) =>
            Effect.provideService(effect, CurrentActor, staff(staffId)),
          ),
        );

        const StaffAuditClientLayer = AuditLogsStaffApi.layerClientInProcess.pipe(
          Layer.provide(hosted),
        );

        const baseTime = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-03T12:00:00Z"));
        const seededRows = Array.from({ length: 35 }, (_, idx) => {
          const i = idx + 1;
          const pad = String(i).padStart(2, "0");

          return {
            action: `staff.action${pad}`,
            day: CalendarDay.make("2026-12-03"),
            id: `staff-book:${pad}`,
            occurredAt: DateTime.makeUnsafe(baseTime + i * 1000),
            reason: StaffReason.make(`Synthetic reason ${pad}`),
            refusal: null,
            requestId: null,
            result: "success" as const,
            staffId,
            surface: "rpc" as const,
            targets: [{ id: wsAlpha, type: "workspace" as const }],
          };
        });

        const uiLayer = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          sharedStaffIndex,
          AuditLogsStaffUI.layer.pipe(
            Layer.provide(Layer.merge(StaffAuditClientLayer, commandHeadersFor(null))),
          ),
        );

        yield* Effect.gen(function* () {
          const index = yield* StaffIndex;

          yield* index.insert(seededRows);

          const play = yield* HtmlPlay.make(StaffAuditPage, { locale: "en" });

          // Page 1 has 30 entries (35 down to 06), entry 05 is on page 2
          yield* play.expect(Locator.text("staff.action35")).toExist();
          yield* play.expect(Locator.text("staff.action06")).toExist();
          yield* play.expect(Locator.text("staff.action05")).toHaveCount(0);

          const tr = createTranslator("en");

          yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.List.loadMore") }));

          yield* play.expect(Locator.text("staff.action05")).toExist();
          yield* play.expect(Locator.text("staff.action01")).toExist();
        }).pipe(Effect.provide(uiLayer));
      }),
  );

  // -------------------------------------------------------------------------
  // 9. Staff Legal mandatory employee monitoring notice (Code du travail L1222-4)
  // -------------------------------------------------------------------------

  it.effect("always displays the mandatory employee monitoring notice on StaffLegalPage", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const mockRequests = LegalStaffUI.Requests.toLayer(
        Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] })),
      );
      const mockStanding = LegalStaffUI.Standing.toLayer(
        Effect.succeed(() => Effect.succeed({ staffId: "user_staff_synthetic" })),
      );
      const mockAnswer = LegalStaffUI.AnswerRequest.toLayer(
        Effect.succeed(() =>
          Effect.succeed({
            commandId: "cmd-legal",
            commits: [],
            receipt: { stream: "legal", version: 1 },
            reply: {
              answeredAt: DateTime.makeUnsafe("2026-12-03T12:00:00Z"),
              readableUntil: DateTime.makeUnsafe("2026-12-04T12:00:00Z"),
            },
          }),
        ),
      );

      const play = yield* HtmlPlay.make(StaffLegalPage, { locale: "en" }).pipe(
        Effect.provide(
          Layer.mergeAll(
            TestHost.layer(),
            Query.layer(),
            mockRequests,
            mockStanding,
            mockAnswer,
            ShowToastCommand.toLayer(Effect.succeed(() => Effect.void)),
          ),
        ),
      );

      yield* play.expect(Locator.text(tr.t("Staff.legal.recordedTitle"))).toExist();
      yield* play
        .expect(Locator.text(tr.t("Staff.legal.recorded", { years: retention.requests.years })))
        .toExist();
    }),
  );

  // -------------------------------------------------------------------------
  // 10. Workspace Security Settings (AccessUI.Members + RequireTwoStep)
  // -------------------------------------------------------------------------

  it.live("toggles RequireTwoStep on SecuritySettingsPage against real Access model", () =>
    Effect.gen(function* () {
      const clientLayer = hostAccessInMemory((headers) => {
        const ws = headers[workspaceHeader];

        return Effect.succeed(
          ws === undefined
            ? person(ownerId, sessionCred)
            : member(ws, allOwnerPerms, ownerId, sessionCred),
        );
      });

      const uiLayer = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        AccessUI.layer.pipe(Layer.provide(Layer.merge(clientLayer, commandHeadersFor(wsAlpha)))),
        ShowToastCommand.toLayer(Effect.succeed(() => Effect.void)),
      );

      yield* Effect.gen(function* () {
        const access = yield* AccessApi.Client;

        yield* access.CreateWorkspace(
          { name: "Alpha Studio", slug: Slug.make("alpha-sec"), workspaceId: wsAlpha },
          { commandId: "seed-ws-sec", consistency: "strong" },
        );

        const play = yield* HtmlPlay.make(SecuritySettingsPage, {
          locale: "en",
          workspaceId: wsAlpha,
        });

        yield* play.expect(HtmlLocator.role("button", { name: "Optional (require)" })).toExist();

        yield* play.click(HtmlLocator.role("button", { name: "Optional (require)" }));

        yield* play.expect(HtmlLocator.role("button", { name: "Required (turn off)" })).toExist();
      }).pipe(Effect.provide(Layer.merge(uiLayer, clientLayer)));
    }),
  );

  // -------------------------------------------------------------------------
  // 11. OAuth Workspace Picker (real AccessUI.Workspaces)
  // -------------------------------------------------------------------------

  it.live("lists real user workspaces on OAuthWorkspacePage", () =>
    Effect.gen(function* () {
      const clientLayer = hostAccessInMemory(() => Effect.succeed(person(ownerId, sessionCred)));

      const uiLayer = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        AccessUI.layer.pipe(Layer.provide(Layer.merge(clientLayer, commandHeadersFor(null)))),
        AuthOAuthContinueCommand.layer.pipe(
          Layer.provide(Layer.merge(AuthService.testLayer(), FetchHttpClient.layer)),
        ),
      );

      yield* Effect.gen(function* () {
        const access = yield* AccessApi.Client;

        yield* access.CreateWorkspace(
          { name: "Alpha Studio", slug: Slug.make("alpha-oauth"), workspaceId: wsAlpha },
          { commandId: "seed-oauth-1", consistency: "strong" },
        );
        yield* access.CreateWorkspace(
          { name: "Beta Studio", slug: Slug.make("beta-oauth"), workspaceId: wsBeta },
          { commandId: "seed-oauth-2", consistency: "strong" },
        );

        const play = yield* HtmlPlay.make(OAuthWorkspacePage, {
          locale: "en",
          signedIn: true,
        });

        yield* play.expect(Locator.text("Alpha Studio")).toExist();
        yield* play.expect(Locator.text("Beta Studio")).toExist();
      }).pipe(Effect.provide(Layer.merge(uiLayer, clientLayer)));
    }),
  );

  // -------------------------------------------------------------------------
  // 12. Regression: nested workspace Layer.fresh overrides root commandHeadersFor(null)
  // -------------------------------------------------------------------------

  it.live(
    "sends peal-workspace from nested Layer.fresh workspace boundary even when root memoized commandHeadersFor(null)",
    () =>
      Effect.gen(function* () {
        const seenWorkspaces: Array<string | undefined> = [];

        const clientLayer = hostAccessInMemory((headers) => {
          const ws = headers[workspaceHeader];

          seenWorkspaces.push(ws);

          return Effect.succeed(
            ws === undefined
              ? person(ownerId, sessionCred)
              : member(ws, allOwnerPerms, ownerId, sessionCred),
          );
        });

        // Root layer pre-builds AccessUI.layer with commandHeadersFor(null), matching BrowserDomainLayer
        const rootLayer = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          clientLayer,
          AccessUI.layer.pipe(Layer.provide(Layer.merge(clientLayer, commandHeadersFor(null)))),
          ShowToastCommand.toLayer(Effect.succeed(() => Effect.void)),
        );

        const ScopedSecurity = Component.provide(SecuritySettingsPage, {
          key: (props) => props.workspaceId,
          layer: (wsId) =>
            Layer.fresh(
              Layer.merge(
                AccessUI.layer.pipe(Layer.provide(commandHeadersFor(wsId))),
                Query.layer(),
              ),
            ),
        });

        yield* Effect.gen(function* () {
          const access = yield* AccessApi.Client;

          yield* access.CreateWorkspace(
            { name: "Alpha Fresh", slug: Slug.make("alpha-fresh"), workspaceId: wsAlpha },
            { commandId: "seed-ws-fresh", consistency: "strong" },
          );

          seenWorkspaces.length = 0;

          const play = yield* HtmlPlay.make(ScopedSecurity, {
            locale: "en",
            workspaceId: wsAlpha,
          });

          yield* play.expect(HtmlLocator.role("button", { name: "Optional (require)" })).toExist();
          assert.include(seenWorkspaces, wsAlpha);
        }).pipe(Effect.provide(rootLayer));
      }),
  );
});
