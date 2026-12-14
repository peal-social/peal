import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { Route } from "effect/ui";

export const DEFAULT_WORKSPACE = "studio";

export const WorkspaceSectionSchema = Schema.Literals([
  "home",
  "posts",
  "blogs",
  "media",
  "channels",
  "analytics",
  "ads",
  "automations",
  "inbox",
  "agent",
  "settings",
]);

export type WorkspaceSection = typeof WorkspaceSectionSchema.Type;

const workspaceParam = { workspace: Schema.String } as const;

const isString = Schema.is(Schema.String);

const firstSearchParam = (
  search: Readonly<Record<string, string | ReadonlyArray<string>>>,
  key: string,
): string | undefined => {
  const raw = search[key];
  return isString(raw) ? raw : raw?.[0];
};

export const AppRoute = Route.union(
  {
    Login: Route.make("/login"),
    ConnectCallback: Route.make("/connect/:platform/callback", {
      params: { platform: Schema.String },
      search: {
        state: Schema.optionalKey(Schema.String),
        code: Schema.optionalKey(Schema.String),
        error: Schema.optionalKey(Schema.String),
        iss: Schema.optionalKey(Schema.String),
      },
    }),
    Review: Route.make("/review/:token", {
      params: { token: Schema.String },
    }),
    DataDeletion: Route.make("/data-deletion/:code", {
      params: { code: Schema.String },
    }),
    WorkspaceHome: Route.make("/:workspace", { params: workspaceParam }),
    WorkspacePosts: Route.make("/:workspace/posts", {
      params: workspaceParam,
      search: {
        view: Schema.optionalKey(Schema.String),
        layout: Schema.optionalKey(Schema.String),
        calView: Schema.optionalKey(Schema.String),
        date: Schema.optionalKey(Schema.String),
        q: Schema.optionalKey(Schema.String),
        filter: Schema.optionalKey(Schema.String),
      },
    }),
    WorkspaceBlogs: Route.make("/:workspace/blogs", {
      params: workspaceParam,
      search: {
        view: Schema.optionalKey(Schema.String),
        q: Schema.optionalKey(Schema.String),
        filter: Schema.optionalKey(Schema.String),
      },
    }),
    WorkspaceInbox: Route.make("/:workspace/inbox", {
      params: workspaceParam,
      search: {
        view: Schema.optionalKey(Schema.String),
        filter: Schema.optionalKey(Schema.String),
      },
    }),
    WorkspaceChannels: Route.make("/:workspace/channels", {
      params: workspaceParam,
      search: {
        view: Schema.optionalKey(Schema.String),
        filter: Schema.optionalKey(Schema.String),
      },
    }),
    WorkspaceMedia: Route.make("/:workspace/media", {
      params: workspaceParam,
      search: {
        view: Schema.optionalKey(Schema.String),
        filter: Schema.optionalKey(Schema.String),
      },
    }),
    WorkspaceAnalytics: Route.make("/:workspace/analytics", {
      params: workspaceParam,
      search: {
        view: Schema.optionalKey(Schema.String),
        filter: Schema.optionalKey(Schema.String),
      },
    }),
    WorkspaceAds: Route.make("/:workspace/ads", {
      params: workspaceParam,
      search: {
        view: Schema.optionalKey(Schema.String),
      },
    }),
    WorkspaceAutomations: Route.make("/:workspace/automations", {
      params: workspaceParam,
      search: {
        view: Schema.optionalKey(Schema.String),
      },
    }),
    WorkspaceAgent: Route.make("/:workspace/agent", { params: workspaceParam }),
    WorkspaceSettings: Route.make("/:workspace/settings", {
      params: workspaceParam,
      search: {
        view: Schema.optionalKey(Schema.String),
      },
    }),
    NotFound: Route.make("/*"),
  },
  Route.redirect("/", () => ({
    _tag: "WorkspacePosts",
    params: { workspace: DEFAULT_WORKSPACE },
    search: {},
  })),
  Route.redirect("/:workspace/drafts", (params, search) => {
    const filter = firstSearchParam(search, "filter");
    return {
      _tag: "WorkspacePosts",
      params: { workspace: params["workspace"] ?? DEFAULT_WORKSPACE },
      search: {
        view: "drafts",
        ...(filter === undefined ? {} : { filter }),
      },
    };
  }),
  Route.redirect("/:workspace/calendar", (params, search) => {
    const calView = firstSearchParam(search, "calView") ?? firstSearchParam(search, "view");
    const date = firstSearchParam(search, "date");
    const filter = firstSearchParam(search, "filter");
    return {
      _tag: "WorkspacePosts",
      params: { workspace: params["workspace"] ?? DEFAULT_WORKSPACE },
      search: {
        layout: "calendar",
        ...(calView === "week" || calView === "month" ? { calView } : {}),
        ...(date === undefined ? {} : { date }),
        ...(filter === undefined ? {} : { filter }),
      },
    };
  }),
);

export type AppRouteValue = typeof AppRoute.Type;

export const workspaceSlugOf = (route: AppRouteValue): string =>
  Match.value(route).pipe(
    Match.tagsExhaustive({
      Login: () => DEFAULT_WORKSPACE,
      ConnectCallback: () => DEFAULT_WORKSPACE,
      Review: () => DEFAULT_WORKSPACE,
      DataDeletion: () => DEFAULT_WORKSPACE,
      NotFound: () => DEFAULT_WORKSPACE,
      WorkspaceHome: (r) => r.params.workspace,
      WorkspacePosts: (r) => r.params.workspace,
      WorkspaceBlogs: (r) => r.params.workspace,
      WorkspaceInbox: (r) => r.params.workspace,
      WorkspaceChannels: (r) => r.params.workspace,
      WorkspaceMedia: (r) => r.params.workspace,
      WorkspaceAnalytics: (r) => r.params.workspace,
      WorkspaceAds: (r) => r.params.workspace,
      WorkspaceAutomations: (r) => r.params.workspace,
      WorkspaceAgent: (r) => r.params.workspace,
      WorkspaceSettings: (r) => r.params.workspace,
    }),
  );

const activeSectionByRoute: Readonly<Record<AppRouteValue["_tag"], WorkspaceSection | null>> = {
  Login: null,
  ConnectCallback: null,
  Review: null,
  DataDeletion: null,
  NotFound: null,
  WorkspaceHome: "home",
  WorkspacePosts: "posts",
  WorkspaceBlogs: "blogs",
  WorkspaceInbox: "inbox",
  WorkspaceChannels: "channels",
  WorkspaceMedia: "media",
  WorkspaceAnalytics: "analytics",
  WorkspaceAds: "ads",
  WorkspaceAutomations: "automations",
  WorkspaceAgent: "agent",
  WorkspaceSettings: "settings",
};

export const activeSectionOf = (route: AppRouteValue): WorkspaceSection | null =>
  activeSectionByRoute[route._tag];

const sectionRouteBuilders: Readonly<
  Record<WorkspaceSection, (params: { readonly workspace: string }) => AppRouteValue>
> = {
  home: (params) => AppRoute.WorkspaceHome({ params }),
  posts: (params) => AppRoute.WorkspacePosts({ params, search: {} }),
  blogs: (params) => AppRoute.WorkspaceBlogs({ params, search: {} }),
  inbox: (params) => AppRoute.WorkspaceInbox({ params, search: {} }),
  channels: (params) => AppRoute.WorkspaceChannels({ params, search: {} }),
  media: (params) => AppRoute.WorkspaceMedia({ params, search: {} }),
  analytics: (params) => AppRoute.WorkspaceAnalytics({ params, search: {} }),
  ads: (params) => AppRoute.WorkspaceAds({ params, search: {} }),
  automations: (params) => AppRoute.WorkspaceAutomations({ params, search: {} }),
  agent: (params) => AppRoute.WorkspaceAgent({ params }),
  settings: (params) => AppRoute.WorkspaceSettings({ params, search: {} }),
};

export const sectionRoute = (workspace: string, section: WorkspaceSection): AppRouteValue =>
  sectionRouteBuilders[section]({ workspace });

export const sectionHref = (workspace: string, section: WorkspaceSection): string =>
  AppRoute.print(sectionRoute(workspace, section));
