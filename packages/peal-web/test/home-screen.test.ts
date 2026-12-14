import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { KeyId } from "peal-domain-access/Key/Key.id";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { App } from "../src/App.ts";
import { OfflineAuthCommandsLayer, VerifySessionCommand } from "../src/auth/commands.ts";
import { AppRoute } from "../src/routes.ts";
import {
  FEATURED_INTEGRATIONS,
  findIntegrationById,
  PEAL_INTEGRATIONS,
  resolveMcpEndpoint,
} from "../src/screens/home/integrations.ts";
import { OfflineConnectCommandsLayer } from "../src/sync/connect.ts";
import { CreateApiKeyCommand, OfflineWorkspaceRestCommandsLayer } from "../src/sync/rest.ts";
import { makeTestWorkspaceDomainsLayer } from "../src/sync/workspace-layers.ts";

const wsId = Schema.decodeSync(WorkspaceId)("ws-home-test");
const accIg = Schema.decodeSync(SocialAccountId)("acc-ig-home");
const accLi = Schema.decodeSync(SocialAccountId)("acc-li-home");
const key1 = Schema.decodeSync(KeyId)("key_home0001");

const studio: Belonging = {
  workspaceId: wsId,
  name: "North Studio",
  slug: Schema.decodeSync(Slug)("studio"),
  role: "owner",
  twoStepRequired: false,
};

const makeSignedInAuthLayer = () =>
  Layer.mergeAll(
    OfflineAuthCommandsLayer,
    OfflineConnectCommandsLayer,
    VerifySessionCommand.toLayer(() =>
      Effect.succeed({
        _tag: "Authenticated" as const,
        user: {
          id: "user-home",
          email: "alex@example.com",
          name: "Alex",
          image: null,
          impersonatedBy: null,
        },
      }),
    ),
  );

describe("HomeScreen workspace command center & integrations", () => {
  it("exposes grounded integration catalog and provider MCP URLs", () => {
    expect(FEATURED_INTEGRATIONS).toHaveLength(6);
    expect(PEAL_INTEGRATIONS.length).toBeGreaterThanOrEqual(12);
    expect(resolveMcpEndpoint()).toBe("https://app.peal.social/api/mcp");
    expect(resolveMcpEndpoint("hermes")).toBe("https://app.peal.social/api/mcp?provider=hermes");
    expect(findIntegrationById("claude-code")?.buildSnippet()).toContain(
      "claude mcp add --transport http peal",
    );
    expect(findIntegrationById("unknown")).toBeNull();
  });

  it.effect(
    "renders 7-day publishing activity, upcoming queue, connected platforms, integrations directory modal, and inline API key creation",
    () =>
      Effect.gen(function* () {
        const today = DateTime.nowUnsafe();
        const todayDay = CalendarDay.make(DateTime.formatIsoDateUtc(today));
        const createdNames: Array<string> = [];
        const createKeyLayer = CreateApiKeyCommand.toLayer(({ name }) => {
          createdNames.push(name);
          return Effect.succeed({
            _tag: "Created" as const,
            keyId: "key_home0002",
            start: "peal_live_se",
            secret: Redacted.make("peal_live_secret_test_token_123"),
          });
        });

        const domains = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
            Keys: {
              snapshot: () =>
                Effect.succeed({
                  cursor: 1,
                  state: {
                    keys: {
                      [key1]: {
                        name: "Existing Runner",
                        start: "peal_live_ab",
                        permissions: ["publishing:read"],
                        makerId: "user-home",
                        createdAt: today,
                        expiresAt: null,
                        revokedAt: null,
                      },
                    },
                  },
                }),
              watch: () => Stream.never,
            },
          },
          publishingClient: {
            List: () =>
              Effect.succeed({
                entries: [
                  {
                    postId: Schema.decodeSync(PostId)("post-home-sched"),
                    workspaceId: wsId,
                    status: "scheduled" as const,
                    result: null,
                    createdAt: today,
                    scheduledAt: today,
                    socialAccountIds: [accIg],
                    firstLine: "Upcoming launch thread for Q1",
                  },
                  {
                    postId: Schema.decodeSync(PostId)("post-home-draft"),
                    workspaceId: wsId,
                    status: "draft" as const,
                    result: null,
                    createdAt: today,
                    scheduledAt: null,
                    socialAccountIds: [accLi],
                    firstLine: "Draft API changelog notes",
                  },
                ],
                nextCursor: null,
              }),
          },
          socialAccountsClient: {
            Roster: {
              snapshot: () =>
                Effect.succeed({
                  cursor: 1,
                  state: {
                    accounts: {
                      [accIg]: {
                        platform: "instagram" as const,
                        login: null,
                        handle: "@north.studio",
                        displayName: "North Studio IG",
                        avatarUrl: null,
                        label: null,
                        status: "active" as const,
                        reconnectNeeded: false,
                        tokenExpiresAt: null,
                        tokenRenews: true,
                        connectedAt: today,
                      },
                      [accLi]: {
                        platform: "linkedin" as const,
                        login: null,
                        handle: "north-studio",
                        displayName: "Company Page",
                        avatarUrl: null,
                        label: null,
                        status: "reconnectNeeded" as const,
                        reconnectNeeded: true,
                        tokenExpiresAt: null,
                        tokenRenews: false,
                        connectedAt: today,
                      },
                    },
                  },
                }),
              watch: () => Stream.never,
            },
          },
          analyticsClient: {
            Days: () =>
              Effect.succeed({
                days: [
                  {
                    day: todayDay,
                    socialAccountId: accIg,
                    platform: "instagram" as const,
                    followers: 1200,
                    views: 4200,
                    reach: 3100,
                    posts: 1,
                  },
                ],
              }),
          },
          inboxClient: {
            Threads: () =>
              Effect.succeed({
                entries: [],
                nextCursor: null,
              }),
          },
          restCommandsLayer: Layer.merge(OfflineWorkspaceRestCommandsLayer, createKeyLayer),
        });

        const play = yield* HtmlPlay.make(App, Router.props(AppRoute)).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio" }),
            makeSignedInAuthLayer(),
            domains,
          ]),
        );

        // 1. Left column: 7-day publishing activity chart, impressions badge, upcoming queue, and connected platforms
        yield* play
          .expect(HtmlLocator.role("img", { name: "Publishing activity over the last 7 days" }))
          .toHaveCount(1);
        yield* play.expect(Locator.text("4,200 impressions")).toHaveCount(1);
        yield* play.expect(Locator.text("Upcoming launch thread for Q1")).toHaveCount(1);
        yield* play.expect(Locator.text("Draft API changelog notes")).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("link", { name: "North Studio IG" })).toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("link", { name: /Company Page.*Reconnect/ }))
          .toHaveCount(1);

        // 2. Right column: Agent & API integrations card + copyable Skill/CLI/MCP + active key count
        yield* play.expect(Locator.text("Agent & API integrations")).toHaveCount(1);
        yield* play.expect(Locator.text("npx skills add peal-social/peal")).toHaveCount(1);
        yield* play.expect(Locator.text("https://app.peal.social/api/mcp")).toHaveCount(1);
        yield* play.expect(Locator.text("1 active key")).toHaveCount(1);

        // 3. Clicking a client tile opens its focused setup modal; clicking back reveals all 12 integrations
        yield* play.click(HtmlLocator.role("button", { name: "Claude Code" }));
        yield* play
          .expect(
            Locator.text("claude mcp add --transport http peal https://app.peal.social/api/mcp"),
          )
          .toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: "Back to all integrations" }));
        yield* play.expect(HtmlLocator.role("button", { name: "OpenClaw" })).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("button", { name: "n8n" })).toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: "Close" }));

        // 4. Inline Create API key modal validates and reveals the one-time secret cleanly
        yield* play.click(HtmlLocator.role("button", { name: "Create API key" }));
        yield* play.type(HtmlLocator.label("Key name"), "Home Agent Key");
        yield* play.click(HtmlLocator.role("button", { name: "Create key" }));
        expect(createdNames).toEqual(["Home Agent Key"]);
        yield* play.expect(Locator.text("peal_live_secret_test_token_123")).toHaveCount(1);
      }),
  );
});
