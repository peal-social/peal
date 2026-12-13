import * as Schema from "effect/Schema";
import { Route } from "effect/ui";

export const DEFAULT_WORKSPACE = "studio";

export const WorkspaceSectionSchema = Schema.Literals([
  "posts",
  "inbox",
  "channels",
  "media",
  "analytics",
  "agent",
  "settings",
]);

export type WorkspaceSection = typeof WorkspaceSectionSchema.Type;

const workspaceParam = { workspace: Schema.String } as const;

const firstSearchParam = (
  search: Readonly<Record<string, string | ReadonlyArray<string>>>,
  key: string,
): string | undefined => {
  const raw = search[key];
  return typeof raw === "string" ? raw : raw?.[0];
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

export const workspaceSlugOf = (route: AppRouteValue): string => {
  switch (route._tag) {
    case "WorkspaceHome":
    case "WorkspacePosts":
    case "WorkspaceInbox":
    case "WorkspaceChannels":
    case "WorkspaceMedia":
    case "WorkspaceAnalytics":
    case "WorkspaceAgent":
    case "WorkspaceSettings":
      return route.params.workspace;
    default:
      return DEFAULT_WORKSPACE;
  }
};

export const activeSectionOf = (route: AppRouteValue): WorkspaceSection | null => {
  switch (route._tag) {
    case "WorkspaceHome":
    case "WorkspacePosts":
      return "posts";
    case "WorkspaceInbox":
      return "inbox";
    case "WorkspaceChannels":
      return "channels";
    case "WorkspaceMedia":
      return "media";
    case "WorkspaceAnalytics":
      return "analytics";
    case "WorkspaceAgent":
      return "agent";
    case "WorkspaceSettings":
      return "settings";
    default:
      return null;
  }
};

export const sectionRoute = (workspace: string, section: WorkspaceSection): AppRouteValue => {
  const params = { workspace };
  switch (section) {
    case "posts":
      return AppRoute.WorkspacePosts({ params, search: {} });
    case "inbox":
      return AppRoute.WorkspaceInbox({ params, search: {} });
    case "channels":
      return AppRoute.WorkspaceChannels({ params, search: {} });
    case "media":
      return AppRoute.WorkspaceMedia({ params, search: {} });
    case "analytics":
      return AppRoute.WorkspaceAnalytics({ params, search: {} });
    case "agent":
      return AppRoute.WorkspaceAgent({ params });
    case "settings":
      return AppRoute.WorkspaceSettings({ params, search: {} });
  }
};

export const sectionHref = (workspace: string, section: WorkspaceSection): string =>
  AppRoute.print(sectionRoute(workspace, section));
