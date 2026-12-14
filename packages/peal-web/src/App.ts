import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { AuthProvider } from "#auth/AuthProvider";
import { t } from "#lib/i18n";
import {
  activeSectionOf,
  AppRoute,
  DEFAULT_WORKSPACE,
  sectionHref,
  workspaceSlugOf,
  type AppRouteValue,
} from "#routes";
import { ConnectCallbackScreen } from "#screens/ConnectCallbackScreen";
import { LoginScreen } from "#screens/LoginScreen";
import { ThemeProvider } from "#shell/providers";
import { buttonVariants } from "#ui/button";
import { Card } from "#ui/card";
import { PealToastViewport, ToastProvider } from "#ui/toast";
import { WorkspaceGate } from "#workspace/WorkspaceGate";

const AppRootProps = Schema.Struct({
  route: AppRoute,
});

const AppRootMessage = UiSchema.TaggedEnum({
  Navigated: { route: AppRoute },
});

/**
 * Isolated app body mounted as a single normal component inside `ToastProvider`
 * so adding, hovering, or dismissing toasts never re-renders the active screen.
 */
const AppContent = Html.component({
  name: "PealAppContent",
  props: AppRootProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const route: AppRouteValue = h.props.route;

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
          Card(h, { class: "w-full max-w-sm p-6" }).children(
            h.h1.class("m-0 text-base font-medium text-ink-primary").children(title),
            h.p.class("mt-1.5 text-[13px] text-ink-tertiary").children(description),
            action !== undefined &&
              h.a
                .attrs({ href: action.href })
                .class(
                  buttonVariants({
                    variant: "pill",
                    size: "pill",
                    class: "mt-4 self-start text-ink-primary",
                  }),
                )
                .children(action.label),
          ),
        );

    const renderWorkspace = () => {
      const routeSlug = workspaceSlugOf(route);
      const activeSection = activeSectionOf(route) ?? "posts";
      const sectionView =
        route._tag === "WorkspacePosts" ||
        route._tag === "WorkspaceBlogs" ||
        route._tag === "WorkspaceChannels" ||
        route._tag === "WorkspaceInbox" ||
        route._tag === "WorkspaceMedia" ||
        route._tag === "WorkspaceAnalytics" ||
        route._tag === "WorkspaceAds" ||
        route._tag === "WorkspaceAutomations" ||
        route._tag === "WorkspaceSettings"
          ? route.search.view
          : undefined;
      const sectionFilter =
        route._tag === "WorkspacePosts" ||
        route._tag === "WorkspaceBlogs" ||
        route._tag === "WorkspaceChannels" ||
        route._tag === "WorkspaceInbox" ||
        route._tag === "WorkspaceMedia" ||
        route._tag === "WorkspaceAnalytics"
          ? route.search.filter
          : undefined;
      const sectionLayout = route._tag === "WorkspacePosts" ? route.search.layout : undefined;
      const sectionCalView = route._tag === "WorkspacePosts" ? route.search.calView : undefined;
      const sectionDate = route._tag === "WorkspacePosts" ? route.search.date : undefined;

      return WorkspaceGate(h, {
        key: "workspace-gate",
        props: {
          routeSlug,
          activeSection,
          ...(sectionView === undefined ? {} : { sectionView }),
          ...(sectionLayout === undefined ? {} : { sectionLayout }),
          ...(sectionCalView === undefined ? {} : { sectionCalView }),
          ...(sectionDate === undefined ? {} : { sectionDate }),
          ...(sectionFilter === undefined ? {} : { sectionFilter }),
        },
      });
    };

    return Match.value(route).pipe(
      Match.tagsExhaustive({
        Login: () => LoginScreen(h, { key: "login-screen" }),
        ConnectCallback: (cb) =>
          ConnectCallbackScreen(h, {
            key: `connect-callback-${cb.params.platform}-${cb.search.state ?? "none"}`,
            props: {
              platform: cb.params.platform,
              ...(cb.search.state === undefined ? {} : { state: cb.search.state }),
              ...(cb.search.code === undefined ? {} : { code: cb.search.code }),
              ...(cb.search.error === undefined ? {} : { error: cb.search.error }),
              ...(cb.search.iss === undefined ? {} : { iss: cb.search.iss }),
            },
          }),
        Review: () => standaloneCard(t("route.reviewTitle"), t("route.reviewDescription")),
        DataDeletion: (dd) =>
          standaloneCard(
            t("route.dataDeletionTitle"),
            t("route.dataDeletionDescription", { code: dd.params.code }),
          ),
        NotFound: () =>
          standaloneCard(t("notFound.title"), t("notFound.description"), {
            href: sectionHref(DEFAULT_WORKSPACE, "posts"),
            label: t("notFound.backHome"),
          }),
        WorkspaceHome: renderWorkspace,
        WorkspacePosts: renderWorkspace,
        WorkspaceBlogs: renderWorkspace,
        WorkspaceInbox: renderWorkspace,
        WorkspaceChannels: renderWorkspace,
        WorkspaceMedia: renderWorkspace,
        WorkspaceAnalytics: renderWorkspace,
        WorkspaceAds: renderWorkspace,
        WorkspaceAutomations: renderWorkspace,
        WorkspaceAgent: renderWorkspace,
        WorkspaceSettings: renderWorkspace,
      }),
    );
  },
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
  view: (h, model) =>
    ThemeProvider(h, {
      key: "theme-provider",
      view: () =>
        AuthProvider(h, {
          key: "auth-provider",
          view: () =>
            ToastProvider(h, {
              key: "toast-provider",
              props: {
                timeout: 4000,
                limit: 3,
                swipeDirections: ["right", "down"],
              },
              view: (toastProvider) =>
                h.div
                  .class("h-dvh w-full")
                  .children(
                    AppContent(h, { key: "app-content", props: { route: model.route } }),
                    PealToastViewport(h, toastProvider),
                  ),
            }),
        }),
    }),
});

export const defaultRoute: AppRouteValue = AppRoute.WorkspacePosts({
  params: { workspace: DEFAULT_WORKSPACE },
  search: {},
});
