import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Schema, Stream } from "effect";
import { Query, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { NoticeId } from "peal-domain-notifications/Notice/Notice.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AccessUI, AgentUI, BlogsUI, NotificationsUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { ShowToastCommand } from "#app-context.ts";
import { StartChannelConnectCommand } from "#browser/storage-commands.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AgentPage } from "#pages/agent.ts";
import { NotificationsPage } from "#pages/billing-notifications-studio.ts";
import { BlogChannelPage, BlogChannelTitle, BlogsPage } from "#pages/blogs.ts";
import { ChannelsPage, NewChannelPage } from "#pages/channels.ts";
import { PlatformsPage, WorkspaceHomePage } from "#pages/home.ts";
import { workspaceFrame } from "#pages/shell.ts";
import { AppRoute } from "#routes.ts";

const wsId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");
const userId = UserId.make("user_owner_synthetic");
const wpAccountId = SocialAccountId.make("sa_00000000000000000000000000000010");
const mastoAccountId = SocialAccountId.make("sa_00000000000000000000000000000011");
const articleId = ArticleId.make("art_00000000000000000000000000000001");
const noticeUnreadId = NoticeId.make("ntc_00000000000000000000000000000001");
const noticeReadId = NoticeId.make("ntc_00000000000000000000000000000002");
const noopToast = ShowToastCommand.toLayer(Effect.succeed(() => Effect.void));
const fixedSuffix = Layer.succeed(NewEntitySuffix, Effect.succeed("0000000000000001"));
const unexpected = () => Effect.die(new Error("unexpected command call in test"));
/** A translated string read literally inside a regular expression. */
const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** Runs `effect` with a clipboard whose `writeText` is this one. */
const withClipboard = <A, E, R>(
  writeText: (text: string) => Promise<void>,
  effect: Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const previous = Object.getOwnPropertyDescriptor(globalThis, "navigator");

      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: { clipboard: { writeText } },
      });

      return previous;
    }),
    () => effect,
    (previous) =>
      Effect.sync(() => {
        if (previous === undefined) {
          Reflect.deleteProperty(globalThis, "navigator");
        } else {
          Object.defineProperty(globalThis, "navigator", previous);
        }
      }),
  );

/** A toast layer that keeps every toast it is asked to show. */
const recordedToasts = () => {
  const toasts: { readonly title: string; readonly type?: string | undefined }[] = [];

  return {
    layer: ShowToastCommand.toLayer(
      Effect.succeed((args: { readonly title: string; readonly type?: string | undefined }) =>
        Effect.sync(() => {
          toasts.push({ title: args.title, type: args.type });
        }),
      ),
    ),
    toasts,
  };
};

const sampleRoster = {
  accounts: {
    [wpAccountId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Maple Blog",
      handle: "blog.maple.invalid",
      label: null,
      login: null,
      platform: "wordpress" as const,
      reconnectNeeded: false,
      status: "active" as const,
      tokenExpiresAt: null,
      tokenRenews: true,
    },
    [mastoAccountId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Maple Social",
      handle: "@maple@mastodon.social",
      label: null,
      login: null,
      platform: "mastodon" as const,
      reconnectNeeded: false,
      status: "active" as const,
      tokenExpiresAt: null,
      tokenRenews: true,
    },
  },
};

describe("Workspace Home, Platforms, Blogs, Channels, Agent & Notifications (Effect UI)", () => {
  it.effect(
    "WorkspaceHomePage renders connected count, switches agent client tabs, and replays purely",
    () =>
      Effect.gen(function* () {
        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          noopToast,
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(WorkspaceHomePage, {
            canAskAgent: true,
            canCreate: true,
            locale: "en",
            origin: "https://app.example.invalid",
            workspaceId: wsId,
            workspaceName: "Maple Bakery",
          });

          yield* play.expect(HtmlLocator.role("heading", { name: "Maple Bakery" })).toExist();
          yield* play.expect(Locator.text("2 connected")).toExist();
          // Channels are connected, so the "Get started" block is gone.
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Connect your channels" }))
            .toBeAbsent();
          yield* play.click(HtmlLocator.role("tab", { name: /Cursor/u }));
          yield* play
            .expect(Locator.text(createTranslator("en").t("WorkspaceHome.agents.list.cursor.how")))
            .toExist();

          expect(Story.fromLog(WorkspaceHomePage, play.root.log()).divergence).toBeUndefined();
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "WorkspaceHomePage shows the Get started block while no channel is connected, without a second Connect, and copies a prompt",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const toasts = recordedToasts();
        let copiedText = "";
        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          toasts.layer,
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
          ),
        );

        yield* withClipboard(
          async (text) => {
            copiedText = text;
          },
          Effect.gen(function* () {
            const play = yield* HtmlPlay.make(WorkspaceHomePage, {
              canAskAgent: true,
              canCreate: true,
              locale: "en",
              origin: "https://app.example.invalid",
              workspaceId: wsId,
              workspaceName: "Maple Bakery",
            });

            yield* play
              .expect(HtmlLocator.role("heading", { name: tr.t("WorkspaceHome.channels.title") }))
              .toExist();
            // The block offers to connect a channel; the quick actions don't again.
            yield* play
              .expect(HtmlLocator.role("link", { name: tr.t("WorkspaceHome.channels.connect") }))
              .toHaveCount(1);
            yield* play
              .expect(HtmlLocator.role("link", { name: tr.t("WorkspaceShell.pages.platforms") }))
              .toExist();
            yield* play
              .expect(
                HtmlLocator.role("link", {
                  name: new RegExp(`^${tr.t("WorkspaceShell.pages.newPost")}`, "u"),
                }),
              )
              .toHaveCount(1);

            const label = tr.t("WorkspaceHome.quickstart.agent.prompts.schedule.label");
            yield* play.click(
              HtmlLocator.role("button", {
                name: tr.t("WorkspaceHome.quickstart.agent.copyPrompt", { prompt: label }),
              }),
            );
            yield* play
              .expect(
                HtmlLocator.role("button", {
                  name: tr.t("WorkspaceHome.quickstart.agent.copiedPrompt", { prompt: label }),
                }),
              )
              .toExist();
          }).pipe(Effect.provide(layers)),
        );

        expect(copiedText).toBe(tr.t("WorkspaceHome.quickstart.agent.prompts.schedule.text"));
        expect(toasts.toasts).toStrictEqual([
          { title: tr.t("WorkspaceHome.copied"), type: "success" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("WorkspaceHomePage says so when the clipboard refuses, never Copied", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const toasts = recordedToasts();
      const layers = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        toasts.layer,
        SocialAccountsUI.Roster.toLayer(
          Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
        ),
      );

      yield* withClipboard(
        () => Promise.reject(new Error("NotAllowedError")),
        Effect.gen(function* () {
          const play = yield* HtmlPlay.make(WorkspaceHomePage, {
            canAskAgent: true,
            canCreate: true,
            locale: "en",
            origin: "https://app.example.invalid",
            workspaceId: wsId,
            workspaceName: "Maple Bakery",
          });
          const copySetup = HtmlLocator.role("button", {
            name: tr.t("WorkspaceHome.agents.copy", {
              agent: tr.t("WorkspaceHome.agents.list.claude.name"),
            }),
          });

          yield* play.click(copySetup);
          yield* play.expect(copySetup).toExist();
          yield* play
            .expect(HtmlLocator.role("button", { name: tr.t("WorkspaceHome.copied") }))
            .toBeAbsent();
        }).pipe(Effect.provide(layers)),
      );

      expect(toasts.toasts).toStrictEqual([
        { title: tr.t("WorkspaceHome.copyFailed"), type: "error" },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "WorkspaceHomePage leaves out New post and New chat for a member without them, and never shows the id for the name",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          noopToast,
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(WorkspaceHomePage, {
            canAskAgent: false,
            canCreate: false,
            locale: "en",
            origin: "https://app.example.invalid",
            workspaceId: wsId,
            workspaceName: null,
          });

          // A quick action is named by its label and the line after it.
          const startingWith = (key: string) =>
            HtmlLocator.role("link", { name: new RegExp(`^${tr.t(key)}`, "u") });

          yield* play.expect(startingWith("WorkspaceHome.channels.connect")).toExist();
          yield* play.expect(startingWith("WorkspaceShell.pages.newPost")).toBeAbsent();
          yield* play.expect(startingWith("Agent.newChat")).toBeAbsent();
          // The name isn't known yet: a skeleton, not the workspace's id.
          yield* play.expect(Locator.text(wsId)).toBeAbsent();
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect("PlatformsPage filters platform catalogue live by search input", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const layers = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        SocialAccountsUI.Roster.toLayer(
          Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
        ),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(PlatformsPage, {
          locale: "en",
          workspaceId: wsId,
        });

        yield* play
          .expect(HtmlLocator.role("list", { name: tr.t("WorkspaceShell.pages.platforms") }))
          .toExist();
        yield* play.expect(Locator.attr("data-slot", "data-row")).toExist();
        yield* play.expect(Locator.attr("aria-busy", "true")).toHaveCount(0);

        const connectMastodon = HtmlLocator.role("link", {
          name: tr.t("ChannelsPage.catalogue.connect", { platform: "Mastodon" }),
        });
        yield* play.expect(connectMastodon).toHaveText(tr.t("Platforms.connect"));

        const search = HtmlLocator.placeholder(tr.t("Platforms.searchPlaceholder"));
        yield* play.type(search, "mastodon");
        yield* play.expect(Locator.text("Mastodon")).toExist();
        yield* play.expect(Locator.text("Bluesky")).toBeAbsent();
      }).pipe(Effect.provide(layers));
    }).pipe(Effect.scoped),
  );

  it.effect("PlatformsPage sets aria-busy while the platform roster loads", () =>
    Effect.gen(function* () {
      const layers = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        SocialAccountsUI.Roster.toLayer(Effect.succeed(() => Stream.never)),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(PlatformsPage, {
          locale: "en",
          workspaceId: wsId,
        });

        yield* play
          .expect(Locator.attr("data-slot", "platforms-skeleton"))
          .toHaveAttribute("aria-busy", "true");
      }).pipe(Effect.provide(layers));
    }).pipe(Effect.scoped),
  );

  it.effect("BlogsPage lists blog sites and BlogChannelPage lists articles for that channel", () =>
    Effect.gen(function* () {
      const layers = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        SocialAccountsUI.Roster.toLayer(
          Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
        ),
        BlogsUI.List.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              cursor: null,
              entries: [
                {
                  articleId,
                  createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                  platform: "wordpress" as const,
                  scheduledAt: null,
                  socialAccountId: wpAccountId,
                  status: "draft" as const,
                  title: "Release Notes 2026.12",
                  unpublished: false,
                  workspaceId: wsId,
                },
              ],
            }),
          ),
        ),
      );

      yield* Effect.gen(function* () {
        const blogsPlay = yield* HtmlPlay.make(BlogsPage, {
          locale: "en",
          workspaceId: wsId,
        });

        yield* blogsPlay.expect(Locator.attr("data-slot", "data-list")).toExist();
        yield* blogsPlay.expect(Locator.attr("data-slot", "data-row")).toHaveCount(1);
        yield* blogsPlay.expect(HtmlLocator.role("link", { name: /Maple Blog/u })).toExist();
        // Non-blog social accounts must not appear in the Blogs sites list.
        yield* blogsPlay.expect(Locator.text("Maple Social")).toBeAbsent();

        const tr = createTranslator("en");
        const channelPlay = yield* HtmlPlay.make(BlogChannelPage, {
          channelId: wpAccountId,
          locale: "en",
          workspaceId: wsId,
        });

        // BlogChannelPage does not render a redundant site title strip duplicating the page header.
        yield* channelPlay.expect(Locator.text("Maple Blog")).toBeAbsent();
        yield* channelPlay.expect(Locator.attr("data-slot", "data-list")).toExist();
        yield* channelPlay.expect(Locator.attr("data-slot", "data-row")).toHaveCount(1);
        yield* channelPlay
          .expect(HtmlLocator.role("link", { name: /Release Notes 2026\.12/u }))
          .toExist();

        // Display IconPopover switches grouping to status using per-status
        // data-group sections whose role="list" owns role="listitem" directly
        // (never nesting role="group" inside role="list").
        yield* channelPlay.click(HtmlLocator.role("button", { name: tr.t("Lists.display") }));
        yield* channelPlay.click(HtmlLocator.role("combobox", { name: tr.t("Lists.grouping") }));
        yield* channelPlay.click(HtmlLocator.role("option", { name: tr.t("Lists.groupStatus") }));
        const statusGroup = Locator.attr("data-slot", "data-group");
        yield* channelPlay.expect(statusGroup).toHaveCount(1);
        yield* channelPlay.expect(statusGroup).toHaveAttribute("role", false);
        yield* channelPlay
          .expect(Locator.inside(HtmlLocator.role("list"), HtmlLocator.role("group")))
          .toBeAbsent();
        const groupList = Locator.inside(
          statusGroup,
          HtmlLocator.role("list", { name: tr.t("Articles.list.state.draft") }),
        );
        yield* channelPlay.expect(groupList).toHaveCount(1);
        yield* channelPlay
          .expect(Locator.inside(groupList, HtmlLocator.role("listitem")))
          .toHaveCount(1);

        // Status filter shows active-filters-bar and clears cleanly.
        yield* channelPlay.click(
          HtmlLocator.role("button", { name: tr.t("Articles.list.state.draft") }),
        );
        yield* channelPlay.expect(Locator.attr("data-slot", "active-filters-bar")).toExist();
        yield* channelPlay.click(HtmlLocator.role("button", { name: tr.t("Lists.clear") }));
        yield* channelPlay.expect(Locator.attr("data-slot", "active-filters-bar")).toBeAbsent();
      }).pipe(Effect.provide(layers));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "BlogsPage hides the view-bar Go to Channels CTA while loading and when no website is connected so the empty state holds the single CTA",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");

        // While the roster is still loading, hide the view-bar CTA to avoid an initial flash.
        yield* Effect.gen(function* () {
          const loadingPlay = yield* HtmlPlay.make(BlogsPage, {
            locale: "en",
            workspaceId: wsId,
          });

          yield* loadingPlay.expect(Locator.attr("aria-busy", "true")).toExist();
          yield* loadingPlay
            .expect(
              Locator.inside(
                Locator.attr("data-slot", "view-bar"),
                HtmlLocator.role("link", { name: tr.t("Articles.blogs.connect") }),
              ),
            )
            .toBeAbsent();
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Query.layer(),
            SocialAccountsUI.Roster.toLayer(Effect.succeed(() => Stream.never)),
          ]),
        );

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some({ accounts: {} }) })),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(BlogsPage, {
            locale: "en",
            workspaceId: wsId,
          });

          yield* play
            .expect(HtmlLocator.role("link", { name: tr.t("Articles.blogs.connect") }))
            .toHaveCount(1);
          yield* play
            .expect(
              Locator.inside(
                Locator.attr("data-slot", "view-bar"),
                HtmlLocator.role("link", { name: tr.t("Articles.blogs.connect") }),
              ),
            )
            .toBeAbsent();
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "BlogChannelTitle renders the connected site name in workspaceFrame's location header and falls back to Blog while loading or unknown",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const BlogHeaderMsg = UiSchema.TaggedEnum({ Noop: {} });
        const noop = BlogHeaderMsg.Noop();
        const BlogHeaderHost = Html.component({
          message: BlogHeaderMsg,
          model: Schema.Null,
          name: "BlogHeaderHost",
          props: Schema.Struct({ channelId: Schema.String }),
        }).make({
          init: () => null,
          update: { Noop: ($) => $.model },
          view: (h) =>
            workspaceFrame(
              h,
              {
                accountMenuOpen: false,
                locale: "en",
                mobileMenuOpen: false,
                onCloseAccountMenu: () => noop,
                onCloseMobileMenu: noop,
                onCloseSwitcher: () => noop,
                onCreateWorkspace: noop,
                onOpenAccountMenu: () => noop,
                onOpenMobileMenu: noop,
                onOpenSwitcher: () => noop,
                onRailTooltip: () => noop,
                onSelectAccountAction: () => noop,
                onSelectWorkspace: () => noop,
                onToggleSidebar: noop,
                pageTitleOverride: BlogChannelTitle(h, {
                  key: `blog-title-${h.props.channelId}`,
                  props: { channelId: h.props.channelId, locale: "en", workspaceId: wsId },
                }),
                pathname: `/${wsId}/blogs/${h.props.channelId}`,
                permissions: ["post:read", "post:create"],
                railTooltip: null,
                sidebarCollapsed: false,
                switcherOpen: false,
                tr,
                unreadNotifications: 0,
                user: {
                  activeWorkspaceId: wsId,
                  email: "owner@example.invalid",
                  emailVerified: true,
                  id: userId,
                  impersonatedBy: null,
                  language: "en",
                  name: "Synthetic Owner",
                  role: "user",
                  twoFactorEnabled: false,
                },
                workspaceId: wsId,
                workspaceName: "Maple Studio",
                workspaces: [],
              },
              h.div("articles"),
            ),
        });

        // Resolved connected blog site renders "Blogs › Maple Blog".
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(BlogHeaderHost, { channelId: wpAccountId });

          yield* play
            .expect(
              Locator.inside(
                HtmlLocator.role("navigation", { name: tr.t("WorkspaceShell.breadcrumb") }),
                HtmlLocator.role("link", { name: tr.t("WorkspaceShell.pages.blogs") }),
              ),
            )
            .toExist();
          yield* play
            .expect(HtmlLocator.role("heading", { level: 1, name: "Maple Blog" }))
            .toExist();
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Query.layer(),
            SocialAccountsUI.Roster.toLayer(
              Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
            ),
          ]),
        );

        // Unknown channel falls back to WorkspaceShell.pages.blog ("Blog").
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(BlogHeaderHost, { channelId: "sa_unknown" });

          yield* play
            .expect(
              HtmlLocator.role("heading", { level: 1, name: tr.t("WorkspaceShell.pages.blog") }),
            )
            .toExist();
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Query.layer(),
            SocialAccountsUI.Roster.toLayer(
              Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
            ),
          ]),
        );

        // Loading roster falls back cleanly to "Blog".
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(BlogHeaderHost, { channelId: wpAccountId });

          yield* play
            .expect(
              HtmlLocator.role("heading", { level: 1, name: tr.t("WorkspaceShell.pages.blog") }),
            )
            .toExist();
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Query.layer(),
            SocialAccountsUI.Roster.toLayer(Effect.succeed(() => Stream.never)),
          ]),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "NewChannelPage filters the catalogue, guards unknown platforms, and never crashes when location is absent",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          Router.memory({ routes: AppRoute, url: `/${wsId}/channels/new` }),
          StartChannelConnectCommand.toLayer(Effect.succeed(unexpected)),
        );

        yield* Effect.gen(function* () {
          // Catalogue mode (platform: null) filters known platforms cleanly and survives SSR/headless without globalThis.location.
          const cataloguePlay = yield* HtmlPlay.make(NewChannelPage, {
            locale: "en",
            platform: null,
            reconnectAccountId: null,
            workspaceId: wsId,
          });

          // Each card is one link named "Connect <platform>", in a section
          // headed by its kind of channel.
          yield* cataloguePlay
            .expect(HtmlLocator.role("heading", { name: tr.t("ChannelsPage.catalogue.title") }))
            .toExist();
          yield* cataloguePlay
            .expect(
              HtmlLocator.role("heading", {
                name: tr.t("ChannelsPage.catalogue.section", { category: "chat" }),
              }),
            )
            .toExist();
          yield* cataloguePlay
            .expect(HtmlLocator.role("link", { name: "Connect Bluesky" }))
            .toHaveAttribute("href", `/${wsId}/channels/new/bluesky`);

          const search = HtmlLocator.role("searchbox", {
            name: tr.t("ChannelsPage.catalogue.search"),
          });
          yield* cataloguePlay.type(search, "mastodon");
          yield* cataloguePlay
            .expect(HtmlLocator.role("link", { name: "Connect Mastodon" }))
            .toExist();
          yield* cataloguePlay
            .expect(HtmlLocator.role("link", { name: "Connect Bluesky" }))
            .toBeAbsent();
          // A kind with no match hides.
          yield* cataloguePlay
            .expect(
              HtmlLocator.role("heading", {
                name: tr.t("ChannelsPage.catalogue.section", { category: "chat" }),
              }),
            )
            .toBeAbsent();

          // A search that matches nothing shows the list empty state.
          const emptyPlay = yield* HtmlPlay.make(NewChannelPage, {
            locale: "en",
            platform: null,
            reconnectAccountId: null,
            workspaceId: wsId,
          });
          yield* emptyPlay.type(search, "zzz-nothing");
          yield* emptyPlay
            .expect(
              HtmlLocator.role("heading", { name: tr.t("ChannelsPage.catalogue.noMatchTitle") }),
            )
            .toExist();
          yield* emptyPlay
            .expect(HtmlLocator.role("link", { name: "Connect Mastodon" }))
            .toBeAbsent();
          // The miss is said in the page's polite live region.
          yield* emptyPlay
            .expect(HtmlLocator.role("status"))
            .toHaveText(new RegExp(tr.t("ChannelsPage.catalogue.noMatchTitle"), "u"));
          // Clear search brings every card back.
          yield* emptyPlay.click(
            HtmlLocator.role("button", { name: tr.t("ChannelsPage.catalogue.clearSearch") }),
          );
          yield* emptyPlay.expect(HtmlLocator.role("link", { name: "Connect Mastodon" })).toExist();
          yield* emptyPlay.expect(HtmlLocator.role("status")).toHaveText("");
          // Accents and case aside, a kind of channel finds its platforms.
          yield* emptyPlay.type(search, "CHÂTS");
          yield* emptyPlay.expect(HtmlLocator.role("link", { name: "Connect Slack" })).toExist();
          yield* emptyPlay
            .expect(HtmlLocator.role("link", { name: "Connect Mastodon" }))
            .toBeAbsent();

          // Unknown platform shows refusal alert instead of crashing.
          const unknownPlay = yield* HtmlPlay.make(NewChannelPage, {
            locale: "en",
            platform: "unknown-network",
            reconnectAccountId: null,
            workspaceId: wsId,
          });
          yield* unknownPlay.expect(Locator.text(tr.t("ChannelsPage.catalogue.unknown"))).toExist();

          // Known platform under headless/SSR (no globalThis.location) settles cleanly with loadFailed alert instead of RootCrashed.
          const mastodonPlay = yield* HtmlPlay.make(NewChannelPage, {
            locale: "en",
            platform: "mastodon",
            reconnectAccountId: null,
            workspaceId: wsId,
          });
          yield* mastodonPlay.expect(Locator.text(tr.t("PlatformConnect.loadFailed"))).toExist();
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ChannelsPage gates disconnect behind confirmation dialog and preserves commandId on Unknown retry",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const disconnectCalls: Array<{
          readonly accountId: string;
          readonly commandId: string | undefined;
        }> = [];
        let attempts = 0;

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          Router.memory({ routes: AppRoute, url: `/${wsId}/channels` }),
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
          ),
          SocialAccountsUI.DisableAccount.toLayer(Effect.succeed(unexpected)),
          SocialAccountsUI.EnableAccount.toLayer(Effect.succeed(unexpected)),
          SocialAccountsUI.RenameAccount.toLayer(Effect.succeed(unexpected)),
          SocialAccountsUI.DisconnectAccount.toLayer(
            Effect.succeed((args) => {
              disconnectCalls.push({
                accountId: args.input.accountId,
                commandId: args.commandId,
              });
              attempts += 1;

              if (attempts === 1) {
                return Effect.fail({
                  _tag: "Unknown" as const,
                  commandId: "cmd-disconnect-chan-99",
                });
              }

              return Effect.succeed({
                commandId: args.commandId ?? "cmd-disconnect-chan-99",
                commits: [],
                receipt: { stream: "social-accounts", version: 2 },
                reply: undefined,
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(ChannelsPage, {
            locale: "en",
            workspaceId: wsId,
          });

          yield* play.expect(Locator.text("Maple Social")).toExist();

          // Filter to Mastodon so only one row (and one ⋯ menu) is mounted.
          yield* play.type(HtmlLocator.role("searchbox"), "Maple Social");
          yield* play.expect(Locator.text("Maple Blog")).toBeAbsent();

          // Disconnect is in the row's ⋯ menu, and asks first.
          yield* play.click(
            HtmlLocator.role("button", {
              name: tr.t("ChannelsPage.moreActionsFor", { channel: "Maple Social" }),
            }),
          );
          yield* play.click(
            HtmlLocator.role("menuitem", { name: tr.t("ChannelsPage.disconnect") }),
          );
          yield* play.expect(HtmlLocator.role("alertdialog")).toExist();
          expect(disconnectCalls).toHaveLength(0);

          yield* play.click(
            Locator.inside(
              HtmlLocator.role("alertdialog"),
              HtmlLocator.role("button", { name: tr.t("ChannelsPage.disconnect") }),
            ),
          );
          yield* play.expect(HtmlLocator.role("alert")).toExist();

          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(disconnectCalls).toEqual([
            { accountId: mastoAccountId, commandId: undefined },
            { accountId: mastoAccountId, commandId: "cmd-disconnect-chan-99" },
          ]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  const agentPageLayers = (
    startedIds: string[],
    sentMessages: Array<{ readonly conversationId: string; readonly text: string }>,
  ) =>
    Layer.mergeAll(
      TestHost.layer(),
      Query.layer(),
      Router.memory({ routes: AppRoute, url: `/${wsId}/agent` }),
      noopToast,
      fixedSuffix,
      AgentUI.History.toLayer(
        Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
      ),
      AgentUI.PersonalSkills.toLayer(
        Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
      ),
      AgentUI.WorkspaceSkills.toLayer(
        Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
      ),
      AgentUI.Details.toLayer(
        Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
      ),
      AgentUI.ApproveChange.toLayer(Effect.succeed(unexpected)),
      AgentUI.DeleteConversation.toLayer(Effect.succeed(unexpected)),
      AgentUI.RejectChange.toLayer(Effect.succeed(unexpected)),
      AgentUI.RenameConversation.toLayer(Effect.succeed(unexpected)),
      AgentUI.StarConversation.toLayer(Effect.succeed(unexpected)),
      AgentUI.StartConversation.toLayer(
        Effect.succeed(({ input }) => {
          startedIds.push(input.conversationId);

          return Effect.succeed({
            commandId: "cmd-agent-start-1",
            commits: [],
            receipt: { stream: "agent", version: 1 },
            reply: { messages: 0, starred: false, title: null },
          });
        }),
      ),
      AgentUI.SendMessage.toLayer(
        Effect.succeed(({ input }) => {
          sentMessages.push({
            conversationId: input.conversationId,
            text: input.text,
          });

          return Effect.succeed({
            commandId: "cmd-agent-msg-1",
            commits: [],
            receipt: { stream: "agent", version: 2 },
            reply: { messages: 1, starred: false, title: null },
          });
        }),
      ),
    );

  it.effect(
    "AgentPage mounts desk history, starts a conversation, and sends the initial prompt",
    () =>
      Effect.gen(function* () {
        const startedIds: string[] = [];
        const sentMessages: Array<{ readonly conversationId: string; readonly text: string }> = [];

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(AgentPage, {
            chatId: null,
            locale: "en",
            userId,
            workspaceId: wsId,
          });

          const promptBox = HtmlLocator.role("textbox");
          yield* play.type(promptBox, "Draft three LinkedIn launch posts.");
          yield* play.click(HtmlLocator.role("button", { name: /Send/u }));

          expect(startedIds).toHaveLength(1);
          expect(sentMessages).toEqual([
            {
              conversationId: startedIds[0]!,
              text: "Draft three LinkedIn launch posts.",
            },
          ]);
        }).pipe(Effect.provide(agentPageLayers(startedIds, sentMessages)));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "AgentPage: a suggestion row fills the composer and never sends; Send stays disabled until there is text",
    () =>
      Effect.gen(function* () {
        const startedIds: string[] = [];
        const sentMessages: Array<{ readonly conversationId: string; readonly text: string }> = [];
        const tr = createTranslator("fr");

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(AgentPage, {
            chatId: null,
            locale: "fr",
            userId,
            workspaceId: wsId,
          });

          const composer = HtmlLocator.role("textbox", { name: tr.t("Agent.composerLabel") });
          const send = HtmlLocator.role("button", { name: tr.t("Agent.send") });

          yield* play.expect(send).toBeDisabled();
          yield* play
            .expect(HtmlLocator.role("list", { name: tr.t("Agent.examples.title") }))
            .toExist();

          // The row's name is its whole text: the title and the description.
          yield* play.click(
            HtmlLocator.role("button", {
              name: new RegExp(`^${literally(tr.t("Agent.examples.comments.title"))}`, "u"),
            }),
          );

          yield* play.expect(composer).toHaveValue(tr.t("Agent.examples.comments.prompt"));
          expect(startedIds).toEqual([]);
          expect(sentMessages).toEqual([]);
          yield* play.expect(send).toBeDisabled(false);

          yield* play.click(send);

          expect(sentMessages).toEqual([
            {
              conversationId: startedIds[0]!,
              text: tr.t("Agent.examples.comments.prompt"),
            },
          ]);
        }).pipe(Effect.provide(agentPageLayers(startedIds, sentMessages)));
      }).pipe(Effect.scoped),
  );

  it.effect("AgentPage composer: Enter sends, Shift+Enter and an input method's Enter don't", () =>
    Effect.gen(function* () {
      const startedIds: string[] = [];
      const sentMessages: Array<{ readonly conversationId: string; readonly text: string }> = [];
      const tr = createTranslator("en");

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AgentPage, {
          chatId: null,
          locale: "en",
          userId,
          workspaceId: wsId,
        });

        const composer = HtmlLocator.role("textbox", { name: tr.t("Agent.composerLabel") });

        yield* play.type(composer, "Plan next week's posts.");
        // Shift+Enter is a new line; Enter that ends a composition only
        // confirms the text. Neither sends.
        yield* play.keydown(composer, "Enter", { shift: true });
        yield* play.expectIgnored();
        yield* play.keydown(composer, "Enter", { composing: true });
        yield* play.expectIgnored();
        expect(startedIds).toEqual([]);
        expect(sentMessages).toEqual([]);

        yield* play.keydown(composer, "Enter");
        expect(sentMessages).toEqual([
          { conversationId: startedIds[0]!, text: "Plan next week's posts." },
        ]);
      }).pipe(Effect.provide(agentPageLayers(startedIds, sentMessages)));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "NotificationsPage filters unread notices and preserves exact commandId on Unknown MarkAllRead retry",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const markAllIds: Array<string | undefined> = [];
        let attempts = 0;

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
          ),
          AccessUI.Workspaces.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                workspaces: [
                  {
                    name: "Maple Studio",
                    role: "owner" as const,
                    slug: Slug.make("maple-studio"),
                    twoStepRequired: false,
                    workspaceId: wsId,
                  },
                ],
              }),
            ),
          ),
          NotificationsUI.List.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                cursor: null,
                entries: [
                  {
                    issuedAt: DateTime.makeUnsafe("2026-12-08T09:00:00Z"),
                    kind: {
                      _tag: "CommentsReceived" as const,
                      count: 2,
                      postId: null,
                      threadId: "thr_synthetic_1",
                    },
                    noticeId: noticeUnreadId,
                    read: false,
                    workspaceId: wsId,
                  },
                  {
                    issuedAt: DateTime.makeUnsafe("2026-12-07T09:00:00Z"),
                    kind: {
                      _tag: "MessagesReceived" as const,
                      conversationId: "conv_synthetic_1",
                      count: 1,
                      socialAccountId: mastoAccountId,
                    },
                    noticeId: noticeReadId,
                    read: true,
                    workspaceId: wsId,
                  },
                ],
              }),
            ),
          ),
          NotificationsUI.MarkRead.toLayer(Effect.succeed(unexpected)),
          NotificationsUI.MarkAllRead.toLayer(
            Effect.succeed((args) => {
              markAllIds.push(args.commandId);
              attempts += 1;

              if (attempts === 1) {
                return Effect.fail({
                  _tag: "Unknown" as const,
                  commandId: "cmd-mark-all-77",
                });
              }

              return Effect.succeed({
                commandId: args.commandId ?? "cmd-mark-all-77",
                commits: [],
                receipt: { stream: "notifications", version: 2 },
                reply: { read: [], readUpTo: DateTime.makeUnsafe("2026-12-08T10:00:00Z") },
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(NotificationsPage, {
            locale: "en",
            userId,
            workspaceId: wsId,
          });

          const commentsTitle = tr.t("Notices.event.CommentsReceived", {
            count: 2,
            workspace: "Maple Studio",
          });
          const messagesTitle = tr.t("Notices.event.MessagesReceived", {
            channel: "Maple Social",
            count: 1,
            workspace: "Maple Studio",
          });

          // Both unread and read notices appear under "All", with uiBadge on the unread row.
          yield* play.expect(Locator.text(commentsTitle)).toExist();
          yield* play.expect(Locator.text(messagesTitle)).toExist();
          yield* play.expect(Locator.attr("data-slot", "badge")).toExist();

          // Filtering to "Unread" hides the already-read notice.
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Notices.page.unread") }));
          yield* play.expect(Locator.text(commentsTitle)).toExist();
          yield* play.expect(Locator.text(messagesTitle)).toBeAbsent();

          // MarkAllRead fails with Unknown -> Retry preserves exact commandId.
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Notices.page.markAllRead") }));
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(markAllIds).toEqual([undefined, "cmd-mark-all-77"]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "NotificationsPage renders variant='page' when empty, variant='list' when filtered empty, and aria-busy while loading",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const baseLayers = Layer.mergeAll(
          TestHost.layer(),
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
          ),
          AccessUI.Workspaces.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                workspaces: [
                  {
                    name: "Maple Studio",
                    role: "owner" as const,
                    slug: Slug.make("maple-studio"),
                    twoStepRequired: false,
                    workspaceId: wsId,
                  },
                ],
              }),
            ),
          ),
          NotificationsUI.MarkRead.toLayer(Effect.succeed(unexpected)),
          NotificationsUI.MarkAllRead.toLayer(Effect.succeed(unexpected)),
        );

        // 1. Completely empty page -> variant="page" empty state (with illustration).
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(NotificationsPage, {
            locale: "en",
            userId,
            workspaceId: wsId,
          });

          yield* play
            .expect(Locator.attr("data-slot", "empty-state"))
            .toHaveAttribute("data-variant", "page");
          yield* play.expect(Locator.attr("data-slot", "empty-state-illustration")).toExist();
        }).pipe(
          Effect.provide([
            baseLayers,
            Query.layer(),
            NotificationsUI.List.toLayer(
              Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] })),
            ),
          ]),
        );

        // 2. Has read notifications, filtered to Unread -> variant="list" text-only empty state.
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(NotificationsPage, {
            locale: "en",
            userId,
            workspaceId: wsId,
          });

          yield* play.click(HtmlLocator.role("button", { name: tr.t("Notices.page.unread") }));
          yield* play
            .expect(Locator.attr("data-slot", "empty-state"))
            .toHaveAttribute("data-variant", "list");
          yield* play.expect(Locator.attr("data-slot", "empty-state-illustration")).toBeAbsent();
        }).pipe(
          Effect.provide([
            baseLayers,
            Query.layer(),
            NotificationsUI.List.toLayer(
              Effect.succeed(() =>
                Effect.succeed({
                  cursor: null,
                  entries: [
                    {
                      issuedAt: DateTime.makeUnsafe("2026-12-07T09:00:00Z"),
                      kind: {
                        _tag: "MessagesReceived" as const,
                        conversationId: "conv_synthetic_1",
                        count: 1,
                        socialAccountId: mastoAccountId,
                      },
                      noticeId: noticeReadId,
                      read: true,
                      workspaceId: wsId,
                    },
                  ],
                }),
              ),
            ),
          ]),
        );

        // 3. Initial loading state marks the skeleton container aria-busy="true".
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(NotificationsPage, {
            locale: "en",
            userId,
            workspaceId: wsId,
          });

          yield* play.expect(Locator.attr("aria-busy", "true")).toExist();
        }).pipe(
          Effect.provide([
            baseLayers,
            Query.layer(),
            NotificationsUI.List.toLayer(Effect.succeed(() => Effect.never)),
          ]),
        );
      }).pipe(Effect.scoped),
  );
});
