import { describe, expect, it } from "@effect/vitest";
import { crumbHrefOf, hrefOf, navigationOf, pageLinksOf } from "#shell/navigation.ts";

/** A permission, as each model names it. */
type Permission = string;

const workspace = "synthetic-studio";
const base = `/${workspace}`;

// What the server's roles hold (`roleTable` in peal-server's
// `src/Auth/Roles.ts`): an owner's every permission, an editor's.
const owner: readonly Permission[] = [
  "ads:authorize",
  "ads:manage",
  "ads:read",
  "ads:spend",
  "analytics:read",
  "apiKey:create",
  "apiKey:delete",
  "apiKey:read",
  "assistant:configure",
  "assistant:use",
  "audit-logs:read",
  "billing:manage",
  "billing:read",
  "inbox:read",
  "inbox:reply",
  "invitation:cancel",
  "invitation:create",
  "media:delete",
  "media:read",
  "media:upload",
  "member:create",
  "member:delete",
  "member:read",
  "member:update",
  "messages:manage",
  "messages:read",
  "messages:send",
  "organization:delete",
  "organization:secure",
  "organization:update",
  "owner:manage",
  "partner:manage",
  "partner:read",
  "post:approve",
  "post:create",
  "post:delete",
  "post:publish",
  "post:read",
  "post:schedule",
  "post:update",
  "social-accounts:connect",
  "social-accounts:read",
  "webhooks:manage",
  "webhooks:read",
];

const editor: readonly Permission[] = [
  "ads:read",
  "analytics:read",
  "assistant:use",
  "inbox:read",
  "inbox:reply",
  "media:delete",
  "media:read",
  "media:upload",
  "member:read",
  "messages:read",
  "messages:send",
  "post:approve",
  "post:create",
  "post:delete",
  "post:publish",
  "post:read",
  "post:schedule",
  "post:update",
  "social-accounts:read",
  "webhooks:read",
];

// An owner without the assistant and uploads: neither the agent nor the
// video editor opens for them.
const withoutAssistant: readonly Permission[] = owner.filter(
  (permission) => permission !== "assistant:use" && permission !== "media:upload",
);

const pagesOf = (navigation: ReturnType<typeof navigationOf>) =>
  navigation.groups.flatMap(({ links }) => links.map(({ page }) => page));

// The pages of the Studio's group.
const studio = (navigation: ReturnType<typeof navigationOf>) =>
  navigation.groups.find(({ group }) => group === "studio")?.links.map(({ page }) => page);

// The navigation on a page of the workspace, for its owner.
const at = (path: string) =>
  navigationOf({
    pathname: `${base}${path}`,
    permissions: withoutAssistant,
    workspace,
  });

describe(navigationOf, () => {
  it("opens the posts' import to a member who may schedule, as an editor may", () => {
    expect(pageLinksOf({ permissions: editor, workspace }).map(({ page }) => page)).toContain(
      "import",
    );
    expect(
      pageLinksOf({ permissions: ["post:read"], workspace }).map(({ page }) => page),
    ).not.toContain("import");
  });

  it("opens the Studio with its editor for who may compose a video into the library", () => {
    const composer = navigationOf({
      pathname: `${base}/editor`,
      permissions: [...owner, "assistant:use", "media:upload"],
      workspace,
    });

    expect([
      composer.mode,
      composer.current,
      composer.breadcrumb,
      studio(composer),
      hrefOf(workspace, "editor"),
      studio(at("/editor")),
    ]).toStrictEqual([
      "studio",
      "editor",
      { page: "editor", trail: [] },
      ["editor", "media"],
      `${base}/editor`,
      ["media"],
    ]);
  });

  it("leaves out what the member's permissions do not open", () => {
    const navigation = navigationOf({
      pathname: `${base}/media`,
      permissions: ["post:read"],
      workspace,
    });

    expect(pagesOf(navigation)).toStrictEqual(["home", "channels", "media"]);
    expect(navigation.groups.map(({ group }) => group)).toStrictEqual([null, "studio"]);
    expect(navigation.modes.api).toBeNull();
    expect(navigation.modes.studio).toBe(base);
  });

  it("keeps the person's own pages in Settings, for any member", () => {
    for (const [path, page] of [
      ["/settings/account", "account"],
      ["/settings/account/preferences", "preferences"],
      ["/settings/account/security", "accountSecurity"],
      ["/notifications", "notifications"],
      ["/settings/notifications", "notificationSettings"],
    ] as const) {
      const navigation = navigationOf({
        pathname: `${base}${path}`,
        permissions: [],
        workspace,
      });

      expect([navigation.current, navigation.breadcrumb]).toStrictEqual([
        page,
        { page, trail: ["settings"] },
      ]);
      expect(hrefOf(workspace, page)).toBe(`${base}${path}`);
    }

    const invitations = navigationOf({
      pathname: `${base}/settings/invitations`,
      permissions: [],
      workspace,
    });

    expect([invitations.current, invitations.section, invitations.breadcrumb]).toStrictEqual([
      "members",
      "settings",
      { page: "members", trail: ["settings"] },
    ]);
  });

  it("marks the rail's context: the inbox and the agent their own, Settings its pages and Notifications, Home every other page", () => {
    const contextAt = (path: string) =>
      navigationOf({
        pathname: `${base}${path}`,
        permissions: [...owner, "assistant:use"],
        workspace,
      }).context;

    expect(
      [
        "",
        "/posts",
        "/posts/p1",
        "/channels",
        "/inbox",
        "/inbox/t1",
        "/agent",
        "/agent/c1",
        "/settings/tags",
        "/notifications",
        "/settings/api-keys",
        "/unknown",
      ].map(contextAt),
    ).toStrictEqual([
      "home",
      "home",
      "home",
      "home",
      "inbox",
      "inbox",
      "agent",
      "agent",
      "settings",
      "settings",
      "home",
      "home",
    ]);
  });

  it("leads the rail's Home to the mode's first page, and its Inbox only for who may read it", () => {
    const owners = navigationOf({ pathname: `${base}/posts`, permissions: owner, workspace });
    const api = navigationOf({
      pathname: `${base}/settings/api-keys`,
      permissions: owner,
      workspace,
    });
    const reader = navigationOf({ pathname: base, permissions: ["post:read"], workspace });

    expect([
      owners.rail,
      api.rail.home,
      reader.rail,
      pagesOf(owners).includes("inbox"),
    ]).toStrictEqual([
      { agent: `${base}/agent`, home: base, inbox: `${base}/inbox` },
      api.modes.api,
      { agent: null, home: base, inbox: null },
      false,
    ]);
  });

  it("names the calendar's, the drafts' and the approvals' own addresses as Posts, the page they show", () => {
    for (const path of ["/calendar", "/drafts", "/approvals"]) {
      const shown = navigationOf({
        pathname: `${base}${path}`,
        permissions: editor,
        workspace,
      });

      expect([path, shown.current, shown.breadcrumb]).toStrictEqual([
        path,
        "posts",
        { page: "posts", trail: [] },
      ]);
    }
  });

  it("keeps the inbox open as a split view on a thread, and names nothing on a page it does not list", () => {
    const thread = navigationOf({
      pathname: `${base}/inbox/abc`,
      permissions: owner,
      workspace,
    });

    expect([thread.breadcrumb, thread.split, thread.current]).toStrictEqual([
      { page: "inbox", trail: [] },
      true,
      "inbox",
    ]);

    const elsewhere = navigationOf({
      pathname: `${base}/unknown`,
      permissions: owner,
      workspace,
    });

    expect(elsewhere.current).toBeNull();
    expect(elsewhere.mode).toBe("studio");
    expect(elsewhere.breadcrumb).toStrictEqual({ page: null, trail: [] });
  });

  it("opens the agent from the rail for those who may use the assistant, a chat under it, and leaves it out of the Home context", () => {
    const asks: readonly Permission[] = [...owner, "assistant:use"];

    const page = navigationOf({
      pathname: `${base}/agent`,
      permissions: asks,
      workspace,
    });

    const chat = navigationOf({
      pathname: `${base}/agent/c1`,
      permissions: asks,
      workspace,
    });

    expect([
      pagesOf(page).includes("agent"),
      page.current,
      page.context,
      chat.context,
      page.rail.agent,
      chat.breadcrumb,
      crumbHrefOf(workspace, "agent", null),
      at("/agent").rail.agent,
    ]).toStrictEqual([
      false,
      "agent",
      "agent",
      "agent",
      `${base}/agent`,
      { page: "agentChat", trail: ["agent"] },
      `${base}/agent`,
      null,
    ]);
  });

  it("puts the agent's settings in Settings for those who may use it, a skill under them", () => {
    const asks: readonly Permission[] = ["assistant:use"];

    const settings = navigationOf({
      pathname: `${base}/settings/agent`,
      permissions: asks,
      workspace,
    });

    const crumbs = (path: string) =>
      navigationOf({
        pathname: `${base}/settings/agent${path}`,
        permissions: asks,
        workspace,
      }).breadcrumb;

    expect([
      settings.current,
      settings.section,
      settings.breadcrumb,
      settings.sectionLinks.some(({ page }) => page === "agentSettings"),
      at("/settings").sectionLinks.some(({ page }) => page === "agentSettings"),
      crumbs("/skills/new"),
      crumbs("/skills/s1"),
      crumbHrefOf(workspace, "agentSettings", null),
      hrefOf(workspace, "agentSettings"),
    ]).toStrictEqual([
      "agentSettings",
      "settings",
      { page: "agentSettings", trail: ["settings"] },
      true,
      false,
      { page: "newSkill", trail: ["settings", "agentSettings"] },
      { page: "skill", trail: ["settings", "agentSettings"] },
      `${base}/settings/agent`,
      `${base}/settings/agent`,
    ]);
  });
});
