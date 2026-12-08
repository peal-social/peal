import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Stream } from "effect";
import { Query } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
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
import {
  AuditLogsStaffUI,
  BillingStaffUI,
  LegalStaffUI,
  PublishingStaffUI,
  ShortLinksStaffUI,
} from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import {
  StaffHealthQuery,
  StaffRateLimitsQuery,
  StaffUserDetailQuery,
  StaffUsersQuery,
} from "#api/staff-queries.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { StaffBillingAccountsPage } from "#pages/staff/billing.ts";
import { StaffLegalPage } from "#pages/staff/legal.ts";
import { StaffAuditPage, StaffRateLimitsPage, StaffSystemPage } from "#pages/staff/operations.ts";
import { StaffShortLinksPage, StaffUsersPage } from "#pages/staff/workspaces.ts";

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
          Effect.provide(
            Layer.mergeAll(
              TestHost.layer(),
              Query.layer(),
              fixedSuffix,
              mockRequests,
              mockStanding,
              mockAnswer,
              noopToast,
            ),
          ),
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
        Effect.provide(
          Layer.mergeAll(
            TestHost.layer(),
            Query.layer(),
            fixedSuffix,
            mockRequests,
            mockStanding,
            mockAnswer,
            noopToast,
          ),
        ),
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
          Effect.provide(
            Layer.mergeAll(
              TestHost.layer(),
              Query.layer(),
              mockOversight,
              mockDisable,
              mockEnable,
              noopToast,
            ),
          ),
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
          Effect.provide(
            Layer.mergeAll(TestHost.layer(), Query.layer(), mockUsers, mockDetail, noopToast),
          ),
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
          Effect.provide(Layer.mergeAll(TestHost.layer(), Query.layer(), mockHealth, mockDue)),
        );

        yield* play.expect(Locator.text(tr.t("Staff.errors.notStaff"))).toExist();
        yield* play.expect(HtmlLocator.role("link", { name: tr.t("UserMenu.signIn") })).toExist();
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
        }).pipe(Effect.provide(Layer.mergeAll(TestHost.layer(), Query.layer(), mockAudit)));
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
          Effect.provide(Layer.mergeAll(TestHost.layer(), Query.layer(), mockLimits, noopToast)),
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
        const mockSettle = BillingStaffUI.SettleCreditProblem.toLayer(
          Effect.succeed(() =>
            Effect.fail({
              _tag: "Unknown" as const,
              commandId: "cmd-settle-1",
            }),
          ),
        );

        const billingPlay = yield* HtmlPlay.make(StaffBillingAccountsPage, { locale: "en" }).pipe(
          Effect.provide(
            Layer.mergeAll(
              TestHost.layer(),
              Query.layer(),
              mockProblems,
              mockOversight,
              mockRequire,
              mockRestore,
              mockSettle,
              noopToast,
            ),
          ),
        );

        yield* billingPlay.expect(Locator.text(tr.t("Staff.errors.notStaff"))).toExist();
      }),
  );
});
