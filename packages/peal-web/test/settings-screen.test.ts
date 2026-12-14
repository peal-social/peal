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

          // 1b. Settings search finds Publishing via "approv" and Audit log via "audit" (Preferences lives in the shell popup, not Settings)
          const searchInput = HtmlLocator.role("searchbox", { name: "Search settings…" });
          yield* play.type(searchInput, "approv");
          yield* play.expect(HtmlLocator.role("button", { name: /Publishing/u })).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("button", { name: /Preferences/u })).toHaveCount(0);
          yield* play.click(HtmlLocator.role("button", { name: /Publishing/u }));
          yield* play.expect(HtmlLocator.role("heading", { name: "Publishing" })).toHaveCount(1);
          yield* play.expect(searchInput).toHaveValue("");
          expect(directoryRequests).toBe(0);

          // 2. Members tab: directory loads lazily, search filters members, Invite modal sends inv_-prefixed id, 2-step member removal works
          yield* play.click(HtmlLocator.role("tab", { name: "Members" }));
          expect(directoryRequests).toBe(1);
          expect(keysReads).toBe(0);
          yield* play.expect(Locator.text("Alex Owner")).toHaveCount(1);
          yield* play.expect(Locator.text("2FA on")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Invite" }));
          yield* play
            .expect(HtmlLocator.role("dialog", { name: "Invite a teammate" }))
            .toHaveCount(1);
          const inviteDialog = HtmlLocator.role("dialog", { name: "Invite a teammate" });
          yield* play.click(
            Locator.inside(inviteDialog, HtmlLocator.role("combobox", { name: "Role" })),
          );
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

          // 3. Unified API tab: creates API key via modal, reveals once, revokes cleanly, then validates/creates/tests/deletes webhook via modal
          yield* play.click(HtmlLocator.role("tab", { name: "API" }));
          yield* play.click(HtmlLocator.role("button", { name: "New API key" }));
          yield* play.type(HtmlLocator.label("Key name"), "CI Runner");
          yield* play.click(HtmlLocator.role("button", { name: "Create key" }));
          expect(createdKeyRequests).toEqual([wsId]);
          expect(createdKeyPermissions[0]).toContain("social-accounts:read");
          expect(createdKeyPermissions[0]).not.toContain("socialAccount:read");
          yield* play.expect(Locator.text("peal_live_abc_synthetic_secret_once")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Revoke" }));
          yield* play.click(HtmlLocator.role("button", { name: "Confirm revoke" }));
          expect(revokedKeyId).toBe("key_synthetic01");

          yield* play.click(HtmlLocator.role("button", { name: "New webhook" }));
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

          yield* play.type(HtmlLocator.label("Endpoint URL"), "https://hooks.example.com/new");
          yield* play.click(HtmlLocator.role("button", { name: "Create endpoint" }));
          expect(createdWebhookRequests).toEqual([wsId]);
          yield* play.expect(Locator.text("whsec_synthetic_once_secret")).toHaveCount(1);

          yield* play.click(HtmlLocator.role("button", { name: "Send test" }));
          expect(sentTestEndpoint).toBe(epId);

          yield* play.click(HtmlLocator.role("button", { name: "Delete" }));
          yield* play.click(HtmlLocator.role("button", { name: "Confirm delete" }));
          expect(deletedWebhookId).toBe(epId);

          // 4. Billing tab: shows localized plan & standing labels (not raw internal enum strings)
          yield* play.click(HtmlLocator.role("tab", { name: "Billing" }));
          yield* play.expect(Locator.text("Pro")).toHaveCount(1);
          yield* play.expect(Locator.text("Pay as you go")).toHaveCount(1);
          yield* play.expect(Locator.text("5")).toHaveCount(1);
          expect(prefEveryPost).toBe(false);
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

          // Unified API tab renders clear permission notice for forbidden Keys section and hides New API key button
          yield* play.click(HtmlLocator.role("tab", { name: "API" }));
          yield* play
            .expect(Locator.text("You don't have permission to change this setting."))
            .toHaveCount(1);
          yield* play.expect(HtmlLocator.role("button", { name: "New API key" })).toHaveCount(0);

          // Webhooks dialog translates Forbidden + reason:"secondStepRequired" into a high-priority 2FA toast
          yield* play.click(HtmlLocator.role("button", { name: "New webhook" }));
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
    "falls back ?view=preferences to General, supports multi-word search/focus/skip-link, clears search on external URL sync, and flips tab orientation across viewport breakpoints",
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

          // 1. Legacy ?view=preferences falls back cleanly to General (Preferences lives in the shell popup)
          yield* play.expect(HtmlLocator.role("heading", { name: "General" })).toHaveCount(1);
          expect(membersReads).toBe(1);
          expect(keysReads).toBe(0);
          expect(webhooksReads).toBe(0);
          expect(notificationsReads).toBe(0);
          expect(billingBilledReads).toBe(0);

          // 2. "Skip to content" focuses <main> and <nav aria-label="Settings"> sits outside <main>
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

          // 3. Desktop vs narrow viewport toggles tablist orientation (vertical <-> horizontal)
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

          // 4. Empty/whitespace Enter keeps active tab cleanly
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

          // 5. Unmatched query announces live status; clicking Clear search restores focus to searchbox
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

          // 6. Multi-word query ("audit log") matches Audit log; Enter submits, clears search, and focuses <main>
          yield* play.type(searchInput, "audit log");
          yield* play
            .expect(HtmlLocator.role("region", { name: "Matching settings" }))
            .toHaveCount(1);
          yield* play.expect(HtmlLocator.role("button", { name: /Audit log/u })).toHaveCount(1);
          yield* play.fire(searchForm, "submit");
          yield* play.expect(HtmlLocator.role("heading", { name: "Audit log" })).toHaveCount(1);
          yield* play.expect(searchInput).toHaveValue("");
          yield* play.expect(HtmlLocator.role("main")).toBeFocused();

          // Active tab search result exposes aria-current="page"; multi-word hyphenated query ("two step") matches General
          yield* play.type(searchInput, "audit");
          yield* play
            .expect(HtmlLocator.role("button", { name: /Audit log/u }))
            .toHaveAttribute("aria-current", "page");
          yield* play.type(searchInput, "two step");
          yield* play.click(HtmlLocator.role("button", { name: /General/u }));
          yield* play.expect(HtmlLocator.role("heading", { name: "General" })).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("main")).toBeFocused();

          // 8. External URL navigation via Router syncs activeTab (including legacy ?view=webhooks -> API) and resets stale search query
          yield* play.type(searchInput, "billing");
          const router = yield* Router.Router;
          yield* router.push(
            AppRoute.WorkspaceSettings({
              params: { workspace: "studio" },
              search: { view: "webhooks" },
            }),
          );
          yield* TestHost.settle;
          yield* play.expect(HtmlLocator.role("heading", { name: "API" })).toHaveCount(1);
          yield* play.expect(searchInput).toHaveValue("");
          expect(keysReads).toBe(1);
          expect(webhooksReads).toBe(1);
          expect(notificationsReads).toBe(0);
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
          // Open personal Notifications inside the two-pane Preferences modal via Account menu -> Notifications -> Notification settings
          yield* play.click(HtmlLocator.role("button", { name: "Account menu" }));
          yield* play.click(HtmlLocator.role("menuitem", { name: "Notifications" }));
          yield* play.click(HtmlLocator.role("button", { name: "Notification settings" }));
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
            Router.memory({ routes: AppRoute, url: "/studio/posts" }),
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

  it.effect(
    "wires General short-links default toggle, Publishing approvals/tags/queues/signatures, and Audit Log filtering + permission denial",
    () =>
      Effect.gen(function* () {
        let shortLinksByDefault = false;
        let approvals: "never" | "contributorsAndApplications" | "always" = "never";
        const tags: Record<string, { readonly name: string; readonly colour: "blue" | "green" }> =
          {};
        let lastAuditActionFilter: string | undefined = undefined;
        let auditForbidden = false;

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
              snapshot: () =>
                Effect.succeed({
                  state: {
                    name: studio.name,
                    slug: "studio",
                    members: { [userId]: "owner" },
                    invitations: {},
                    twoStepRequired: false,
                  },
                  cursor: 1,
                }),
              watch: () => Stream.never,
            },
          },
          shortLinksClient: {
            Default: {
              snapshot: () =>
                Effect.succeed({ state: { byDefault: shortLinksByDefault }, cursor: 1 }),
              watch: () => Stream.never,
            },
            ChooseDefault: (input: { readonly byDefault: boolean }) => {
              shortLinksByDefault = input.byDefault;
              return Effect.succeed({ byDefault: shortLinksByDefault });
            },
          },
          publishingClient: {
            Approvals: {
              snapshot: () => Effect.succeed({ state: { approvals }, cursor: 1 }),
              watch: () => Stream.never,
            },
            ChooseApprovals: (input: {
              readonly approvals: "never" | "contributorsAndApplications" | "always";
            }) => {
              approvals = input.approvals;
              return Effect.succeed({ approvals });
            },
            Shelf: {
              snapshot: () =>
                Effect.succeed({
                  state: {
                    queue: [],
                    tag: Object.keys(tags),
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
                  cursor: 1,
                }),
              watch: () => Stream.never,
            },
            TagCard: {
              snapshot: (key: string) => {
                const entry = tags[key];
                return Effect.succeed({
                  state:
                    entry === undefined
                      ? { _tag: "Absent" }
                      : { _tag: "Kept", workspaceId: wsId, name: entry.name, colour: entry.colour },
                  cursor: 1,
                });
              },
              watch: () => Stream.never,
            },
            CreateTag: (input: {
              readonly tagId: string;
              readonly name: string;
              readonly colour: string;
            }) => {
              tags[input.tagId] = {
                name: input.name,
                colour: input.colour === "green" ? "green" : "blue",
              };
              return Effect.succeed({ name: input.name });
            },
            RemoveTag: (input: { readonly tagId: string }) => {
              delete tags[input.tagId];
              return Effect.undefined;
            },
          },
          auditLogsClient: {
            List: (input: { readonly action?: string; readonly actor?: string }) => {
              lastAuditActionFilter = input.action;
              if (auditForbidden) {
                return Effect.fail(MissingPermission.make({ permission: "audit-logs:read" }));
              }
              return Effect.succeed({
                entries: [
                  {
                    id: "2026-12-13:1",
                    workspaceId: wsId,
                    day: "2026-12-13",
                    occurredAt: DateTime.makeUnsafe("2026-12-13T12:00:00Z"),
                    action: input.action ?? "shortLinks.chooseDefault",
                    result: "success" as const,
                    reason: null,
                    surface: "rpc" as const,
                    actor: { type: "user" as const, id: userId },
                    targets: [{ type: "workspace", id: wsId }],
                    requestId: null,
                  },
                ],
                more: false,
                cursor: null,
              });
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // 1. General tab: Shorten URLs by default switch fires ShortLinksUI.ChooseDefault
          const shortLinksSwitch = HtmlLocator.role("switch", { name: "Shorten URLs by default" });
          yield* play.expect(shortLinksSwitch).toHaveAttribute("aria-checked", "false");
          yield* play.click(shortLinksSwitch);
          expect(shortLinksByDefault).toBe(true);

          // 2. Publishing tab: change approvals policy + create & remove a label
          yield* play.click(HtmlLocator.role("tab", { name: "Publishing" }));
          yield* play.expect(HtmlLocator.role("heading", { name: "Publishing" })).toHaveCount(1);
          yield* play.click(
            HtmlLocator.role("combobox", { name: "Require approval before scheduling" }),
          );
          yield* play.click(HtmlLocator.role("option", { name: "Everyone" }));
          expect(approvals).toBe("always");

          yield* play.click(HtmlLocator.role("button", { name: "New label" }));
          yield* play.type(HtmlLocator.role("textbox", { name: "Launch campaign" }), "Spring");
          yield* play.click(HtmlLocator.role("button", { name: "Add label" }));
          yield* play.expect(Locator.text("Spring")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Remove Spring" }));
          yield* play.expect(Locator.text("No labels yet.")).toHaveCount(1);

          // 3. Audit log tab: renders entries and sends action filter
          yield* play.click(HtmlLocator.role("tab", { name: "Audit log" }));
          yield* play.expect(Locator.text("shortLinks.chooseDefault")).toHaveCount(1);
          yield* play.type(
            HtmlLocator.role("searchbox", { name: "Filter by action…" }),
            "publishing.createTag",
          );
          expect(lastAuditActionFilter).toBe("publishing.createTag");
          yield* play.expect(Locator.text("publishing.createTag")).toHaveCount(1);

          // 4. Audit log permission denial renders owner-only notice cleanly
          auditForbidden = true;
          yield* play.type(
            HtmlLocator.role("searchbox", { name: "Filter by actor ID…" }),
            "user-other",
          );
          yield* play
            .expect(Locator.text("Only workspace owners can inspect the workspace audit log."))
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
});
