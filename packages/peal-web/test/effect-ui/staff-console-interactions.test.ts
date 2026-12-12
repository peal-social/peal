import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Query, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { NotOfficer } from "peal-domain-legal/NotOfficer.rejection";
import { InvalidPeriod } from "peal-domain-legal/Request/AnswerRequest.command";
import { retention } from "peal-domain-legal/Retention";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ShortCode } from "peal-domain-short-links/Link/Link.id";
import { LinkNotFound } from "peal-domain-short-links/Link/LinkNotFound.rejection";
import { DeliveryId } from "peal-domain-webhooks/Delivery/Delivery.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import {
  AccessStaffUI,
  AuditLogsStaffUI,
  BillingStaffUI,
  LegalStaffUI,
  PublishingStaffUI,
  ShortLinksStaffUI,
  WebhooksStaffUI,
} from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import {
  StaffHealthQuery,
  StaffRateLimitsQuery,
  StaffUserDetailQuery,
  StaffUsersQuery,
} from "#api/staff-queries.ts";
import { ShowToastCommand, SignOutCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { StaffBillingAccountsPage, StaffContractRequestsPage } from "#pages/staff/billing.ts";
import { StaffLegalPage } from "#pages/staff/legal.ts";
import { StaffAuditPage, StaffRateLimitsPage, StaffSystemPage } from "#pages/staff/operations.ts";
import { staffShell } from "#pages/staff/shell.ts";
import {
  StaffShortLinksPage,
  StaffUsersPage,
  StaffWorkspacesPage,
} from "#pages/staff/workspaces.ts";

const noopToast = ShowToastCommand.toLayer(Effect.succeed(() => Effect.void));
const fixedSuffix = Layer.succeed(NewEntitySuffix, Effect.succeed("0000000000000001"));

describe("Staff Console wiring — errors, paging, refusals, and staff routes", () => {
  it.effect(
    "classifies StaffLegalPage refusals (InvalidPeriod / Unknown + commandId retry) while preserving L1222-4 notice",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const sentCommandIds: Array<string | undefined> = [];
        let attempt = 0;

        const mockRequests = LegalStaffUI.Requests.toLayer(
          Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] })),
        );
        const mockStanding = LegalStaffUI.Standing.toLayer(
          Effect.succeed(() => Effect.succeed({ staffId: "user_officer_synthetic" })),
        );
        const mockAnswer = LegalStaffUI.AnswerRequest.toLayer(
          Effect.succeed((args) => {
            sentCommandIds.push(args.commandId);
            attempt += 1;

            if (attempt === 1) {
              return Effect.fail({
                _tag: "Rejected" as const,
                commandId: "cmd-legal-1",
                rejection: InvalidPeriod.make(),
              });
            }

            if (attempt === 2) {
              return Effect.fail({
                _tag: "Unknown" as const,
                commandId: "cmd-legal-retry-42",
              });
            }

            return Effect.succeed({
              commandId: args.commandId ?? "cmd-legal-retry-42",
              commits: [],
              receipt: { stream: "legal", version: 1 },
              reply: {
                answeredAt: DateTime.makeUnsafe("2026-12-03T12:00:00Z"),
                readableUntil: DateTime.makeUnsafe("2026-12-04T12:00:00Z"),
              },
            });
          }),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(StaffLegalPage, { locale: "en" });

          // Mandatory Code du travail L1222-4 disclosure must remain visible
          yield* play.expect(Locator.text(tr.t("Staff.legal.recordedTitle"))).toExist();
          yield* play
            .expect(Locator.text(tr.t("Staff.legal.recorded", { years: retention.requests.years })))
            .toExist();

          // Fill form and toggle "connections" to verify period inputs render
          yield* play.type(HtmlLocator.label("Authority"), "Tribunal Judiciaire");
          yield* play.type(HtmlLocator.label("Reference"), "REQ-2026-001");
          yield* play.type(HtmlLocator.label("Legal basis"), "Art. 60-1 CPP");
          yield* play.type(HtmlLocator.label("Identifier"), "synthetic@example.invalid");
          yield* play.click(HtmlLocator.role("button", { name: "connections" }));
          yield* play.expect(HtmlLocator.label(tr.t("Staff.legal.form.since"))).toExist();

          // First submission fails with InvalidPeriod -> localized Staff.errors.invalidPeriod
          yield* play.click(HtmlLocator.role("button", { name: "Record & answer request" }));
          yield* play.expect(Locator.text(tr.t("Staff.errors.invalidPeriod"))).toExist();

          // Second submission fails with Unknown -> shows Retry button preserving exact commandId
          yield* play.click(HtmlLocator.role("button", { name: "Record & answer request" }));
          yield* play.expect(Locator.text(tr.t("Refusals.unknown"))).toExist();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(sentCommandIds).toEqual([undefined, undefined, "cmd-legal-retry-42"]);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Query.layer(),
            fixedSuffix,
            mockRequests,
            mockStanding,
            mockAnswer,
            noopToast,
          ]),
        );
      }),
  );

  it.effect("shows NotOfficer wording on StaffLegalPage when standing read is denied", () =>
    Effect.gen(function* () {
      const tr = createTranslator("fr");
      const mockRequests = LegalStaffUI.Requests.toLayer(
        Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] })),
      );
      const mockStanding = LegalStaffUI.Standing.toLayer(
        Effect.succeed(() =>
          Effect.fail({
            _tag: "Rejected" as const,
            rejection: NotOfficer.make(),
          }),
        ),
      );
      const mockAnswer = LegalStaffUI.AnswerRequest.toLayer(
        Effect.succeed(() =>
          Effect.fail({
            _tag: "Rejected" as const,
            commandId: "cmd-not-officer",
            rejection: NotOfficer.make(),
          }),
        ),
      );

      const play = yield* HtmlPlay.make(StaffLegalPage, { locale: "fr" }).pipe(
        Effect.provide([
          TestHost.layer(),
          Query.layer(),
          fixedSuffix,
          mockRequests,
          mockStanding,
          mockAnswer,
          noopToast,
        ]),
      );

      yield* play.expect(Locator.text(tr.t("Staff.errors.notOfficer"))).toExist();
      yield* play.expect(Locator.text(tr.t("Staff.legal.recordedTitle"))).toExist();
    }),
  );

  it.effect(
    "classifies LinkNotFound via Staff.errors.linkGone on StaffShortLinksPage after extracting code from pasted URL",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const code = ShortCode.make("abc1234");

        const mockOversight = ShortLinksStaffUI.Oversight.toLayer(
          Effect.succeed(() =>
            Stream.succeed({
              cursor: 1,
              state: Option.some({
                _tag: "Known" as const,
                createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                destination: "https://example.invalid/post",
                disabledAt: null,
                lastSwitch: null,
                part: 0,
                postId: PostId.make("pst_synthetic_1"),
                socialAccountId: SocialAccountId.make("sa_synthetic_1"),
                targetId: PostTargetId.make("pt_synthetic_1"),
                workspaceId: WorkspaceId.make("ws_synthetic_1"),
              }),
            }),
          ),
        );
        const mockDisable = ShortLinksStaffUI.DisableLink.toLayer(
          Effect.succeed(() =>
            Effect.fail({
              _tag: "Rejected" as const,
              commandId: "cmd-link-1",
              rejection: LinkNotFound.make({ code }),
            }),
          ),
        );
        const mockEnable = ShortLinksStaffUI.EnableLink.toLayer(
          Effect.succeed(() =>
            Effect.fail({
              _tag: "Rejected" as const,
              commandId: "cmd-link-2",
              rejection: StaffOnly.make(),
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(StaffShortLinksPage, {
            initialCode: null,
            locale: "en",
          });

          yield* play.type(
            HtmlLocator.label("Short code or URL"),
            "https://peal.social/s/abc1234?utm_source=test",
          );
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Staff.search.submit") }));
          yield* play.expect(Locator.text("https://example.invalid/post")).toExist();

          yield* play.type(HtmlLocator.label("Reason"), "Abuse report #42");
          yield* play.click(HtmlLocator.role("button", { name: "Disable link" }));
          yield* play.expect(Locator.text(tr.t("Staff.errors.linkGone"))).toExist();
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Query.layer(),
            mockOversight,
            mockDisable,
            mockEnable,
            noopToast,
          ]),
        );
      }),
  );

  it.effect(
    "paginates StaffUsersPage with queryOf/offsetOfCursor/nextPageHref, shows disclosures, and inspects account details",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const seenCalls: Array<{ readonly offset?: number; readonly query: string }> = [];

        const mockUsers = StaffUsersQuery.toLayer(
          Effect.succeed((args) => {
            seenCalls.push(args);

            if ((args.offset ?? 0) === 30) {
              return Effect.succeed({
                items: [
                  {
                    banned: false,
                    createdAt: "2026-12-01T00:00:00Z",
                    email: "alice.page2@example.invalid",
                    emailVerified: true,
                    name: "Alice Synthetic",
                    role: null,
                    userId: "usr_alice_page2",
                  },
                ],
                nextOffset: 60,
              });
            }

            if ((args.offset ?? 0) === 60) {
              return Effect.succeed({
                items: [
                  {
                    banned: false,
                    createdAt: "2026-11-01T00:00:00Z",
                    email: "bob.page3@example.invalid",
                    emailVerified: false,
                    name: "Bob Synthetic",
                    role: null,
                    userId: "usr_bob_page3",
                  },
                ],
                nextOffset: null,
              });
            }

            return Effect.succeed({
              items: [
                {
                  banned: false,
                  createdAt: "2026-12-03T00:00:00Z",
                  email: "first@example.invalid",
                  emailVerified: true,
                  name: "First Synthetic",
                  role: null,
                  userId: "usr_first",
                },
              ],
              nextOffset: 30,
            });
          }),
        );

        const mockDetail = StaffUserDetailQuery.toLayer(
          Effect.succeed(({ userId }) =>
            Effect.succeed({
              banExpiresAt: null,
              banReason: null,
              banned: false,
              createdAt: "2026-12-01T00:00:00Z",
              email: "alice.page2@example.invalid",
              emailVerified: true,
              name: "Alice Synthetic",
              openSessions: 2,
              role: null,
              signInMethods: ["password"],
              twoStepEnabled: true,
              userId,
              workspaces: [
                {
                  name: "Northstar Studio",
                  role: "owner",
                  slug: "northstar-studio",
                  workspaceId: "ws_northstar_synthetic",
                },
              ],
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(StaffUsersPage, {
            initialAfter: "30",
            initialQuery: "  alice  ",
            locale: "en",
          });

          // Sanitized query + parsed offset from initialAfter
          expect(seenCalls[0]).toEqual({ offset: 30, query: "alice" });
          yield* play.expect(Locator.text("alice.page2@example.invalid")).toExist();

          // Mandatory audit/impersonation disclosures remain visible
          yield* play
            .expect(Locator.text(tr.t("Staff.accountActions.impersonate.description")))
            .toExist();
          yield* play.expect(Locator.text(tr.t("Staff.accountActions.ban.description"))).toExist();

          // Inspect user opens StaffUserDetailPanel
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Staff.workspaces.open") }));
          yield* play.expect(Locator.text("Northstar Studio (owner)")).toExist();

          // Advance to next page via Staff.users.more button
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Staff.users.more") }));
          yield* play.expect(Locator.text("bob.page3@example.invalid")).toExist();
          expect(seenCalls[1]).toEqual({ offset: 60, query: "alice" });

          // Reset back to first page
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Staff.search.clear") }));
          yield* play.expect(Locator.text("first@example.invalid")).toExist();
        }).pipe(
          Effect.provide([TestHost.layer(), Query.layer(), mockUsers, mockDetail, noopToast]),
        );
      }),
  );

  it.effect(
    "renders localized Staff.errors.notStaff + Sign-in link when StaffSystemPage health query fails",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");

        const mockHealth = StaffHealthQuery.toLayer(
          Effect.succeed(() =>
            Effect.fail({
              _tag: "StaffHttpError" as const,
              errorKey: "notStaff" as const,
              message: "Could not load server health. (403)",
              status: 403,
              tag: "StaffOnly",
            }),
          ),
        );
        const mockDue = PublishingStaffUI.Due.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              checkedAt: DateTime.makeUnsafe("2026-12-03T12:00:00Z"),
              overdue: { posts: [], total: 0 },
              soon: { posts: [], total: 0 },
            }),
          ),
        );

        const play = yield* HtmlPlay.make(StaffSystemPage, { locale: "en" }).pipe(
          Effect.provide([TestHost.layer(), Query.layer(), mockHealth, mockDue]),
        );

        yield* play.expect(Locator.text(tr.t("Staff.errors.notStaff"))).toExist();
        yield* play.expect(HtmlLocator.role("link", { name: tr.t("UserMenu.signIn") })).toExist();
        yield* play.expect(HtmlLocator.role("button", { name: tr.t("Staff.refresh") })).toExist();

        const fr = createTranslator("fr");
        const frPlay = yield* HtmlPlay.make(StaffSystemPage, { locale: "fr" }).pipe(
          Effect.provide([TestHost.layer(), Query.layer(), mockHealth, mockDue]),
        );

        yield* frPlay.expect(HtmlLocator.role("button", { name: fr.t("Staff.refresh") })).toExist();
      }),
  );

  it.effect(
    "sanitizes StaffAuditPage initial filters via queryOf and surfaces loadMore failure with Staff.errors wording",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const seenInputs: Array<{ readonly staffId?: string; readonly targetId?: string }> = [];

        const mockAudit = AuditLogsStaffUI.StaffEntries.toLayer(
          Effect.succeed(({ input }, cursor) => {
            seenInputs.push(input);

            if (Option.isSome(cursor)) {
              return Effect.fail({
                _tag: "Rejected" as const,
                rejection: StaffOnly.make(),
              });
            }

            return Effect.succeed({
              cursor: "cur_page_2",
              entries: [
                {
                  action: "accountsStaff.ban",
                  day: "2026-12-03",
                  id: "aud_1",
                  occurredAt: DateTime.makeUnsafe("2026-12-03T12:00:00Z"),
                  reason: "Synthetic reason",
                  refusal: null,
                  requestId: null,
                  result: "success" as const,
                  staffId: UserId.make("usr_staff_1"),
                  surface: "rpc" as const,
                  targets: [],
                },
              ],
            });
          }),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(StaffAuditPage, {
            initialStaffId: "  usr_staff_1  ",
            initialTargetId: "  ws_target_1 ",
            locale: "en",
          });

          expect(seenInputs[0]).toEqual({ staffId: "usr_staff_1", targetId: "ws_target_1" });
          yield* play.expect(Locator.text(tr.t("Staff.audit.description"))).toExist();
          yield* play
            .expect(HtmlLocator.role("link", { name: tr.t("Staff.audit.older") }))
            .toExist();

          // Trigger loadMore failure -> Staff.errors.notStaff + Sign-in action
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.List.loadMore") }));
          yield* play.expect(Locator.text(tr.t("Staff.errors.notStaff"))).toExist();
          yield* play.expect(HtmlLocator.role("link", { name: tr.t("UserMenu.signIn") })).toExist();
        }).pipe(Effect.provide([TestHost.layer(), Query.layer(), mockAudit]));
      }),
  );

  it.effect(
    "renders localized Staff.errors.twoStepRequired on StaffRateLimitsPage and Staff.errors.notStaff on StaffBillingAccountsPage",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");

        const mockLimits = StaffRateLimitsQuery.toLayer(
          Effect.succeed(() =>
            Effect.fail({
              _tag: "StaffHttpError" as const,
              errorKey: "twoStepRequired" as const,
              message: "Could not load rate limits. (403)",
              status: 403,
              tag: "SecondStepRequired",
            }),
          ),
        );

        const ratePlay = yield* HtmlPlay.make(StaffRateLimitsPage, { locale: "en" }).pipe(
          Effect.provide([TestHost.layer(), Query.layer(), mockLimits, noopToast]),
        );

        yield* ratePlay.expect(Locator.text(tr.t("Staff.errors.twoStepRequired"))).toExist();
        yield* ratePlay.expect(Locator.text(tr.t("Staff.actionReason.hint"))).toExist();

        const mockProblems = BillingStaffUI.CreditProblems.toLayer(
          Effect.succeed(() =>
            Stream.fail({
              _tag: "Rejected" as const,
              rejection: StaffOnly.make(),
            }),
          ),
        );
        const mockOverrides = BillingStaffUI.LimitOverrides.toLayer(
          Effect.succeed(() =>
            Stream.fail({
              _tag: "Rejected" as const,
              rejection: StaffOnly.make(),
            }),
          ),
        );
        const mockOversight = BillingStaffUI.Oversight.toLayer(
          Effect.succeed(() =>
            Stream.succeed({
              cursor: 0,
              state: Option.none(),
            }),
          ),
        );
        const mockRequire = BillingStaffUI.RequirePaymentMethod.toLayer(
          Effect.succeed(() =>
            Effect.fail({
              _tag: "Unknown" as const,
              commandId: "cmd-req-1",
            }),
          ),
        );
        const mockRestore = BillingStaffUI.RestoreFreeTier.toLayer(
          Effect.succeed(() =>
            Effect.fail({
              _tag: "Unknown" as const,
              commandId: "cmd-res-1",
            }),
          ),
        );
        const mockGrantOverride = BillingStaffUI.GrantLimitOverride.toLayer(
          Effect.succeed(() =>
            Effect.fail({
              _tag: "Unknown" as const,
              commandId: "cmd-grant-ovr-1",
            }),
          ),
        );
        const mockRevokeOverride = BillingStaffUI.RevokeLimitOverride.toLayer(
          Effect.succeed(() =>
            Effect.fail({
              _tag: "Unknown" as const,
              commandId: "cmd-revoke-ovr-1",
            }),
          ),
        );
        const mockSettle = BillingStaffUI.SettleCreditProblem.toLayer(
          Effect.succeed(() =>
            Effect.fail({
              _tag: "Unknown" as const,
              commandId: "cmd-settle-1",
            }),
          ),
        );

        const billingPlay = yield* HtmlPlay.make(StaffBillingAccountsPage, { locale: "en" }).pipe(
          Effect.provide([
            TestHost.layer(),
            Query.layer(),
            mockProblems,
            mockOverrides,
            mockOversight,
            mockRequire,
            mockRestore,
            mockGrantOverride,
            mockRevokeOverride,
            mockSettle,
            noopToast,
          ]),
        );

        yield* billingPlay.expect(Locator.text(tr.t("Staff.errors.notStaff"))).toExist();
      }),
  );

  it.effect(
    "looks up a workspace on StaffWorkspacesPage, lists webhooks, and preserves commandId on Unknown GrantPartner retry",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const wsId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");
        const grantCalls: Array<{ readonly commandId: string | undefined; readonly name: string }> =
          [];
        let attempts = 0;

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          noopToast,
          AccessStaffUI.Oversight.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                _tag: "Active" as const,
                invitations: 0,
                members: { [UserId.make("user_owner_synthetic")]: "owner" as const },
                name: "Maple Studio",
                slug: Slug.make("maple-studio"),
                twoStepRequired: true,
                workspaceId: wsId,
              }),
            ),
          ),
          WebhooksStaffUI.Oversight.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  endpoints: {
                    wh_0001: {
                      createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                      endpointId: EndpointId.make("wh_0001"),
                      eventTypes: 1,
                      host: "hooks.example.invalid",
                      socialAccounts: 1,
                      status: { _tag: "Enabled" as const },
                      updatedAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                    },
                  },
                }),
              }),
            ),
          ),
          WebhooksStaffUI.Deliveries.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                cursor: null,
                entries: [
                  {
                    attempts: [],
                    createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                    deliveryId: DeliveryId.make("del_0001"),
                    endpointId: EndpointId.make("wh_0001"),
                    eventId: EventId.make("evt_0001"),
                    nextAttemptAt: null,
                    reason: null,
                    resourceId: "post_0001",
                    run: 1,
                    status: "succeeded" as const,
                    type: "post.published" as const,
                    workspaceId: wsId,
                  },
                ],
              }),
            ),
          ),
          AccessStaffUI.GrantPartner.toLayer(
            Effect.succeed((args) => {
              grantCalls.push({ commandId: args.commandId, name: args.input.name });
              attempts += 1;

              if (attempts === 1) {
                return Effect.fail({
                  _tag: "Unknown" as const,
                  commandId: "cmd-staff-grant-88",
                });
              }

              return Effect.succeed({
                commandId: args.commandId ?? "cmd-staff-grant-88",
                commits: [],
                receipt: { stream: "access", version: 2 },
                reply: undefined,
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(StaffWorkspacesPage, {
            initialWorkspaceId: wsId,
            locale: "en",
          });

          yield* play.expect(Locator.text("Maple Studio")).toExist();
          yield* play.expect(Locator.text("hooks.example.invalid")).toExist();
          yield* play.expect(Locator.text("del_0001")).toExist();

          yield* play.type(HtmlLocator.label("Grant partner account"), "Maple Partner");
          yield* play.click(HtmlLocator.role("button", { name: "Grant partner" }));
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(grantCalls).toEqual([
            { commandId: undefined, name: "Maple Partner" },
            { commandId: "cmd-staff-grant-88", name: "Maple Partner" },
          ]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "requires a staff reason on StaffContractRequestsPage and preserves commandId on Unknown CloseRequest retry",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const closeCalls: Array<{
          readonly commandId: string | undefined;
          readonly reason: string;
        }> = [];
        let attempts = 0;

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          noopToast,
          BillingStaffUI.OpenRequests.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  requests: {
                    req_000000000000000000000000000001: {
                      channel: "form" as const,
                      customerId: null,
                      desiredAt: null,
                      kind: "cancellation" as const,
                      receivedAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                      sender: null,
                      until: null,
                      waiting: "staff" as const,
                      why: null,
                    },
                  },
                }),
              }),
            ),
          ),
          BillingStaffUI.ApplyRequest.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                commandId: "cmd-apply-unused",
                commits: [],
                receipt: { stream: "billing", version: 1 },
                reply: undefined,
              }),
            ),
          ),
          BillingStaffUI.CloseRequest.toLayer(
            Effect.succeed((args) => {
              closeCalls.push({ commandId: args.commandId, reason: args.input.reason });
              attempts += 1;

              if (attempts === 1) {
                return Effect.fail({
                  _tag: "Unknown" as const,
                  commandId: "cmd-close-contract-99",
                });
              }

              return Effect.succeed({
                commandId: args.commandId ?? "cmd-close-contract-99",
                commits: [],
                receipt: { stream: "billing", version: 2 },
                reply: undefined,
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(StaffContractRequestsPage, { locale: "en" });

          yield* play
            .expect(Locator.text("cancellation · req_000000000000000000000000000001"))
            .toExist();

          // Closing without a staff reason is refused client-side before sending the command.
          yield* play.click(HtmlLocator.role("button", { name: "Close" }));
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          expect(closeCalls).toEqual([]);

          yield* play.type(HtmlLocator.label("Staff reason"), "Duplicate submission");
          yield* play.click(HtmlLocator.role("button", { name: "Close" }));
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(closeCalls).toEqual([
            { commandId: undefined, reason: "Duplicate submission" },
            { commandId: "cmd-close-contract-99", reason: "Duplicate submission" },
          ]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lists active limit overrides on StaffBillingAccountsPage, inspects an overridden customer, and preserves commandId on RevokeLimitOverride retry",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const wsId = WorkspaceId.make("ws_synthetic_override_01");
        const revokeCalls: Array<{
          readonly commandId: string | undefined;
          readonly reason: string;
        }> = [];
        let attempts = 0;

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          noopToast,
          BillingStaffUI.CreditProblems.toLayer(
            Effect.succeed(() =>
              Stream.succeed({ cursor: 1, state: Option.some({ problems: {} }) }),
            ),
          ),
          BillingStaffUI.LimitOverrides.toLayer(
            Effect.succeed(() =>
              Stream.succeed({
                cursor: 1,
                state: Option.some({
                  overrides: {
                    [wsId]: {
                      at: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                      by: "staff_synthetic_1",
                      reason: "Community partner",
                    },
                  },
                }),
              }),
            ),
          ),
          BillingStaffUI.Oversight.toLayer(
            Effect.succeed(() =>
              Stream.succeed({
                cursor: 1,
                state: Option.some({
                  atProvider: false,
                  freeTier: true,
                  lastFreeTierChange: null,
                  lastLimitOverrideChange: {
                    at: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                    by: "staff_synthetic_1",
                    limitOverride: true,
                    reason: "Community partner",
                  },
                  limitOverride: true,
                  opened: true,
                  paid: false,
                  places: 5,
                  plan: "free" as const,
                  standing: "free" as const,
                  subscriptions: {},
                  workspaces: [wsId],
                }),
              }),
            ),
          ),
          BillingStaffUI.RequirePaymentMethod.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                commandId: "cmd-req-unused",
                commits: [],
                receipt: { stream: "billing", version: 1 },
                reply: { freeTier: false },
              }),
            ),
          ),
          BillingStaffUI.RestoreFreeTier.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                commandId: "cmd-res-unused",
                commits: [],
                receipt: { stream: "billing", version: 1 },
                reply: { freeTier: true },
              }),
            ),
          ),
          BillingStaffUI.GrantLimitOverride.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                commandId: "cmd-grant-unused",
                commits: [],
                receipt: { stream: "billing", version: 1 },
                reply: { limitOverride: true },
              }),
            ),
          ),
          BillingStaffUI.RevokeLimitOverride.toLayer(
            Effect.succeed((args) => {
              revokeCalls.push({ commandId: args.commandId, reason: args.input.reason });
              attempts += 1;

              if (attempts === 1) {
                return Effect.fail({
                  _tag: "Unknown" as const,
                  commandId: "cmd-revoke-ovr-77",
                });
              }

              return Effect.succeed({
                commandId: args.commandId ?? "cmd-revoke-ovr-77",
                commits: [],
                receipt: { stream: "billing", version: 2 },
                reply: { limitOverride: false },
              });
            }),
          ),
          BillingStaffUI.SettleCreditProblem.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                commandId: "cmd-settle-unused",
                commits: [],
                receipt: { stream: "billing", version: 1 },
                reply: { settled: true },
              }),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(StaffBillingAccountsPage, { locale: "en" });

          yield* play.expect(Locator.text("Active limit overrides")).toExist();
          yield* play.expect(Locator.text(wsId)).toExist();
          yield* play.click(HtmlLocator.role("button", { name: "Inspect" }));
          yield* play.expect(Locator.text("Limit override on")).toExist();
          yield* play
            .expect(HtmlLocator.role("button", { name: "Require payment method" }))
            .toHaveAttribute("data-size", "default");
          yield* play
            .expect(HtmlLocator.role("button", { name: "Revoke limit override" }))
            .toHaveAttribute("data-size", "default");

          yield* play.type(HtmlLocator.label("Reason"), "Override ended");
          yield* play.click(HtmlLocator.role("button", { name: "Revoke limit override" }));
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(revokeCalls).toEqual([
            { commandId: undefined, reason: "Override ended" },
            { commandId: "cmd-revoke-ovr-77", reason: "Override ended" },
          ]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );
  it.effect(
    "asks for a staff reason before banning, then bans the row's account with the reason typed in its labelled field",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const originalFetch = globalThis.fetch;
        const originalLocation = globalThis.location;
        const sent: Array<{
          readonly body: unknown;
          readonly method: string;
          readonly url: string;
        }> = [];

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            Object.defineProperty(globalThis, "location", {
              configurable: true,
              value: { origin: "http://app.test" },
            });
            globalThis.fetch = (async (input, init) => {
              const url =
                typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
              const text = await new Response(init?.body ?? null).text();

              sent.push({
                body: text === "" ? null : JSON.parse(text),
                method: init?.method ?? "GET",
                url,
              });

              return Response.json({});
            }) as typeof fetch;
          }),
          () =>
            Effect.sync(() => {
              globalThis.fetch = originalFetch;
              Object.defineProperty(globalThis, "location", {
                configurable: true,
                value: originalLocation,
              });
            }),
        );

        const mockUsers = StaffUsersQuery.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              items: [
                {
                  banned: false,
                  createdAt: "2026-12-03T00:00:00Z",
                  email: "first@example.invalid",
                  emailVerified: true,
                  name: "First Synthetic",
                  role: null,
                  userId: "usr_first",
                },
              ],
              nextOffset: null,
            }),
          ),
        );
        const mockDetail = StaffUserDetailQuery.toLayer(
          Effect.succeed(() => Effect.die("no account is opened in this case")),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(StaffUsersPage, { initialQuery: "", locale: "en" });
          const ban = HtmlLocator.role("button", { name: tr.t("Staff.accountActions.ban.open") });

          yield* play.expect(Locator.text("first@example.invalid")).toExist();

          // No reason: nothing is sent, and the page says why.
          yield* play.click(ban);
          yield* play
            .expect(Locator.text("Provide a staff reason before acting on an account."))
            .toExist();
          expect(sent).toEqual([]);

          yield* play.type(
            HtmlLocator.label("Staff reason (required for actions)"),
            "Abuse report 42",
          );
          yield* play.click(ban);
          yield* play
            .expect(Locator.text("Provide a staff reason before acting on an account."))
            .toBeAbsent();

          expect(sent).toEqual([
            {
              body: { expiresAt: null, reason: "Abuse report 42" },
              method: "POST",
              url: "http://app.test/api/staff/users/usr_first/ban",
            },
          ]);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Query.layer(),
            FetchHttpClient.layer,
            mockUsers,
            mockDetail,
            noopToast,
          ]),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "settles a credit problem with the reason and refund ID typed in their labelled fields",
    () =>
      Effect.gen(function* () {
        const settled: Array<{
          readonly key: string;
          readonly reason: string;
          readonly refundId: string | null;
        }> = [];

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          noopToast,
          BillingStaffUI.CreditProblems.toLayer(
            Effect.succeed(() =>
              Stream.succeed({
                cursor: 1,
                state: Option.some({
                  problems: {
                    cp_synthetic_01: {
                      amount: 1200,
                      code: null,
                      currency: "eur",
                      kind: "refundFailed" as const,
                      recordedAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                      reference: "re_synthetic_01",
                    },
                  },
                }),
              }),
            ),
          ),
          BillingStaffUI.LimitOverrides.toLayer(
            Effect.succeed(() =>
              Stream.succeed({ cursor: 1, state: Option.some({ overrides: {} }) }),
            ),
          ),
          // No account is opened and no customer action is taken in this case.
          BillingStaffUI.Oversight.toLayer(Effect.succeed(() => Stream.die("not opened"))),
          BillingStaffUI.RequirePaymentMethod.toLayer(Effect.succeed(() => Effect.die("not sent"))),
          BillingStaffUI.RestoreFreeTier.toLayer(Effect.succeed(() => Effect.die("not sent"))),
          BillingStaffUI.GrantLimitOverride.toLayer(Effect.succeed(() => Effect.die("not sent"))),
          BillingStaffUI.RevokeLimitOverride.toLayer(Effect.succeed(() => Effect.die("not sent"))),
          BillingStaffUI.SettleCreditProblem.toLayer(
            Effect.succeed((args) => {
              settled.push({
                key: args.input.key,
                reason: args.input.reason,
                refundId: args.input.refundId,
              });

              return Effect.succeed({
                commandId: "cmd-settle-01",
                commits: [],
                receipt: { stream: "billing", version: 1 },
                reply: { settled: true },
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(StaffBillingAccountsPage, { locale: "en" });

          yield* play.expect(Locator.text("cp_synthetic_01")).toExist();
          yield* play.type(HtmlLocator.label("Settlement reason"), "Paid back by bank transfer");
          yield* play.type(HtmlLocator.label("Refund ID (optional)"), "  re_manual_77  ");
          yield* play.click(HtmlLocator.role("button", { name: "Settle" }));

          expect(settled).toEqual([
            {
              key: "cp_synthetic_01",
              reason: "Paid back by bank transfer",
              refundId: "re_manual_77",
            },
          ]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect("StaffLegalPage picks subject kind via uiSelect and submits workspace subject", () =>
    Effect.gen(function* () {
      const subjects: Array<unknown> = [];

      const layers = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        fixedSuffix,
        noopToast,
        LegalStaffUI.Requests.toLayer(
          Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] })),
        ),
        LegalStaffUI.Standing.toLayer(
          Effect.succeed(() => Effect.succeed({ staffId: "user_officer_synthetic" })),
        ),
        LegalStaffUI.AnswerRequest.toLayer(
          Effect.succeed((args) => {
            subjects.push(args.input.subject);

            return Effect.succeed({
              commandId: "cmd-legal-select-01",
              commits: [],
              receipt: { stream: "legal", version: 1 },
              reply: {
                answeredAt: DateTime.makeUnsafe("2026-12-03T12:00:00Z"),
                readableUntil: DateTime.makeUnsafe("2026-12-04T12:00:00Z"),
              },
            });
          }),
        ),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(StaffLegalPage, { locale: "en" });

        const kindTrigger = HtmlLocator.role("combobox", { name: "Subject kind" });
        yield* play.expect(kindTrigger).toHaveText(/Email/u);
        yield* play.click(kindTrigger);
        yield* play.click(HtmlLocator.role("option", { name: "Workspace ID" }));
        yield* play.expect(kindTrigger).toHaveText(/Workspace ID/u);

        yield* play.type(HtmlLocator.label("Authority"), "Paris Tribunal");
        yield* play.type(HtmlLocator.label("Reference"), "REQ-2026-42");
        yield* play.type(HtmlLocator.label("Legal basis"), "Art. 60-1 CPP");
        yield* play.type(HtmlLocator.label("Identifier"), "ws_1f7abae8d4fc420e99c99744895f3b10");
        yield* play.click(HtmlLocator.role("button", { name: "Record & answer request" }));

        expect(subjects).toEqual([
          { workspaceId: WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10") },
        ]);
      }).pipe(Effect.provide(layers));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "staffShell opens mobile drawer with localized close label, closes on backdrop/close button, nav follow, pathname change, and widening past 880px",
    () =>
      Effect.gen(function* () {
        let wideMatches = false;
        const listeners = new Set<(event: MediaQueryListEvent) => void>();
        const originalMatchMedia = globalThis.matchMedia;

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            Object.defineProperty(globalThis, "matchMedia", {
              configurable: true,
              value: (query: string) => ({
                addEventListener: (_type: string, fn: (event: MediaQueryListEvent) => void) => {
                  listeners.add(fn);
                },
                get matches() {
                  return wideMatches;
                },
                media: query,
                removeEventListener: (_type: string, fn: (event: MediaQueryListEvent) => void) => {
                  listeners.delete(fn);
                },
              }),
              writable: true,
            });
          }),
          () =>
            Effect.sync(() => {
              Object.defineProperty(globalThis, "matchMedia", {
                configurable: true,
                value: originalMatchMedia,
                writable: true,
              });
            }),
        );

        const trEn = createTranslator("en");
        const trFr = createTranslator("fr");
        const HostMsg = UiSchema.TaggedEnum({
          ChangedPathname: { pathname: Schema.String },
          SignOut: {},
        });
        const StaffShellHost = Html.component({
          message: HostMsg,
          model: Schema.Struct({ pathname: Schema.String }),
          name: "StaffShellHost",
          props: Schema.Struct({ locale: Schema.Literals(["en", "fr"]) }),
        }).make({
          init: () => ({ pathname: "/admin" }),
          update: {
            ChangedPathname: ($, { pathname }) => $.evolve({ pathname }),
            SignOut: ($) => $.model,
          },
          view: (h, model) => {
            const tr = createTranslator(h.props.locale);

            return h.div.children(
              h.button
                .attr("type", "button")
                .on("click", () => HostMsg.ChangedPathname({ pathname: "/admin/audit" }))
                .children("Simulate back-forward"),
              staffShell(
                h,
                {
                  locale: h.props.locale,
                  onSignOut: HostMsg.SignOut(),
                  pathname: model.pathname,
                  title: tr.t("Staff.nav.system"),
                  user: {
                    activeWorkspaceId: null,
                    email: "staff@example.invalid",
                    emailVerified: true,
                    id: "user_staff_synthetic",
                    impersonatedBy: null,
                    language: null,
                    name: "Robin Staff",
                    role: "admin",
                    twoFactorEnabled: false,
                  },
                },
                h.p.children("System body"),
              ),
            );
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(StaffShellHost, { locale: "en" });

          const menuBtn = HtmlLocator.role("button", { name: trEn.t("WorkspaceShell.openMenu") });
          const drawer = HtmlLocator.role("dialog", { name: trEn.t("Staff.nav.label") });

          // Closed by default; desktop permanent rail remains present in DOM.
          yield* play.expect(menuBtn).toExist();
          yield* play.expect(drawer).toBeAbsent();
          yield* play.expect(Locator.attr("data-slot", "workspace-rail")).toExist();

          // Open mobile drawer and verify navigation landmark and links render inside.
          yield* play.click(menuBtn);
          yield* play.expect(drawer).toExist();
          const drawerNav = Locator.inside(
            drawer,
            HtmlLocator.role("navigation", { name: trEn.t("Staff.nav.label") }),
          );
          yield* play.expect(drawerNav).toExist();
          yield* play
            .expect(Locator.inside(drawerNav, HtmlLocator.role("link", { name: "Accounts" })))
            .toExist();

          // Close button and backdrop tap dismiss cleanly (real-DOM Escape + focus restore are
          // verified in staff-console.e2e.ts because TestHost does not execute TrackDialog mounts).
          yield* play.click(
            Locator.inside(drawer, HtmlLocator.role("button", { name: trEn.t("Shortcuts.close") })),
          );
          yield* play.expect(drawer).toBeAbsent();

          yield* play.click(menuBtn);
          yield* play.expect(drawer).toExist();
          yield* play.click(Locator.attr("data-slot", "drawer-backdrop"));
          yield* play.expect(drawer).toBeAbsent();

          // Re-open and follow a navigation link -> drawer auto-closes.
          yield* play.click(menuBtn);
          yield* play.expect(drawer).toExist();
          yield* play.click(
            Locator.inside(drawerNav, HtmlLocator.role("link", { name: "Audit log" })),
          );
          yield* play.expect(drawer).toBeAbsent();

          // Re-open and change pathname (browser Back/Forward) -> drawer auto-closes.
          yield* play.click(menuBtn);
          yield* play.expect(drawer).toExist();
          yield* play.click(HtmlLocator.role("button", { name: "Simulate back-forward" }));
          yield* play.expect(drawer).toBeAbsent();

          // Re-open and widen viewport past 880px -> drawer auto-closes.
          yield* play.click(menuBtn);
          yield* play.expect(drawer).toExist();
          wideMatches = true;
          for (const listener of listeners) {
            listener({ matches: true, media: "(width > 880px)" } as MediaQueryListEvent);
          }
          yield* play.expect(drawer).toBeAbsent();
          wideMatches = false;

          // French locale wires localized close label ("Fermer") to uiDrawer.
          const playFr = yield* HtmlPlay.make(StaffShellHost, { locale: "fr" });
          const frMenu = HtmlLocator.role("button", { name: trFr.t("WorkspaceShell.openMenu") });
          const frDrawer = HtmlLocator.role("dialog", { name: trFr.t("Staff.nav.label") });

          yield* playFr.click(frMenu);
          yield* playFr.expect(frDrawer).toExist();
          yield* playFr
            .expect(
              Locator.inside(
                frDrawer,
                HtmlLocator.role("button", { name: trFr.t("Shortcuts.close") }),
              ),
            )
            .toExist();
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            SignOutCommand.toLayer(Effect.succeed(() => Effect.void)),
          ]),
        );
      }).pipe(Effect.scoped),
  );
});
