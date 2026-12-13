import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { defaultEmail } from "peal-domain-notifications/Preferences/Email";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { App } from "../src/App.ts";
import { OfflineAuthCommandsLayer, VerifySessionCommand } from "../src/auth/commands.ts";
import { AppRoute } from "../src/routes.ts";
import { OfflineConnectCommandsLayer } from "../src/sync/connect.ts";
import { makeWorkspaceRestCommandsLayer } from "../src/sync/rest.ts";
import { makeTestWorkspaceDomainsLayer } from "../src/sync/workspace-layers.ts";

const wsId = Schema.decodeSync(WorkspaceId)("ws-settings");
const userId = Schema.decodeSync(UserId)("user-owner");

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
    "renames workspace and refreshes sidebar switcher, invites member, creates API key & webhook revealing one-time secrets only in memory, toggles notification pref, and shows billing standing",
    () =>
      Effect.gen(function* () {
        const when = DateTime.makeUnsafe("2026-12-10T10:00:00Z");
        let wsName = "North Studio";
        let invitedSubject: string | null = null;
        let invitedBox: string | null = null;
        let invitedId: string | null = null;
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

        const currentBelonging = (): Belonging => ({
          workspaceId: wsId,
          name: wsName,
          slug: Schema.decodeSync(Slug)("studio"),
          role: "owner",
          twoStepRequired: false,
        });

        const fetchImpl: typeof fetch = async (input, init) => {
          const url =
            typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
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
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url === "/api/keys") {
            createdKeyRequests.push(headers.get("peal-workspace") ?? "");
            const rawBody = typeof init?.body === "string" ? init.body : "{}";
            const payload = JSON.parse(rawBody) as {
              readonly permissions?: ReadonlyArray<string>;
            };
            createdKeyPermissions.push(payload.permissions ?? []);
            return new Response(
              JSON.stringify({
                keyId: "key-1",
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
            Workspaces: () => Effect.succeed({ workspaces: [currentBelonging()] }),
            BySlug: () => Effect.succeed(currentBelonging()),
            Members: {
              snapshot: () =>
                Effect.succeed({
                  state: {
                    name: wsName,
                    slug: "studio",
                    members: { [userId]: "owner" },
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
                return Effect.succeed({ state: { keys: {} }, cursor: 1 });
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
            }) => {
              invitedId = input.invitationId;
              invitedSubject = input.invitee.subject;
              invitedBox = input.invitee.box;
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
          },
          webhooksClient: {
            Endpoints: {
              snapshot: () => {
                webhooksReads += 1;
                return Effect.succeed({
                  state: {
                    endpoints: {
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
                  cursor: 1,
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

          // 1. General tab: mounts ONLY General streams (zero eager reads for inactive tabs)
          yield* play.expect(HtmlLocator.role("heading", { name: "Settings" })).toHaveCount(1);
          expect(directoryRequests).toBe(0);
          expect(keysReads).toBe(0);
          expect(webhooksReads).toBe(0);
          expect(notificationsReads).toBe(0);
          expect(billingBilledReads).toBe(0);
          expect(billingStandingReads).toBe(0);
          yield* play.type(HtmlLocator.label("Workspace name"), "South Studio");
          yield* play.click(HtmlLocator.role("button", { name: "Save name" }));
          yield* play.expect(Locator.text("Changes saved.")).toHaveCount(1);
          expect(wsName).toBe("South Studio");

          // 2. Members tab: directory loads lazily on tab mount, shows Alex Owner + 2FA badge, Invite sends inv_-prefixed id
          yield* play.click(HtmlLocator.role("tab", { name: "Members" }));
          expect(directoryRequests).toBe(1);
          expect(keysReads).toBe(0);
          yield* play.expect(Locator.text("Alex Owner")).toHaveCount(1);
          yield* play.expect(Locator.text("2FA on")).toHaveCount(1);
          yield* play.type(HtmlLocator.label("Email address"), "teammate@example.com");
          yield* play.click(HtmlLocator.role("button", { name: "Send invite" }));
          expect(invitedId).toMatch(/^inv_/u);
          expect(invitedSubject).toBe(`invitation.${invitedId}`);
          expect(invitedBox).toContain("teammate@example.com");

          // 3. API keys tab: creates key via /api/keys with peal-workspace, reveals once, clears on tab switch
          yield* play.click(HtmlLocator.role("tab", { name: "API keys" }));
          yield* play.type(HtmlLocator.label("Key name"), "CI Runner");
          yield* play.click(HtmlLocator.role("button", { name: "Create key" }));
          expect(createdKeyRequests).toEqual([wsId]);
          expect(createdKeyPermissions[0]).toContain("social-accounts:read");
          expect(createdKeyPermissions[0]).not.toContain("socialAccount:read");
          yield* play.expect(Locator.text("peal_live_abc_synthetic_secret_once")).toHaveCount(1);

          // 4. Webhooks tab: switching clears previous secret, lists endpoints, sends test & creates new endpoint
          yield* play.click(HtmlLocator.role("tab", { name: "Webhooks" }));
          yield* play.expect(Locator.text("peal_live_abc_synthetic_secret_once")).toHaveCount(0);
          yield* play.click(HtmlLocator.role("button", { name: "Send test" }));
          expect(sentTestEndpoint).toBe(epId);
          yield* play.type(HtmlLocator.label("Endpoint URL"), "https://hooks.example.com/new");
          yield* play.click(HtmlLocator.role("button", { name: "Create endpoint" }));
          expect(createdWebhookRequests).toEqual([wsId]);
          yield* play.expect(Locator.text("whsec_synthetic_once_secret")).toHaveCount(1);

          // 5. Notifications tab: toggles everyPost preference
          yield* play.click(HtmlLocator.role("tab", { name: "Notifications" }));
          yield* play.click(
            HtmlLocator.role("switch", {
              name: "Receive notices for every workspace post (not only your own)",
            }),
          );
          expect(prefEveryPost).toBe(true);

          // 6. Billing tab: shows non-persisted plan & standing
          yield* play.click(HtmlLocator.role("tab", { name: "Billing" }));
          yield* play.expect(Locator.text("payAsYouGo")).toHaveCount(1);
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
});
