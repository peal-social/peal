import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Bell, ListFilter, PanelRight, Plus, SlidersHorizontal, Sparkles } from "lucide";
import { AuthProvider } from "#auth/AuthProvider";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import {
  activeSectionOf,
  AppRoute,
  DEFAULT_WORKSPACE,
  sectionHref,
  workspaceSlugOf,
  WorkspaceSectionSchema,
  type AppRouteValue,
} from "#routes";
import { LoginScreen } from "#screens/LoginScreen";
import { PostsPreviewScreen } from "#screens/PostsPreview";
import { AppShell } from "#shell/AppShell";
import { SidebarDrawerTrigger } from "#shell/Navigation";
import { ShellUiMessage, ShellUiProvider, ThemeProvider } from "#shell/providers";
import { sectionSpecById } from "#shell/sections";
import { Avatar } from "#ui/avatar";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import { Empty } from "#ui/empty";
import { EmptyPostsIllustration } from "#ui/empty-illustrations";
import { Kbd } from "#ui/kbd";

const PlaceholderProps = Schema.Struct({
  section: WorkspaceSectionSchema,
  workspace: Schema.String,
});

const PlaceholderMessage = UiSchema.TaggedEnum({
  SelectedTab: { tab: Schema.Literals(["all", "scheduled", "drafts"]) },
  OpenedPalette: {},
});

const tabs = [
  { id: "all", label: "All posts" },
  { id: "scheduled", label: "Scheduled" },
  { id: "drafts", label: "Drafts" },
] as const;

/**
 * Clean workspace screen placeholder rendered inside `AppShell`'s `main` slot.
 * Replaced screen-by-screen starting with the reusable Collection Engine (PR #4)
 * and flagship Posts screen (PR #6).
 */
const WorkspacePlaceholderScreen = Html.component({
  name: "WorkspacePlaceholderScreen",
  props: PlaceholderProps,
  model: Schema.Struct({ tab: Schema.Literals(["all", "scheduled", "drafts"]) }),
  message: PlaceholderMessage,
}).make({
  init: () => ({ tab: "all" }),
  update: {
    SelectedTab: ($, { tab }) => $.evolve({ tab }),
    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),
  },
  view: (h, model) => {
    const title = t(sectionSpecById[h.props.section].labelKey);
    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      // 2-tier 87.5px collection header (44px Row 1 + 43.5px Row 2)
      h.header.class("flex shrink-0 flex-col bg-canvas").children(
        h.div
          .class("flex h-[44px] items-center justify-between border-b-[0.5px] border-hairline px-2")
          .children(
            h.div
              .class("flex items-center gap-1.5")
              .children(
                SidebarDrawerTrigger(h, { key: "sidebar-trigger" }),
                h.h1.class("m-0 pl-1 text-[13px] font-medium text-ink-primary").children(title),
              ),
            h.div.class("flex items-center gap-1").children(
              Button(h, { variant: "pill-ghost", size: "icon-pill" })
                .attr("aria-label", t("nav.notifications"))
                .children(icon(h, Bell)),
              Button(h, {
                variant: "pill-ghost",
                size: "pill",
                onPress: PlaceholderMessage.OpenedPalette(),
              }).children(
                icon(h, Plus),
                h.span.class("sr-only desktop:not-sr-only").children(t("posts.new")),
              ),
            ),
          ),
        h.div.class("flex h-[43.5px] items-center justify-between gap-2 px-2").children(
          h.div.class("flex items-center gap-1").children(
            ...tabs.map((item) =>
              Button(h, {
                variant: model.tab === item.id ? "pill-active" : "pill",
                size: "pill",
                onPress: PlaceholderMessage.SelectedTab({ tab: item.id }),
              })
                .attr("aria-pressed", model.tab === item.id ? "true" : "false")
                .children(item.label),
            ),
          ),
          h.div
            .class("flex items-center gap-1.5")
            .children(
              Button(h, { variant: "pill", size: "icon-pill" })
                .attr("aria-label", t("common.filter"))
                .children(icon(h, ListFilter)),
              Button(h, { variant: "pill", size: "icon-pill" })
                .attr("aria-label", t("common.display"))
                .children(icon(h, SlidersHorizontal)),
              Button(h, { variant: "pill", size: "icon-pill" })
                .attr("aria-label", t("common.inspector"))
                .children(icon(h, PanelRight)),
              Button(h, { variant: "pill", size: "pill" }).children(
                icon(h, Sparkles),
                t("nav.agent"),
              ),
            ),
        ),
      ),
      h.div.class("flex flex-1 flex-col overflow-y-auto pb-24 tablet:pb-8").children(
        h.div
          .class(
            "mx-2 flex h-9 items-center justify-between rounded-control bg-surface-subtle px-3",
          )
          .children(
            h.div
              .class("flex items-center gap-2")
              .children(
                h.span.class("text-[13px] font-medium text-ink-primary").children(title),
                h.span.class("text-xs text-ink-tertiary tabular-nums").children("1"),
              ),
            h.div
              .class("flex items-center gap-1")
              .children(Kbd(h).children("⌘"), Kbd(h).children("K")),
          ),
        h.div
          .class(
            "mx-2 mt-1 flex h-11 items-center justify-between gap-3 rounded-control px-3 " +
              "hover:bg-surface-active",
          )
          .children(
            h.div
              .class("flex min-w-0 items-center gap-2.5")
              .children(
                h.span
                  .class("shrink-0 text-[13px] font-[450] tracking-[-0.02em] text-ink-tertiary")
                  .children("PEAL-104"),
                h.span
                  .class("truncate text-[13px] font-medium text-ink-primary")
                  .children("Spring product launch carousel across channels"),
              ),
            h.div
              .class("hidden items-center gap-2 tablet:flex")
              .children(
                Badge(h).children(BadgeDot(h, "#36b37e"), "Ready"),
                Badge(h, { variant: "brand" }).children("Campaign"),
                Avatar(h, { key: "author-1", name: "Alex Martin" }),
              ),
          ),
        Empty(h, {
          illustration: EmptyPostsIllustration(h),
          title: `${title} workspace ready`,
          description: `Route /${h.props.workspace}/${h.props.section} mounted inside the inset workspace shell.`,
        }),
      ),
    );
  },
});

const AppRootProps = Schema.Struct({
  route: AppRoute,
});

const AppRootMessage = UiSchema.TaggedEnum({
  Navigated: { route: AppRoute },
});

export const App = Html.component({
  name: "PealAppRoot",
  props: AppRootProps,
  model: Schema.Struct({ route: AppRoute }),
  message: AppRootMessage,
}).make({
  init: ({ props }) => ({ route: props.route }),
  update: {
    Navigated: ($, { route }) => $.evolve({ route }),
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppRootMessage.Navigated({ route })),
  ],
  view: (h, model) => {
    const route: AppRouteValue = model.route;

    const standaloneCard = (
      title: string,
      description: string,
      action?: { readonly href: string; readonly label: string },
    ) =>
      h.main
        .id("main-content")
        .attrs({ tabindex: "-1" })
        .class("flex h-dvh w-full items-center justify-center bg-chrome p-6 outline-none")
        .children(
          h.div
            .class(
              "w-full max-w-sm rounded-canvas border-[0.5px] border-hairline bg-canvas p-6 shadow-canvas",
            )
            .children(
              h.h1.class("m-0 text-base font-medium text-ink-primary").children(title),
              h.p.class("mt-1.5 text-[13px] text-ink-tertiary").children(description),
              action === undefined
                ? undefined
                : h.a
                    .attrs({ href: action.href })
                    .class(
                      "mt-4 inline-flex h-7 items-center rounded-full bg-surface-control px-3 " +
                        "text-xs font-medium text-ink-primary no-underline shadow-pill-ring " +
                        "hover:bg-surface-active",
                    )
                    .children(action.label),
            ),
        );

    const renderRoute = () => {
      switch (route._tag) {
        case "Login":
          return LoginScreen(h, { key: "login-screen" });
        case "ConnectCallback":
          return standaloneCard(
            t("route.callbackTitle"),
            t("route.callbackDescription", { platform: route.params.platform }),
          );
        case "Review":
          return standaloneCard(t("route.reviewTitle"), t("route.reviewDescription"));
        case "DataDeletion":
          return standaloneCard(
            t("route.dataDeletionTitle"),
            t("route.dataDeletionDescription", { code: route.params.code }),
          );
        case "NotFound":
          return standaloneCard(t("notFound.title"), t("notFound.description"), {
            href: sectionHref(DEFAULT_WORKSPACE, "posts"),
            label: t("notFound.backHome"),
          });
        default:
          break;
      }

      const workspace = workspaceSlugOf(route);
      const activeSection = activeSectionOf(route) ?? "posts";
      const postsSearch = route._tag === "WorkspacePosts" ? route.search : undefined;

      return ShellUiProvider(h, {
        key: "shell-ui-provider",
        view: () =>
          AppShell(h, {
            key: "app-shell",
            props: {
              workspace,
              activeSection,
              unreadInbox: true,
            },
            slots: {
              main:
                activeSection === "posts"
                  ? PostsPreviewScreen(h, {
                      key: `screen-${workspace}-posts`,
                      props: {
                        workspace,
                        ...(postsSearch?.view === undefined
                          ? {}
                          : { initialView: postsSearch.view }),
                        ...(postsSearch?.filter === undefined
                          ? {}
                          : { initialFilter: postsSearch.filter }),
                      },
                    })
                  : WorkspacePlaceholderScreen(h, {
                      key: `screen-${workspace}-${activeSection}`,
                      props: { workspace, section: activeSection },
                    }),
            },
          }),
      });
    };

    return ThemeProvider(h, {
      key: "theme-provider",
      view: () =>
        AuthProvider(h, {
          key: "auth-provider",
          view: () => h.div.class("contents").children(renderRoute()),
        }),
    });
  },
});

export const defaultRoute: AppRouteValue = AppRoute.WorkspacePosts({
  params: { workspace: DEFAULT_WORKSPACE },
  search: {},
});
