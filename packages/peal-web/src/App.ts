import { Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Head, Router, UiSchema } from "effect/ui";
import { Html, HtmlHead } from "effect/ui/html";
import { uiAlert, uiLinkButton } from "peal-ui/effect/primitives";
import { withToasts } from "peal-ui/effect/toast";
import { setActiveWorkspaceHeader } from "#api/domain-ui.ts";
import { CurrentSessionQuery, effectiveLocale, SignOutCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AdsPage } from "#pages/ads.ts";
import { AgentPage } from "#pages/agent.ts";
import { AnalyticsPage } from "#pages/analytics.ts";
import {
  ConfirmEmailPage,
  ForgotPasswordPage,
  InvitationPage,
  LoginPage,
  ResetPasswordPage,
  SignupPage,
} from "#pages/auth.ts";
import {
  BillingPage,
  NotificationsPage,
  renderStudioEditorPage,
} from "#pages/billing-notifications-studio.ts";
import { ArticleEditorPage, BlogChannelPage, BlogsPage } from "#pages/blogs.ts";
import { ChannelsPage, NewChannelPage } from "#pages/channels.ts";
import { PlatformsPage, WorkspaceHomePage } from "#pages/home.ts";
import { InboxPage } from "#pages/inbox.ts";
import { MediaPage } from "#pages/media.ts";
import { PostComposerPage, PostDetailPage, PostImportPage, PostsPage } from "#pages/posts.ts";
import {
  ConnectLinkPage,
  CreateWorkspaceComponent,
  DevicePage,
  renderConnectCallbackPage,
  renderContractPage,
  renderDataDeletionPage,
  renderOAuthPage,
  renderReviewPage,
  renderSetupChannelsPage,
} from "#pages/public.ts";
import {
  AccountPreferencesPage,
  AccountSecurityPage,
  AuditLogSettingsPage,
  GeneralSettingsPage,
  MembersSettingsPage,
  NotificationSettingsPage,
  renderAccountProfilePage,
  renderGenericSettingsPage,
  ShortLinksSettingsPage,
  TagsSettingsPage,
  WebhooksSettingsPage,
} from "#pages/settings.ts";
import { plainFrame, setupFrame, workspaceFrame } from "#pages/shell.ts";
import { renderStaffPage } from "#pages/staff.ts";
import { AppRoute, localizePath, unwrapLocaleRoute } from "#routes.ts";

const AppMsg = UiSchema.TaggedEnum({
  ClickedSignOut: {},
  ClosedAgentPanel: {},
  Navigated: { route: AppRoute },
  ToggledAgentPanel: {},
  ToggledMobileMenu: {},
});

const workspaceIdOf = (route: typeof AppRoute.Type): string | null =>
  "params" in route &&
  typeof route.params === "object" &&
  route.params !== null &&
  "workspaceId" in route.params &&
  typeof route.params.workspaceId === "string"
    ? route.params.workspaceId
    : null;

const defaultPermissions: readonly string[] = [
  "ads:read",
  "analytics:read",
  "apiKey:read",
  "assistant:configure",
  "assistant:use",
  "billing:read",
  "inbox:read",
  "media:upload",
  "messages:manage",
  "partner:read",
  "post:read",
  "post:schedule",
  "social-accounts:read",
  "webhooks:read",
];

export const App = Html.component({
  message: AppMsg,
  model: Schema.Struct({
    agentPanelOpen: Schema.Boolean,
    mobileMenuOpen: Schema.Boolean,
    route: AppRoute,
  }),
  name: "PealApp",
  props: Schema.Struct({
    route: AppRoute,
  }),
  queries: {
    session: {
      args: () => ({}),
      query: CurrentSessionQuery,
    },
  },
}).make({
  head: ({ model, queries }) => {
    const user = AsyncResult.match(queries.session, {
      onFailure: () => null,
      onInitial: () => null,
      onSuccess: ({ value }) => value.user,
    });

    const { locale: urlLocale } = unwrapLocaleRoute(model.route);
    const locale = effectiveLocale(urlLocale, user);
    const tr = createTranslator(locale);

    return [
      HtmlHead.lang(locale),
      Head.title(tr.t("Metadata.title")),
      HtmlHead.meta({
        content: tr.t("Metadata.description"),
        name: "description",
      }),
    ];
  },
  init: ($) => ({ agentPanelOpen: false, mobileMenuOpen: false, route: $.props.route }),
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMsg.Navigated({ route })),
  ],
  update: {
    ClickedSignOut: ($) =>
      $.run(SignOutCommand.make({ redirectTo: "/login" }).pipe(Command.asNoop)),
    ClosedAgentPanel: ($) => $.evolve({ agentPanelOpen: false }),
    Navigated: ($, { route }) => $.evolve({ mobileMenuOpen: false, route }),
    ToggledAgentPanel: ($) => $.evolve({ agentPanelOpen: (open) => !open }),
    ToggledMobileMenu: ($) => $.evolve({ mobileMenuOpen: (open) => !open }),
  },
  view: (h, model) => {
    const { locale: urlLocale, route } = unwrapLocaleRoute(model.route);

    const sessionState = AsyncResult.match(h.queries.session, {
      onFailure: () => ({ hasPassword: false, user: null }),
      onInitial: () => ({ hasPassword: false, user: null }),
      onSuccess: ({ value }) => value,
    });

    const { user } = sessionState;
    const locale = effectiveLocale(urlLocale, user);
    const tr = createTranslator(locale);
    const wsId = workspaceIdOf(route);

    setActiveWorkspaceHeader(wsId);

    const renderRoute = () => {
      switch (route._tag) {
        // Auth pages
        case "Login": {
          return LoginPage(h, {
            key: "login",
            props: {
              initialError: route.search.error ?? null,
              locale,
              next: route.search.next ?? null,
            },
          });
        }

        case "Signup": {
          return SignupPage(h, {
            key: "signup",
            props: {
              initialEmail: route.search.email ?? null,
              locale,
              next: route.search.next ?? null,
            },
          });
        }

        case "ConfirmEmail":
        case "VerifyEmail": {
          return ConfirmEmailPage(h, {
            key: "confirm-email",
            props: {
              email: route.search.email ?? null,
              locale,
              next: route.search.next ?? null,
              token: route.search.token ?? null,
            },
          });
        }

        case "ForgotPassword": {
          return ForgotPasswordPage(h, {
            key: "forgot-password",
            props: { locale },
          });
        }

        case "ResetPassword": {
          return ResetPasswordPage(h, {
            key: "reset-password",
            props: { locale, token: route.search.token ?? null },
          });
        }

        case "Invitation": {
          return InvitationPage(h, {
            key: `invite-${route.params.id}`,
            props: {
              id: route.params.id,
              locale,
              signedIn: user !== null,
            },
          });
        }

        // Contract & legal
        case "CancelContract": {
          return renderContractPage(h, {
            kind: "cancel",
            locale,
            token: null,
          });
        }

        case "WithdrawContract": {
          return renderContractPage(h, {
            kind: "withdraw",
            locale,
            token: null,
          });
        }

        case "ContractRequest": {
          return renderContractPage(h, {
            kind: "request",
            locale,
            token: route.search.token ?? null,
          });
        }

        case "DataDeletion": {
          return renderDataDeletionPage(h, {
            code: route.params.code,
            locale,
          });
        }

        // OAuth & Device
        case "Device": {
          return DevicePage(h, {
            key: "device",
            props: {
              initialCode: route.search.user_code ?? null,
              locale,
            },
          });
        }

        case "OAuthWorkspace": {
          return renderOAuthPage(h, { kind: "workspace", locale });
        }

        case "OAuthConsent": {
          return renderOAuthPage(h, { kind: "consent", locale });
        }

        // Connect callbacks & hosted link & public review
        case "ConnectLink": {
          const hashKey =
            typeof globalThis.window === "undefined" ? "" : globalThis.window.location.hash;

          return ConnectLinkPage(h, {
            key: `connect-link-${route.search.token ?? hashKey}`,
            props: {
              locale,
              token: route.search.token ?? null,
            },
          });
        }

        case "ConnectWordpressCallback": {
          return renderConnectCallbackPage(h, {
            error: route.search.error ?? null,
            locale,
            platform: "wordpress-com",
          });
        }

        case "ConnectAdsCallback": {
          return renderConnectCallbackPage(h, {
            error: route.search.error ?? null,
            locale,
            platform: route.params.network,
          });
        }

        case "ConnectPlatformCallback": {
          return renderConnectCallbackPage(h, {
            error: route.search.error ?? null,
            locale,
            platform: route.params.platform,
          });
        }

        case "Review": {
          return renderReviewPage(h, { locale });
        }

        // Staff Console
        case "AdminSystem": {
          return renderStaffPage(h, {
            locale,
            pathname: "/admin",
            section: "System",
            user,
          });
        }

        case "AdminWorkspaces":
        case "AdminWorkspaceDetail": {
          return renderStaffPage(h, {
            locale,
            pathname: "/admin/workspaces",
            section: "Workspaces",
            user,
          });
        }

        case "AdminUsers":
        case "AdminUserDetail": {
          return renderStaffPage(h, {
            locale,
            pathname: "/admin/users",
            section: "Users",
            user,
          });
        }

        case "AdminShortLinks": {
          return renderStaffPage(h, {
            locale,
            pathname: "/admin/short-links",
            section: "Short links",
            user,
          });
        }

        case "AdminBillingAccounts": {
          return renderStaffPage(h, {
            locale,
            pathname: "/admin/billing-accounts",
            section: "Billing accounts",
            user,
          });
        }

        case "AdminContractRequests": {
          return renderStaffPage(h, {
            locale,
            pathname: "/admin/contract-requests",
            section: "Contract requests",
            user,
          });
        }

        case "AdminAudit": {
          return renderStaffPage(h, {
            locale,
            pathname: "/admin/audit",
            section: "Audit log",
            user,
          });
        }

        case "AdminRateLimits": {
          return renderStaffPage(h, {
            locale,
            pathname: "/admin/rate-limits",
            section: "Rate limits",
            user,
          });
        }

        case "AdminLegal": {
          return renderStaffPage(h, {
            locale,
            pathname: "/admin/legal",
            section: "Legal",
            user,
          });
        }

        case "AdminNotFound":
        case "NotFound": {
          return plainFrame(
            h,
            { locale, title: tr.t("NotFoundPage.title") },
            h.div
              .class("flex flex-col gap-4")
              .children(
                h.p
                  .class("text-sm text-muted-foreground")
                  .children(tr.t("NotFoundPage.description")),
                uiLinkButton(h, { href: localizePath("/", locale) }).children(
                  tr.t("NotFoundPage.home"),
                ),
              ),
          );
        }

        // Root & setup
        case "Home":
        case "CreateWorkspace": {
          if (user === null) {
            return LoginPage(h, {
              key: "login-root",
              props: { initialError: null, locale, next: null },
            });
          }

          if (route._tag === "Home" && user.activeWorkspaceId !== null) {
            if (typeof globalThis.window !== "undefined") {
              const target = localizePath(`/${user.activeWorkspaceId}`, locale);

              if (globalThis.window.location.pathname !== target) {
                globalThis.window.history.replaceState(null, "", target);
              }
            }

            return workspaceFrame(
              h,
              {
                agentPanelOpen: model.agentPanelOpen,
                locale,
                mobileMenuOpen: model.mobileMenuOpen,
                onCloseAgentPanel: AppMsg.ClosedAgentPanel(),
                onSignOut: AppMsg.ClickedSignOut(),
                onToggleAgentPanel: AppMsg.ToggledAgentPanel(),
                onToggleMobileMenu: AppMsg.ToggledMobileMenu(),
                pathname: `/${user.activeWorkspaceId}`,
                permissions: defaultPermissions,
                tr,
                unreadNotifications: 0,
                user,
                workspaceId: user.activeWorkspaceId,
                workspaceName: "Peal",
              },
              WorkspaceHomePage(h, {
                key: `ws-home-${user.activeWorkspaceId}`,
                props: { locale, workspaceId: user.activeWorkspaceId },
              }),
            );
          }

          const firstWord = user.name.trim().split(/\s+/u)[0] ?? "";

          const defaultName =
            route._tag === "Home" && firstWord !== ""
              ? tr.t("AppPage.defaultName", { name: firstWord })
              : "";

          return setupFrame(
            h,
            {
              backHref: user.activeWorkspaceId === null ? null : `/${user.activeWorkspaceId}`,
              locale,
              onSignOut: AppMsg.ClickedSignOut(),
              tr,
              user,
            },
            CreateWorkspaceComponent(h, {
              key: `create-ws-${route._tag}`,
              props: { autoOpen: route._tag === "Home", defaultName, locale },
            }),
          );
        }

        case "SetupChannels": {
          if (user === null) {
            return LoginPage(h, {
              key: "login-setup",
              props: { initialError: null, locale, next: null },
            });
          }

          return renderSetupChannelsPage(h, {
            locale,
            onSignOut: AppMsg.ClickedSignOut(),
            user,
            workspaceId: route.params.workspaceId,
          });
        }

        default: {
          // Signed-in workspace pages
          if (user === null || wsId === null) {
            return plainFrame(
              h,
              { locale, title: tr.t("SignInPage.title") },
              uiAlert(h, {
                description: tr.t("OAuth.signedOut"),
                variant: "destructive",
              }),
            );
          }

          const pathname = AppRoute.print(route);

          if (typeof globalThis.window !== "undefined") {
            const expectedPath = localizePath(pathname, locale);

            if (globalThis.window.location.pathname !== expectedPath) {
              globalThis.window.history.replaceState(
                null,
                "",
                `${expectedPath}${globalThis.window.location.search}${globalThis.window.location.hash}`,
              );
            }
          }

          const wrap = (inner: unknown, actions?: unknown) =>
            workspaceFrame(
              h,
              {
                actions: actions as never,
                agentPanelOpen: model.agentPanelOpen,
                locale,
                mobileMenuOpen: model.mobileMenuOpen,
                onCloseAgentPanel: AppMsg.ClosedAgentPanel(),
                onSignOut: AppMsg.ClickedSignOut(),
                onToggleAgentPanel: AppMsg.ToggledAgentPanel(),
                onToggleMobileMenu: AppMsg.ToggledMobileMenu(),
                pathname,
                permissions: defaultPermissions,
                tr,
                unreadNotifications: 0,
                user,
                workspaceId: wsId,
                workspaceName: wsId,
              },
              inner as never,
            );

          switch (route._tag) {
            case "WorkspaceHome": {
              return wrap(
                WorkspaceHomePage(h, {
                  key: `home-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }

            case "WorkspacePlatforms": {
              return wrap(
                PlatformsPage(h, {
                  key: `platforms-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }

            case "WorkspaceChannels": {
              return wrap(
                ChannelsPage(h, {
                  key: `channels-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }

            case "WorkspaceChannelsNew": {
              return wrap(
                NewChannelPage(h, {
                  key: `channels-new-${wsId}`,
                  props: { locale, platform: null, workspaceId: wsId },
                }),
              );
            }

            case "WorkspaceChannelsNewPlatform": {
              return wrap(
                NewChannelPage(h, {
                  key: `channels-new-${wsId}-${route.params.platform}`,
                  props: {
                    locale,
                    platform: route.params.platform,
                    workspaceId: wsId,
                  },
                }),
              );
            }

            case "WorkspacePosts":
            case "WorkspaceDrafts":
            case "WorkspaceApprovals":
            case "WorkspaceCalendar": {
              const initialTab =
                route._tag === "WorkspaceDrafts"
                  ? "drafts"
                  : route._tag === "WorkspaceApprovals"
                    ? "approvals"
                    : route._tag === "WorkspacePosts"
                      ? (route.search.tab ?? "all")
                      : "all";

              const initialLayout =
                route._tag === "WorkspaceCalendar" ||
                (route._tag === "WorkspacePosts" && route.search.layout === "calendar")
                  ? ("calendar" as const)
                  : ("list" as const);

              return wrap(
                PostsPage(h, {
                  key: `posts-${wsId}-${initialTab}-${initialLayout}`,
                  props: {
                    initialLayout,
                    initialTab,
                    locale,
                    workspaceId: wsId,
                  },
                }),
                uiLinkButton(h, {
                  href: localizePath(`/${wsId}/posts/import`, locale),
                  size: "sm",
                  variant: "outline",
                }).children(tr.t("Posts.List.importPosts")),
              );
            }

            case "WorkspacePostsNew": {
              return wrap(
                PostComposerPage(h, {
                  key: `post-new-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }

            case "WorkspacePostDetail": {
              return wrap(
                PostDetailPage(h, {
                  key: `post-${route.params.postId}`,
                  props: {
                    locale,
                    postId: route.params.postId,
                    workspaceId: wsId,
                  },
                }),
              );
            }

            case "WorkspacePostsImport": {
              return wrap(
                PostImportPage(h, {
                  key: `posts-import-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }

            case "WorkspaceMedia": {
              return wrap(
                MediaPage(h, {
                  key: `media-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }

            case "WorkspaceBlogs": {
              return wrap(
                BlogsPage(h, {
                  key: `blogs-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }

            case "WorkspaceBlogChannel": {
              return wrap(
                BlogChannelPage(h, {
                  key: `blog-${route.params.channelId}`,
                  props: {
                    channelId: route.params.channelId,
                    locale,
                    workspaceId: wsId,
                  },
                }),
              );
            }

            case "WorkspaceBlogNewArticle": {
              return wrap(
                ArticleEditorPage(h, {
                  key: `article-new-${route.params.channelId}`,
                  props: {
                    articleId: null,
                    channelId: route.params.channelId,
                    locale,
                    workspaceId: wsId,
                  },
                }),
              );
            }

            case "WorkspaceBlogArticle": {
              return wrap(
                ArticleEditorPage(h, {
                  key: `article-${route.params.articleId}`,
                  props: {
                    articleId: route.params.articleId,
                    channelId: route.params.channelId,
                    locale,
                    workspaceId: wsId,
                  },
                }),
              );
            }

            case "WorkspaceInbox":
            case "WorkspaceInboxThread":
            case "WorkspaceInboxReview":
            case "WorkspaceInboxMessage": {
              const activeKind =
                route._tag === "WorkspaceInboxThread"
                  ? ("comment" as const)
                  : route._tag === "WorkspaceInboxReview"
                    ? ("review" as const)
                    : route._tag === "WorkspaceInboxMessage"
                      ? ("message" as const)
                      : ("none" as const);

              const activeId =
                route._tag === "WorkspaceInboxThread" || route._tag === "WorkspaceInboxReview"
                  ? route.params.threadId
                  : route._tag === "WorkspaceInboxMessage"
                    ? route.params.conversationId
                    : null;

              return wrap(
                InboxPage(h, {
                  key: `inbox-${wsId}`,
                  props: {
                    activeId,
                    activeKind,
                    locale,
                    workspaceId: wsId,
                  },
                }),
              );
            }

            case "WorkspaceAnalytics": {
              return wrap(
                AnalyticsPage(h, {
                  key: `analytics-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }

            case "WorkspaceAds": {
              return wrap(
                AdsPage(h, {
                  key: `ads-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }

            case "WorkspaceAgent":
            case "WorkspaceAgentChat": {
              return wrap(
                AgentPage(h, {
                  key: `agent-${wsId}`,
                  props: {
                    chatId: route._tag === "WorkspaceAgentChat" ? route.params.chatId : null,
                    locale,
                    workspaceId: wsId,
                  },
                }),
              );
            }

            case "WorkspaceEditor": {
              return wrap(renderStudioEditorPage(h, { locale }));
            }

            case "WorkspaceBilling": {
              return wrap(
                BillingPage(h, {
                  key: `billing-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }

            case "WorkspaceNotifications": {
              return wrap(
                NotificationsPage(h, {
                  key: `notifications-${wsId}`,
                  props: { locale },
                }),
              );
            }

            case "WorkspaceSettings": {
              return wrap(
                GeneralSettingsPage(h, {
                  key: `settings-general-${wsId}`,
                  props: { locale, workspaceId: wsId, workspaceName: wsId },
                }),
              );
            }

            case "WorkspaceSettingsMembers":
            case "WorkspaceSettingsInvitations": {
              return wrap(
                MembersSettingsPage(h, {
                  key: `settings-members-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }

            case "WorkspaceSettingsAuditLog": {
              return wrap(
                AuditLogSettingsPage(h, {
                  key: `settings-audit-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }

            case "WorkspaceSettingsShortLinks": {
              return wrap(
                ShortLinksSettingsPage(h, {
                  key: `settings-short-links-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }

            case "WorkspaceSettingsWebhooks": {
              return wrap(
                WebhooksSettingsPage(h, {
                  key: `settings-webhooks-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }

            case "WorkspaceSettingsTags": {
              return wrap(
                TagsSettingsPage(h, {
                  key: `settings-tags-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }

            case "WorkspaceSettingsNotifications": {
              return wrap(
                NotificationSettingsPage(h, {
                  key: `settings-notif-${wsId}`,
                  props: { locale, userId: user.id },
                }),
              );
            }

            case "WorkspaceSettingsAccount": {
              return wrap(renderAccountProfilePage(h, { locale, user }));
            }

            case "WorkspaceSettingsAccountPreferences": {
              return wrap(
                AccountPreferencesPage(h, {
                  key: `settings-prefs-${wsId}`,
                  props: { locale, pathname },
                }),
              );
            }

            case "WorkspaceSettingsAccountSecurity": {
              return wrap(
                AccountSecurityPage(h, {
                  key: `settings-security-${wsId}`,
                  props: { locale, pathname },
                }),
              );
            }

            case "WorkspaceSettingsSecurity": {
              return wrap(renderGenericSettingsPage(h, { locale, pageKey: "security" }));
            }

            case "WorkspaceSettingsSignatures": {
              return wrap(renderGenericSettingsPage(h, { locale, pageKey: "signatures" }));
            }

            case "WorkspaceSettingsChannelSets": {
              return wrap(renderGenericSettingsPage(h, { locale, pageKey: "channelSets" }));
            }

            case "WorkspaceSettingsMessages": {
              return wrap(renderGenericSettingsPage(h, { locale, pageKey: "messages" }));
            }

            case "WorkspaceSettingsAssistant": {
              return wrap(renderGenericSettingsPage(h, { locale, pageKey: "assistant" }));
            }

            case "WorkspaceSettingsQueues": {
              return wrap(renderGenericSettingsPage(h, { locale, pageKey: "queues" }));
            }

            case "WorkspaceSettingsRecycling": {
              return wrap(renderGenericSettingsPage(h, { locale, pageKey: "recycling" }));
            }

            case "WorkspaceSettingsFollowUps": {
              return wrap(renderGenericSettingsPage(h, { locale, pageKey: "followUps" }));
            }

            case "WorkspaceSettingsCommentRules": {
              return wrap(
                renderGenericSettingsPage(h, {
                  locale,
                  pageKey: "commentRules",
                }),
              );
            }

            case "WorkspaceSettingsFeeds": {
              return wrap(renderGenericSettingsPage(h, { locale, pageKey: "feeds" }));
            }

            case "WorkspaceSettingsApiKeys": {
              return wrap(renderGenericSettingsPage(h, { locale, pageKey: "apiKeys" }));
            }

            case "WorkspaceSettingsPartner": {
              return wrap(renderGenericSettingsPage(h, { locale, pageKey: "partner" }));
            }

            case "WorkspaceSettingsAgent":
            case "WorkspaceSettingsAgentSkillNew":
            case "WorkspaceSettingsAgentSkill": {
              return wrap(
                renderGenericSettingsPage(h, {
                  locale,
                  pageKey: "agentSettings",
                }),
              );
            }

            default: {
              return wrap(
                WorkspaceHomePage(h, {
                  key: `home-fallback-${wsId}`,
                  props: { locale, workspaceId: wsId },
                }),
              );
            }
          }
        }
      }
    };

    return withToasts(h, renderRoute() as never);
  },
});
