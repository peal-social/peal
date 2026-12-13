import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, TestMediaQueries } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { defaultEmail } from "peal-domain-notifications/Preferences/Email";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { App } from "../src/App.ts";
import { OfflineAuthCommandsLayer, VerifySessionCommand } from "../src/auth/commands.ts";
import { AppRoute } from "../src/routes.ts";
import { DESKTOP_SIDEBAR_QUERY } from "../src/shell/Navigation.ts";
import { OfflineConnectCommandsLayer } from "../src/sync/connect.ts";
import { makeWorkspaceRestCommandsLayer } from "../src/sync/rest.ts";
import { makeTestWorkspaceDomainsLayer } from "../src/sync/workspace-layers.ts";
import { PealToastViewport, ToastProvider, toastSuccess } from "../src/ui/toast.ts";

const wsId = Schema.decodeSync(WorkspaceId)("ws-settings");
const userId = Schema.decodeSync(UserId)("user-owner");
const teammateId = Schema.decodeSync(UserId)("user-teammate");

const requestUrlOf = (input: Parameters<typeof fetch>[0]): string => {
  if (Schema.is(Schema.String)(input)) return input;
  if (input instanceof URL) return input.href;
  return input.url;
};

interface MockApiKeyEntry {
  readonly name: string;
  readonly start: string;
  readonly permissions: ReadonlyArray<string>;
  readonly makerId: UserId;
  readonly createdAt: DateTime.Utc;
  readonly expiresAt: DateTime.Utc | null;
  readonly revokedAt: DateTime.Utc | null;
}

const makeSignedInAuthLayer = () =>
  Layer.mergeAll(
    OfflineAuthCommandsLayer,
    OfflineConnectCommandsLayer,
    VerifySessionCommand.toLayer(() =>
      Effect.succeed({
        _tag: "Authenticated" as const,
        user: {
          id: userId,
          email: "owner@example.com",
          name: "Owner",
          image: null,
          impersonatedBy: null,
        },
      }),
    ),
  );

describe("SettingsScreen live tabs (General, Members, API keys, Webhooks, Notifications, Billing)", () => {
  it.effect(
    "lazy-mounts per-tab streams, renames workspace, manages members, creates/revokes API keys, validates/creates/tests/deletes webhooks, toggles notifications, and renders localized billing",
    () =>
      Effect.gen(function* () {
        const when = DateTime.makeUnsafe("2026-12-10T10:00:00Z");
        let wsName = "North Studio";
        let workspacesCalls = 0;
        let invitedSubject: string | null = null;
        let invitedBox: string | null = null;
        let invitedId: string | null = null;
        let invitedRole: string | null = null;
        let changedRole: { readonly userId: UserId; readonly role: string } | null = null;
        let removedUserId: string | null = null;
        let revokedKeyId: string | null = null;
        let deletedWebhookId: string | null = null;
        let prefEveryPost = false;
        let sentTestEndpoint: string | null = null;
        let directoryRequests = 0;
        let keysReads = 0;
        let webhooksReads = 0;
        let notificationsReads = 0;
        let billingBilledReads = 0;
        let billingStandingReads = 0;
        const createdKeyRequests: Array<string> = [];
        const createdKeyPermissions: Array<ReadonlyArray<string>> = [];
        const createdWebhookRequests: Array<string> = [];

        const epId = EndpointId.make("ep-prod-1");
        const keysMap = new Map<string, MockApiKeyEntry>();

        const currentBelonging = (): Belonging => ({
          workspaceId: wsId,
          name: wsName,
          slug: Schema.decodeSync(Slug)("studio"),
          role: "owner",
          twoStepRequired: false,
        });

        const fetchImpl: typeof fetch = async (input, init) => {
          const url = requestUrlOf(input);
          const headers = new Headers(init?.headers);
          if (url === "/api/workspace/members") {
            directoryRequests += 1;
            return new Response(
              JSON.stringify({
                items: [
                  {
                    userId,
                    role: "owner",
                    name: "Alex Owner",
                    email: "owner@example.com",
                    twoFactor: true,
                  },
                  {
                    userId: teammateId,
                    role: "editor",
                    name: "Sam Editor",
                    email: "sam@example.com",
                    twoFactor: false,
                  },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url === "/api/keys") {
            createdKeyRequests.push(headers.get("peal-workspace") ?? "");
            const rawBody = Schema.is(Schema.String)(init?.body) ? init.body : "{}";
            const payload = JSON.parse(rawBody) as {
              readonly name?: string;
              readonly permissions?: ReadonlyArray<string>;
            };
            createdKeyPermissions.push(payload.permissions ?? []);
            keysMap.set("key_synthetic01", {
              name: payload.name ?? "CI Runner",
              start: "peal_live_abc",
              permissions: payload.permissions ?? [],
              makerId: userId,
              createdAt: when,
              expiresAt: null,
              revokedAt: null,
            });
            return new Response(
              JSON.stringify({
                keyId: "key_synthetic01",
                start: "peal_live_abc",
                key: "peal_live_abc_synthetic_secret_once",
              }),
              { status: 201, headers: { "content-type": "application/json" } },
            );
          }
          if (url === "/api/webhooks/endpoints") {
            createdWebhookRequests.push(headers.get("peal-workspace") ?? "");
            return new Response(
              JSON.stringify({
                endpoint: { endpointId: "ep-new-2" },
                secret: "whsec_synthetic_once_secret",
              }),
              { status: 201, headers: { "content-type": "application/json" } },
            );
          }
          return new Response(JSON.stringify({}), { status: 404 });
        };

        const domains = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => {
              workspacesCalls += 1;
              return Effect.succeed({ workspaces: [currentBelonging()] });
            },
            BySlug: () => Effect.succeed(currentBelonging()),
            Members: {
              snapshot: () =>
                Effect.succeed({
                  state: {
                    name: wsName,
                    slug: "studio",
                    members: {
                      [userId]: "owner",
                      ...(removedUserId === teammateId ? {} : { [teammateId]: "editor" }),
                    },
                    invitations: {},
                    twoStepRequired: false,
                  },
                  cursor: 1,
                }),
              watch: () => Stream.never,
            },
            PendingInvitations: () => Effect.succeed({ invitations: [] }),
            Keys: {
              snapshot: () => {
                keysReads += 1;
                return Effect.succeed({
                  state: { keys: Object.fromEntries(keysMap) },
                  cursor: keysReads,
                });
              },
              watch: () => Stream.never,
            },
            RenameWorkspace: (input: { readonly name: string }) => {
              wsName = input.name;
              return Effect.succeed({
                commandId: "cmd-rename",
                reply: { name: wsName },
                receipt: { stream: `Workspace/${wsId}`, version: 2 },
                commits: [{ stream: `Workspace/${wsId}`, version: 2 }],
              });
            },
            Invite: (input: {
              readonly invitationId: string;
              readonly invitee: { readonly subject: string; readonly box: string };
              readonly role: string;
            }) => {
              invitedId = input.invitationId;
              invitedSubject = input.invitee.subject;
              invitedBox = input.invitee.box;
              invitedRole = input.role;
              return Effect.succeed({
                commandId: "cmd-invite",
                reply: {
                  invitationId: input.invitationId,
                  expiresAt: DateTime.makeUnsafe("2099-01-01T00:00:00Z"),
                },
                receipt: { stream: `Workspace/${wsId}`, version: 3 },
                commits: [{ stream: `Workspace/${wsId}`, version: 3 }],
              });
            },
            ChangeRole: (input: { readonly userId: UserId; readonly role: string }) => {
              changedRole = input;
              return Effect.succeed({
                commandId: "cmd-change-role",
                reply: undefined,
                receipt: { stream: `Workspace/${wsId}`, version: 3 },
                commits: [{ stream: `Workspace/${wsId}`, version: 3 }],
              });
            },
            RemoveMember: (input: { readonly userId: UserId }) => {
              removedUserId = input.userId;
              return Effect.succeed({
                commandId: "cmd-remove-member",
                reply: undefined,
                receipt: { stream: `Workspace/${wsId}`, version: 4 },
                commits: [{ stream: `Workspace/${wsId}`, version: 4 }],
              });
            },
            RevokeKey: (input: { readonly keyId: string }) => {
              revokedKeyId = input.keyId;
              const existing = keysMap.get(input.keyId);
              if (existing !== undefined) {
                keysMap.set(input.keyId, { ...existing, revokedAt: when });
              }
              return Effect.succeed({
                commandId: "cmd-revoke-key",
                reply: undefined,
                receipt: { stream: `Key/${input.keyId}`, version: 2 },
                commits: [{ stream: `Key/${input.keyId}`, version: 2 }],
              });
            },
          },
          webhooksClient: {
            Endpoints: {
              snapshot: () => {
                webhooksReads += 1;
                return Effect.succeed({
                  state: {
                    endpoints:
                      deletedWebhookId === epId
                        ? {}
                        : {
                            [epId]: {
                              endpointId: epId,
                              url: "https://hooks.example.com/events",
                              description: "Primary sink",
                              eventTypes: ["post.published"],
                              socialAccountIds: [],
                              headerNames: [],
                              status: { _tag: "Enabled" },
                              createdAt: when,
                              updatedAt: when,
                            },
                          },
                  },
                  cursor: webhooksReads,
                });
              },
              watch: () => Stream.never,
            },
            SendTest: (input: { readonly endpointId: EndpointId }) => {
              sentTestEndpoint = input.endpointId;
              return Effect.succeed({
                commandId: "cmd-test-wh",
                reply: undefined,
                receipt: { stream: `Endpoint/${input.endpointId}`, version: 1 },
                commits: [{ stream: `Endpoint/${input.endpointId}`, version: 1 }],
              });
            },
            DeleteEndpoint: (input: { readonly endpointId: EndpointId }) => {
              deletedWebhookId = input.endpointId;
              return Effect.succeed({
                commandId: "cmd-delete-wh",
                reply: undefined,
                receipt: { stream: `Endpoint/${input.endpointId}`, version: 2 },
                commits: [{ stream: `Endpoint/${input.endpointId}`, version: 2 }],
              });
            },
          },
          notificationsClient: {
            Choices: {
              snapshot: () => {
                notificationsReads += 1;
                return Effect.succeed({
                  state: { email: defaultEmail, everyPost: prefEveryPost },
                  cursor: 1,
                });
              },
              watch: () => Stream.never,
            },
            ChoosePreferences: (input: { readonly everyPost?: boolean | undefined }) => {
              if (input.everyPost !== undefined) {
                prefEveryPost = input.everyPost;
              }
              return Effect.succeed({
                commandId: "cmd-prefs",
                reply: { email: defaultEmail, everyPost: prefEveryPost },
                receipt: { stream: `Preferences/${userId}`, version: 2 },
                commits: [{ stream: `Preferences/${userId}`, version: 2 }],
              });
            },
          },
          billingClient: {
            Prices: () =>
              Effect.succeed({
                _tag: "Metered" as const,
                card: {
                  meters: {
                    assistantRequests: {
                      included: 100,
                      includedWithout: 10,
                      price: { cents: 10, per: 100 },
                      spendCap: null,
                      confirmed: true,
                    },
                    assistantImages: {
                      included: 10,
                      includedWithout: 0,
                      price: { cents: 10, per: 10 },
                      spendCap: null,
                      confirmed: true,
                    },
                    outboundMessages: {
                      included: 100,
                      includedWithout: 0,
                      price: { cents: 10, per: 100 },
                      spendCap: null,
                      confirmed: true,
                    },
                    managedAds: {
                      included: 0,
                      includedWithout: 0,
                      price: { cents: 10, per: 100 },
                      spendCap: null,
                      confirmed: true,
                    },
                    automationRuns: {
                      included: 100,
                      includedWithout: 0,
                      price: { cents: 10, per: 100 },
                      spendCap: null,
                      confirmed: true,
                    },
                    xApi: {
                      included: 0,
                      includedWithout: 0,
                      price: { cents: 10, per: 100 },
                      spendCap: null,
                      confirmed: true,
                    },
                  },
                  freeSocialAccounts: 3,
                  socialAccountsUntilPaid: 3,
                  threshold: 1000,
                  storage: { withoutPaymentMethod: 1000, minimum: 1000, perSocialAccount: 1000 },
                  payingAssistantRequests: 100,
                  legacyPlans: {
                    starter: {
                      socialAccounts: 5,
                      members: 2,
                      scheduledPosts: 100,
                      assistantRequests: 50,
                      mediaStorage: 1000,
                    },
                    pro: {
                      socialAccounts: 25,
                      members: 10,
                      scheduledPosts: null,
                      assistantRequests: 500,
                      mediaStorage: 10000,
                    },
                    business: {
                      socialAccounts: 50,
                      members: 25,
                      scheduledPosts: null,
                      assistantRequests: 1000,
                      mediaStorage: 50000,
                    },
                    agency: {
                      socialAccounts: null,
                      members: null,
                      scheduledPosts: null,
                      assistantRequests: null,
                      mediaStorage: null,
                    },
                  },
                },
              }),
            Billed: {
              snapshot: () => {
                billingBilledReads += 1;
                return Effect.succeed({ state: { customerId: wsId }, cursor: 1 });
              },
              watch: () => Stream.never,
            },
            Standing: {
              snapshot: () => {
                billingStandingReads += 1;
                return Effect.succeed({
                  state: {
                    plan: "pro",
                    standing: "payAsYouGo",
                    freeTier: true,
                    paid: true,
                    spendCaps: { assistant: null, x: null },
                    subscriptions: {},
                    connected: 5,
                    workspaces: 2,
                  },
                  cursor: 1,
                });
              },
              watch: () => Stream.never,
            },
          },
          restCommandsLayer: makeWorkspaceRestCommandsLayer({ fetchImpl }),
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // 1. General tab: dedicated Settings shell hides workspace rail/sidebar and mounts ONLY General streams
          yield* play.expect(HtmlLocator.role("navigation", { name: "Settings" })).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("link", { name: "Back to app" })).toHaveCount(1);
          yield* play
            .expect(HtmlLocator.role("navigation", { name: "Main navigation" }))
            .toHaveCount(0);
          yield* play
            .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
            .toHaveCount(0);
          yield* play.expect(HtmlLocator.role("heading", { name: "General" })).toHaveCount(1);
          expect(directoryRequests).toBe(0);
          expect(keysReads).toBe(0);
          expect(webhooksReads).toBe(0);
          expect(notificationsReads).toBe(0);
          expect(billingBilledReads).toBe(0);
          expect(billingStandingReads).toBe(0);
          const beforeWsCalls = workspacesCalls;
          yield* play.type(HtmlLocator.label("Workspace name"), "South Studio");
          yield* play.click(HtmlLocator.role("button", { name: "Save name" }));
          yield* play.expect(Locator.text("Changes saved.")).toHaveCount(1);
          expect(wsName).toBe("South Studio");
          // WorkspaceUpdated invalidated AccessUI.Workspaces so switcher refreshes
          expect(workspacesCalls).toBeGreaterThan(beforeWsCalls);

          // 1b. Settings search finds Preferences via "appea" -> Light/Dark theme picker + Customize sidebar dialog
          const searchInput = HtmlLocator.role("searchbox", { name: "Search settings…" });
          yield* play.type(searchInput, "appea");
          yield* play.click(HtmlLocator.role("button", { name: /Preferences/u }));
          yield* play.expect(HtmlLocator.role("heading", { name: "Preferences" })).toHaveCount(1);
          yield* play.expect(searchInput).toHaveValue("");
          const lightBtn = HtmlLocator.role("button", { name: "Light" });
          const darkBtn = HtmlLocator.role("button", { name: "Dark" });
          yield* play.click(lightBtn);
          yield* play.expect(lightBtn).toHaveAttribute("aria-pressed", "true");
          yield* play.expect(darkBtn).toHaveAttribute("aria-pressed", "false");
          yield* play.click(darkBtn);
          yield* play.expect(darkBtn).toHaveAttribute("aria-pressed", "true");
          yield* play.expect(lightBtn).toHaveAttribute("aria-pressed", "false");
          yield* play.click(HtmlLocator.role("button", { name: "Customize…" }));
          yield* play
            .expect(HtmlLocator.role("dialog", { name: "Customize sidebar" }))
            .toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Done" }));
          yield* play
            .expect(HtmlLocator.role("dialog", { name: "Customize sidebar" }))
            .toHaveCount(0);
          expect(directoryRequests).toBe(0);

          // 2. Members tab: directory loads lazily, custom #ui/select updates invite & member roles, Invite sends inv_-prefixed id, 2-step member removal works
          yield* play.click(HtmlLocator.role("tab", { name: "Members" }));
          expect(directoryRequests).toBe(1);
          expect(keysReads).toBe(0);
          yield* play.expect(Locator.text("Alex Owner")).toHaveCount(1);
          yield* play.expect(Locator.text("2FA on")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("combobox", { name: "Role" }));
          yield* play.click(HtmlLocator.role("option", { name: "Admin" }));
          yield* play.type(HtmlLocator.label("Email address"), "teammate@example.com");
          yield* play.click(HtmlLocator.role("button", { name: "Send invite" }));
          expect(invitedId).toMatch(/^inv_/u);
          expect(invitedSubject).toBe(`invitation.${invitedId}`);
          expect(invitedBox).toContain("teammate@example.com");
          expect(invitedRole).toBe("admin");
          yield* play.click(HtmlLocator.role("combobox", { name: "Role Sam Editor" }));
          yield* play.click(HtmlLocator.role("option", { name: "Contributor" }));
          expect(changedRole).toEqual({
            workspaceId: wsId,
            userId: teammateId,
            role: "contributor",
          });
          const secondRemove = Locator.make("second Remove", (root) =>
            Locator.all(root, HtmlLocator.role("button", { name: "Remove" })).slice(1, 2),
          );
          yield* play.click(secondRemove);
          yield* play.click(HtmlLocator.role("button", { name: "Confirm remove" }));
          expect(removedUserId).toBe(teammateId);

          // 3. API keys tab: creates key with valid domain permission constants, reveals once, revokes cleanly
          yield* play.click(HtmlLocator.role("tab", { name: "API keys" }));
          yield* play.type(HtmlLocator.label("Key name"), "CI Runner");
          yield* play.click(HtmlLocator.role("button", { name: "Create key" }));
          expect(createdKeyRequests).toEqual([wsId]);
          expect(createdKeyPermissions[0]).toContain("social-accounts:read");
          expect(createdKeyPermissions[0]).not.toContain("socialAccount:read");
          yield* play.expect(Locator.text("peal_live_abc_synthetic_secret_once")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Revoke" }));
          yield* play.click(HtmlLocator.role("button", { name: "Confirm revoke" }));
          expect(revokedKeyId).toBe("key_synthetic01");

          // 4. Webhooks tab: rejects bare "https://", sends test, creates endpoint, and deletes endpoint
          yield* play.click(HtmlLocator.role("tab", { name: "Webhooks" }));
          yield* play.expect(Locator.text("peal_live_abc_synthetic_secret_once")).toHaveCount(0);
          yield* play.type(HtmlLocator.label("Endpoint URL"), "https://");
          yield* play.click(HtmlLocator.role("button", { name: "Create endpoint" }));
          yield* play
            .expect(
              Locator.inside(
                HtmlLocator.role("alertdialog"),
                Locator.text("Enter a valid reachable HTTPS endpoint URL."),
              ),
            )
            .toHaveCount(1);
          expect(createdWebhookRequests).toEqual([]);

          yield* play.click(HtmlLocator.role("button", { name: "Send test" }));
          expect(sentTestEndpoint).toBe(epId);
          yield* play.type(HtmlLocator.label("Endpoint URL"), "https://hooks.example.com/new");
          yield* play.click(HtmlLocator.role("button", { name: "Create endpoint" }));
          expect(createdWebhookRequests).toEqual([wsId]);
          yield* play.expect(Locator.text("whsec_synthetic_once_secret")).toHaveCount(1);

          yield* play.click(HtmlLocator.role("button", { name: "Delete" }));
          yield* play.click(HtmlLocator.role("button", { name: "Confirm delete" }));
          expect(deletedWebhookId).toBe(epId);

          // 5. Notifications tab: toggles everyPost preference
          yield* play.click(HtmlLocator.role("tab", { name: "Notifications" }));
          yield* play.click(
            HtmlLocator.role("switch", {
              name: "Receive notices for every workspace post (not only your own)",
            }),
          );
          expect(prefEveryPost).toBe(true);

          // 6. Billing tab: shows localized plan & standing labels (not raw internal enum strings)
          yield* play.click(HtmlLocator.role("tab", { name: "Billing" }));
          yield* play.expect(Locator.text("Pro")).toHaveCount(1);
          yield* play.expect(Locator.text("Pay as you go")).toHaveCount(1);
          yield* play.expect(Locator.text("5")).toHaveCount(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/settings" }),
            makeSignedInAuthLayer(),
            domains,
          ]),
        );
      }),
  );

  it.effect(
    "handles MissingPermission on Keys and SecondStepRequired on POST /api/webhooks/endpoints cleanly",
    () =>
      Effect.gen(function* () {
        const studio: Belonging = {
          workspaceId: wsId,
          name: "North Studio",
          slug: Schema.decodeSync(Slug)("studio"),
          role: "editor",
          twoStepRequired: true,
        };

        const fetchImpl: typeof fetch = async (input) => {
          const url = requestUrlOf(input);
          if (url === "/api/webhooks/endpoints") {
            return new Response(
              JSON.stringify({
                _tag: "Forbidden",
                reason: "secondStepRequired",
                code: "forbidden",
              }),
              { status: 403, headers: { "content-type": "application/json" } },
            );
          }
          return new Response(JSON.stringify({}), { status: 404 });
        };

        const domains = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
            Keys: {
              snapshot: () => Effect.fail(MissingPermission.make({ permission: "apiKey:read" })),
              watch: () => Stream.never,
            },
          },
          restCommandsLayer: makeWorkspaceRestCommandsLayer({ fetchImpl }),
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play.expect(HtmlLocator.role("heading", { name: "General" })).toHaveCount(1);

          // Keys tab renders clear permission notice and hides creation form
          yield* play.click(HtmlLocator.role("tab", { name: "API keys" }));
          yield* play
            .expect(Locator.text("You don't have permission to change this setting."))
            .toHaveCount(1);
          yield* play.expect(HtmlLocator.role("button", { name: "Create key" })).toHaveCount(0);

          // Webhooks tab translates Forbidden + reason:"secondStepRequired" into a high-priority 2FA toast (not generic permission error)
          yield* play.click(HtmlLocator.role("tab", { name: "Webhooks" }));
          yield* play.type(HtmlLocator.label("Endpoint URL"), "https://hooks.example.com/2fa");
          yield* play.click(HtmlLocator.role("button", { name: "Create endpoint" }));
          yield* play
            .expect(
              Locator.inside(
                HtmlLocator.role("alertdialog"),
                Locator.text("Additional verification is required to complete this action."),
              ),
            )
            .toHaveCount(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/settings" }),
            makeSignedInAuthLayer(),
            domains,
          ]),
        );
      }),
  );

  it.effect(
    "deep-links ?view=preferences with zero domain reads, supports multi-word search/focus/skip-link, clears search on external URL sync, and flips tab orientation across viewport breakpoints",
    () =>
      Effect.gen(function* () {
        let membersReads = 0;
        let keysReads = 0;
        let webhooksReads = 0;
        let notificationsReads = 0;
        let billingBilledReads = 0;

        const studio: Belonging = {
          workspaceId: wsId,
          name: "North Studio",
          slug: Schema.decodeSync(Slug)("studio"),
          role: "owner",
          twoStepRequired: false,
        };

        const domains = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
            Members: {
              snapshot: () => {
                membersReads += 1;
                return Effect.succeed({
                  state: {
                    name: studio.name,
                    slug: "studio",
                    members: { [userId]: "owner" },
                    invitations: {},
                    twoStepRequired: false,
                  },
                  cursor: 1,
                });
              },
              watch: () => Stream.never,
            },
            Keys: {
              snapshot: () => {
                keysReads += 1;
                return Effect.succeed({ state: { keys: {} }, cursor: 1 });
              },
              watch: () => Stream.never,
            },
          },
          webhooksClient: {
            Endpoints: {
              snapshot: () => {
                webhooksReads += 1;
                return Effect.succeed({ state: { endpoints: {} }, cursor: 1 });
              },
              watch: () => Stream.never,
            },
          },
          notificationsClient: {
            Choices: {
              snapshot: () => {
                notificationsReads += 1;
                return Effect.succeed({
                  state: { email: defaultEmail, everyPost: false },
                  cursor: 1,
                });
              },
              watch: () => Stream.never,
            },
          },
          billingClient: {
            Billed: {
              snapshot: () => {
                billingBilledReads += 1;
                return Effect.succeed({ state: { customerId: wsId }, cursor: 1 });
              },
              watch: () => Stream.never,
            },
          },
        });

        yield* Effect.gen(function* () {
          yield* TestMediaQueries.set(DESKTOP_SIDEBAR_QUERY, true);
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // 1. Direct deep-link ?view=preferences mounts zero domain streams (including AccessUI.Members)
          yield* play.expect(HtmlLocator.role("heading", { name: "Preferences" })).toHaveCount(1);
          expect(membersReads).toBe(0);
          expect(keysReads).toBe(0);
          expect(webhooksReads).toBe(0);
          expect(notificationsReads).toBe(0);
          expect(billingBilledReads).toBe(0);

          // 2. "View shortcuts" opens the Keyboard shortcuts dialog cleanly
          yield* play.click(HtmlLocator.role("button", { name: "View shortcuts" }));
          yield* play
            .expect(HtmlLocator.role("dialog", { name: "Keyboard shortcuts" }))
            .toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Close" }));
          yield* play
            .expect(HtmlLocator.role("dialog", { name: "Keyboard shortcuts" }))
            .toHaveCount(0);

          // 3. "Skip to content" focuses <main> and <nav aria-label="Settings"> sits outside <main>
          yield* play
            .expect(
              Locator.inside(
                HtmlLocator.role("main"),
                HtmlLocator.role("navigation", { name: "Settings" }),
              ),
            )
            .toHaveCount(0);
          yield* play.click(HtmlLocator.role("link", { name: "Skip to content" }));
          yield* play.expect(HtmlLocator.role("main")).toBeFocused();

          // 4. Desktop vs narrow viewport toggles tablist orientation (vertical <-> horizontal)
          const tablist = HtmlLocator.role("tablist", { name: "Settings" });
          yield* play.expect(tablist).toHaveAttributes({
            "aria-orientation": "vertical",
            "data-orientation": "vertical",
          });
          yield* TestMediaQueries.set(DESKTOP_SIDEBAR_QUERY, false);
          yield* TestHost.settle;
          yield* play.expect(tablist).toHaveAttribute("data-orientation", "horizontal");
          yield* TestMediaQueries.set(DESKTOP_SIDEBAR_QUERY, true);
          yield* TestHost.settle;
          yield* play.expect(tablist).toHaveAttributes({
            "aria-orientation": "vertical",
            "data-orientation": "vertical",
          });

          // 5. Switch to General, verify empty/whitespace Enter does NOT jump back to Preferences
          yield* play.click(HtmlLocator.role("tab", { name: "General" }));
          yield* play.expect(HtmlLocator.role("heading", { name: "General" })).toHaveCount(1);
          expect(membersReads).toBe(1);

          const searchInput = HtmlLocator.role("searchbox", { name: "Search settings…" });
          const searchForm = Locator.inside(
            HtmlLocator.role("navigation", { name: "Settings" }),
            Locator.tag("form"),
          );
          yield* play.fire(searchForm, "submit");
          yield* play.expect(HtmlLocator.role("heading", { name: "General" })).toHaveCount(1);

          // Whitespace-only input reveals Clear search, ignores Enter submit, and clears on Escape
          yield* play.type(searchInput, "   ");
          yield* play.expect(HtmlLocator.role("button", { name: "Clear search" })).toHaveCount(1);
          yield* play.fire(searchForm, "submit");
          yield* play.expect(HtmlLocator.role("heading", { name: "General" })).toHaveCount(1);
          yield* play.keydown(searchInput, "Escape");
          yield* play.expect(searchInput).toHaveValue("");
          yield* play.expect(searchInput).toBeFocused();

          // 6. Unmatched query announces live status; clicking Clear search restores focus to searchbox
          yield* play.type(searchInput, "zzzznotfound");
          yield* play
            .expect(
              Locator.inside(
                HtmlLocator.role("navigation", { name: "Settings" }),
                HtmlLocator.role("status"),
              ),
            )
            .toHaveText("No matching settings.");
          yield* play.click(HtmlLocator.role("button", { name: "Clear search" }));
          yield* play.expect(searchInput).toHaveValue("");
          yield* play.expect(searchInput).toBeFocused();

          // 7. Multi-word query ("dark theme") matches Preferences; Enter submits, clears search, and focuses <main>
          yield* play.type(searchInput, "dark theme");
          yield* play
            .expect(HtmlLocator.role("region", { name: "Matching settings" }))
            .toHaveCount(1);
          yield* play.expect(HtmlLocator.role("button", { name: /Preferences/u })).toHaveCount(1);
          yield* play.fire(searchForm, "submit");
          yield* play.expect(HtmlLocator.role("heading", { name: "Preferences" })).toHaveCount(1);
          yield* play.expect(searchInput).toHaveValue("");
          yield* play.expect(HtmlLocator.role("main")).toBeFocused();

          // Active tab search result exposes aria-current="page"; multi-word hyphenated query ("two step") matches General
          yield* play.type(searchInput, "dark");
          yield* play
            .expect(HtmlLocator.role("button", { name: /Preferences/u }))
            .toHaveAttribute("aria-current", "page");
          yield* play.type(searchInput, "two step");
          yield* play.click(HtmlLocator.role("button", { name: /General/u }));
          yield* play.expect(HtmlLocator.role("heading", { name: "General" })).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("main")).toBeFocused();

          // 8. External URL navigation via Router syncs activeTab and resets stale search query
          yield* play.type(searchInput, "webhooks");
          const router = yield* Router.Router;
          yield* router.push(
            AppRoute.WorkspaceSettings({
              params: { workspace: "studio" },
              search: { view: "notifications" },
            }),
          );
          yield* TestHost.settle;
          yield* play.expect(HtmlLocator.role("heading", { name: "Notifications" })).toHaveCount(1);
          yield* play.expect(searchInput).toHaveValue("");
          expect(notificationsReads).toBe(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            TestMediaQueries.layer,
            Router.memory({ routes: AppRoute, url: "/studio/settings?view=preferences" }),
            makeSignedInAuthLayer(),
            domains,
          ]),
        );
      }),
  );

  it.effect(
    "flips notification switches optimistically from state:null, rolls back rejected updates while preserving sibling flags, and isolates Toast renders from screen content",
    () =>
      Effect.gen(function* () {
        const studio: Belonging = {
          workspaceId: wsId,
          name: "North Studio",
          slug: Schema.decodeSync(Slug)("studio"),
          role: "owner",
          twoStepRequired: false,
        };
        const gate1 = yield* Deferred.make<void>();
        const gate2 = yield* Deferred.make<void>();
        let savedState: {
          readonly email: typeof defaultEmail;
          readonly everyPost: boolean;
        } | null = null;
        let callCount = 0;

        const domains = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
          },
          notificationsClient: {
            Choices: {
              // Fresh accounts return `state: null` (`Option.none()`).
              snapshot: () => Effect.succeed({ state: savedState, cursor: callCount }),
              watch: () => Stream.never,
            },
            ChoosePreferences: (input: { readonly everyPost?: boolean | undefined }) => {
              callCount += 1;
              if (callCount === 1) {
                return Deferred.await(gate1).pipe(
                  Effect.map(() => {
                    savedState = { email: defaultEmail, everyPost: input.everyPost ?? false };
                    return {
                      commandId: "cmd-fresh-prefs",
                      reply: savedState,
                      receipt: { stream: `Preferences/${userId}`, version: 1 },
                      commits: [{ stream: `Preferences/${userId}`, version: 1 }],
                    };
                  }),
                );
              }
              return Deferred.await(gate2).pipe(
                Effect.andThen(
                  Effect.fail(MissingPermission.make({ permission: "workspace:read" })),
                ),
              );
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          const everyPostSwitch = HtmlLocator.role("switch", {
            name: "Receive notices for every workspace post (not only your own)",
          });
          const publishedSwitch = HtmlLocator.role("switch", {
            name: "Post published successfully",
          });

          yield* play.expect(everyPostSwitch).toHaveAttribute("aria-checked", "false");
          yield* play.expect(publishedSwitch).toHaveAttribute("aria-checked", "false");

          // 1. Clicking flips optimistically immediately from `state: null` while mutation is in flight
          yield* play.click(everyPostSwitch);
          yield* play.expect(everyPostSwitch).toHaveAttribute("aria-checked", "true");

          // Settling surfaces floating success toast outside <main>
          yield* Deferred.succeed(gate1, undefined);
          yield* TestHost.settle;
          yield* play.expect(Locator.text("Changes saved.")).toHaveCount(1);
          yield* play
            .expect(Locator.inside(HtmlLocator.role("main"), Locator.text("Changes saved.")))
            .toHaveCount(0);

          // 2. Subsequent toggle flips optimistically while preserving sibling `everyPost: true`,
          // then rolls back cleanly on server rejection and surfaces an assertive error toast
          yield* play.click(publishedSwitch);
          yield* play.expect(publishedSwitch).toHaveAttribute("aria-checked", "true");
          yield* play.expect(everyPostSwitch).toHaveAttribute("aria-checked", "true");

          yield* Deferred.succeed(gate2, undefined);
          yield* TestHost.settle;
          yield* play.expect(publishedSwitch).toHaveAttribute("aria-checked", "false");
          yield* play.expect(everyPostSwitch).toHaveAttribute("aria-checked", "true");
          yield* play
            .expect(
              Locator.inside(
                HtmlLocator.role("alertdialog"),
                Locator.text("Settings change could not be saved. Please try again."),
              ),
            )
            .toHaveCount(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/settings?view=notifications" }),
            makeSignedInAuthLayer(),
            domains,
          ]),
        );

        // 3. ToastProvider render-isolation spy: posting & closing toasts causes zero screen re-renders
        let screenRenders = 0;
        const TriggerMsg = UiSchema.TaggedEnum({ Fire: {} });
        const SpyTrigger = Html.component({
          name: "SpyToastTrigger",
          model: Schema.Null,
          message: TriggerMsg,
        }).make({
          init: () => null,
          update: {
            Fire: ($) => $.send(ToastProvider, toastSuccess("iso-test", "Isolated toast")),
          },
          view: (h) => {
            screenRenders += 1;
            return h.button
              .attrs({ type: "button" })
              .on("click", TriggerMsg.Fire())
              .children("Trigger toast");
          },
        });
        const ToastIsolationRoot = Html.component({
          name: "ToastIsolationRoot",
          model: Schema.Null,
          message: Schema.Never,
        }).make({
          init: () => null,
          update: ($) => $.model,
          view: (h) =>
            ToastProvider(h, {
              key: "toast-iso",
              props: { timeout: 4000, limit: 3 },
              view: (tp) =>
                h.div.children(SpyTrigger(h, { key: "spy-screen" }), PealToastViewport(h, tp)),
            }),
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(ToastIsolationRoot, {});
          expect(screenRenders).toBe(1);
          yield* play.click(HtmlLocator.role("button", { name: "Trigger toast" }));
          yield* play.expect(Locator.text("Isolated toast")).toHaveCount(1);
          expect(screenRenders).toBe(1);
          yield* play.click(HtmlLocator.role("button", { name: "Close" }));
          yield* play.expect(HtmlLocator.role("dialog")).toHaveAttribute("data-ending-style", "");
          expect(screenRenders).toBe(1);
        }).pipe(Effect.provide(TestHost.layer()));
      }),
  );
});
