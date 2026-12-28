import * as Schema from "effect/Schema";
import { Route } from "effect/ui";

export const PublishViewMode = Schema.Literals(["list", "calendar", "queue"]);
export type PublishViewMode = typeof PublishViewMode.Type;

/**
 * Typed Effect UI route union for Peal V2:
 * workspace-scoped control plane (`/:workspace/*`), explicit `/demo` sandbox,
 * standalone account settings (`/account/settings/*`), onboarding (`/onboarding/welcome`),
 * team invites (`/invite/:slug`), auth/OAuth 2.1 consent, zero-login links, and the choice between
 * the accounts of one sign-in (`/oauth/choose`).
 */
export const AppRoute = Route.union({
  AccountSettings: Route.make("/account/settings"),
  AccountSettingsAppearance: Route.make("/account/settings/appearance"),
  AccountSettingsNotifications: Route.make("/account/settings/notifications"),
  AccountSettingsSecurity: Route.make("/account/settings/security"),
  Ads: Route.make("/:workspace/ads", {
    params: { workspace: Schema.String },
  }),
  Analytics: Route.make("/:workspace/analytics", {
    params: { workspace: Schema.String },
  }),
  ChooseAccount: Route.make("/oauth/choose"),
  Connect: Route.make("/connect/:token", {
    params: { token: Schema.String },
  }),
  Demo: Route.make("/demo"),
  Index: Route.make("/"),
  Invite: Route.make("/invite/:slug", {
    params: { slug: Schema.String },
    search: {
      email: Schema.optional(Schema.String),
      name: Schema.optional(Schema.String),
      workspace: Schema.optional(Schema.String),
    },
  }),
  Login: Route.make("/login", {
    search: {
      confirm: Schema.optional(Schema.String),
      redirect: Schema.optional(Schema.String),
    },
  }),
  Media: Route.make("/:workspace/media", {
    params: { workspace: Schema.String },
  }),
  OAuthConsent: Route.make("/oauth/consent", {
    search: {
      client_id: Schema.optional(Schema.String),
      consent_code: Schema.optional(Schema.String),
      scope: Schema.optional(Schema.String),
    },
  }),
  OnboardingWelcome: Route.make("/onboarding/welcome", {
    search: {
      plan: Schema.optional(Schema.String),
    },
  }),
  Publish: Route.make("/:workspace/publish", {
    params: { workspace: Schema.String },
    search: { view: Schema.optional(PublishViewMode) },
  }),
  PublishNew: Route.make("/:workspace/publish/new", {
    params: { workspace: Schema.String },
  }),
  PublishPost: Route.make("/:workspace/publish/:postId", {
    params: { postId: Schema.String, workspace: Schema.String },
  }),
  Review: Route.make("/review/:token", {
    params: { token: Schema.String },
  }),
  SettingsApiKeys: Route.make("/:workspace/settings/api-keys", {
    params: { workspace: Schema.String },
  }),
  SettingsBilling: Route.make("/:workspace/settings/billing", {
    params: { workspace: Schema.String },
  }),
  SettingsConnections: Route.make("/:workspace/settings/connections", {
    params: { workspace: Schema.String },
  }),
  SettingsGeneral: Route.make("/:workspace/settings", {
    params: { workspace: Schema.String },
  }),
  SettingsLogs: Route.make("/:workspace/settings/logs", {
    params: { workspace: Schema.String },
  }),
  SettingsMcp: Route.make("/:workspace/settings/mcp", {
    params: { workspace: Schema.String },
  }),
  SettingsMembers: Route.make("/:workspace/settings/members", {
    params: { workspace: Schema.String },
  }),
  SettingsOAuthApps: Route.make("/:workspace/settings/oauth-apps", {
    params: { workspace: Schema.String },
  }),
  SettingsSecurity: Route.make("/:workspace/settings/security", {
    params: { workspace: Schema.String },
  }),
  SettingsWebhooks: Route.make("/:workspace/settings/webhooks", {
    params: { workspace: Schema.String },
  }),
  Signup: Route.make("/signup", {
    search: {
      plan: Schema.optional(Schema.String),
      redirect: Schema.optional(Schema.String),
    },
  }),
  WorkspaceIndex: Route.make("/:workspace", {
    params: { workspace: Schema.String },
  }),
  NotFound: Route.make("/*"),
});

export type AppRoute = typeof AppRoute.Type;
