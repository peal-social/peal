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
  PEAL_AGENT_PROMPT,
  PEAL_APP_PROMPT,
  PEAL_CLI_INSTALL_CMD,
  PEAL_INTEGRATIONS,
  PEAL_SKILL_INSTALL_CMD,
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
          name: "Alex Rivera",
          image: null,
          impersonatedBy: null,
        },
      }),
    ),
  );

describe("HomeScreen ultra-calm workspace hub & Quickstart", () => {
  it("exposes grounded integration catalog, prompts, and provider MCP URLs", () => {
    expect(FEATURED_INTEGRATIONS).toHaveLength(6);
    expect(PEAL_INTEGRATIONS.length).toBeGreaterThanOrEqual(12);
    expect(resolveMcpEndpoint()).toBe("https://app.peal.social/api/mcp");
    expect(resolveMcpEndpoint("hermes")).toBe("https://app.peal.social/api/mcp?provider=hermes");
    expect(findIntegrationById("claude-code")?.buildSnippet()).toContain(
      "claude mcp add --transport http peal",
    );
    expect(PEAL_AGENT_PROMPT).toContain("/peal-api/mcp");
    expect(PEAL_APP_PROMPT).toContain("@peal-social/sdk");
    expect(findIntegrationById("unknown")).toBeNull();
  });

  it.effect(
    "renders personalized greeting, 7D/30D/90D Impressions chart, 2x2 workspace tiles, Quickstart MCP/Skill/CLI + Prompt switcher, integrations modal, and inline API key creation",
    () =>
      Effect.gen(function* () {
        const today = DateTime.nowUnsafe();
        const todayDay = CalendarDay.make(DateTime.formatIsoDateUtc(today));
        const createdNames: Array<string> = [];
        let analyticsCalls = 0;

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
            Days: () => {
              analyticsCalls += 1;
              return Effect.succeed({
                days: [
                  {
                    day: todayDay,
                    socialAccountId: accIg,
                    platform: "instagram" as const,
                    followers: 1200,
                    views: 4200,
                    reach: 3100,
                    posts: 2,
                  },
                ],
              });
            },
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

        // 1. Centered personalized greeting + summary
        yield* play.expect(HtmlLocator.role("heading", { name: /, Alex$/ })).toHaveCount(1);
        yield* play.expect(Locator.text("North Studio · 2 platforms connected")).toHaveCount(1);

        // 2. Left 50%: Impressions chart + 7D/30D/90D toggle + 2x2 workspace tiles
        yield* play
          .expect(HtmlLocator.role("img", { name: "Workspace impressions trend" }))
          .toHaveCount(1);
        const beforeRangeSwitch = analyticsCalls;
        yield* play.click(HtmlLocator.role("button", { name: "30D" }));
        expect(analyticsCalls).toBeGreaterThan(beforeRangeSwitch);

        yield* play.expect(Locator.text("Scheduled")).toHaveCount(1);
        yield* play.expect(Locator.text("1 draft")).toHaveCount(1);
        yield* play.expect(Locator.text("Inbox waiting")).toHaveCount(1);
        yield* play.expect(Locator.text("All caught up")).toHaveCount(1);
        yield* play.expect(Locator.text("Connected platforms")).toHaveCount(1);
        yield* play.expect(Locator.text("1 needs reconnect")).toHaveCount(1);
        yield* play.expect(Locator.text("1 active")).toHaveCount(1);

        // 3. Right 50%: Quickstart MCP/Skill/CLI switcher + Prompt toggle
        yield* play
          .expect(
            Locator.text("claude mcp add --transport http peal https://app.peal.social/api/mcp"),
          )
          .toHaveCount(1);
        yield* play.click(HtmlLocator.role("tab", { name: "Skill" }));
        yield* play.expect(Locator.text(PEAL_SKILL_INSTALL_CMD)).toHaveCount(1);
        yield* play.click(HtmlLocator.role("tab", { name: "CLI" }));
        yield* play.expect(Locator.text(PEAL_CLI_INSTALL_CMD)).toHaveCount(1);
        yield* play.click(HtmlLocator.role("tab", { name: "MCP" }));

        yield* play.expect(Locator.text(PEAL_AGENT_PROMPT)).toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: "Build into app" }));
        yield* play.expect(Locator.text(PEAL_APP_PROMPT)).toHaveCount(1);

        // 4. Explore integrations modal: shows all 12 clients & drills into Claude Code
        yield* play.click(HtmlLocator.role("button", { name: /All 12 clients/ }));
        yield* play.expect(HtmlLocator.role("button", { name: "OpenClaw" })).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("button", { name: "n8n" })).toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: "Claude Code" }));
        yield* play
          .expect(Locator.text("Or install plugin & skill inside Claude Code"))
          .toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: "Back to all integrations" }));
        yield* play.expect(HtmlLocator.role("button", { name: "Gemini CLI" })).toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: "Close" }));

        // 5. Inline Create API key modal validates and reveals the one-time secret cleanly
        yield* play.click(HtmlLocator.role("button", { name: "New key" }));
        yield* play.type(HtmlLocator.label("Key name"), "Home Agent Key");
        yield* play.click(HtmlLocator.role("button", { name: "Create key" }));
        expect(createdNames).toEqual(["Home Agent Key"]);
        yield* play.expect(Locator.text("peal_live_secret_test_token_123")).toHaveCount(1);
      }),
  );
});
