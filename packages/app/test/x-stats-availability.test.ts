import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { workspaceConnectionsSettingsView } from "../src/features/settings/WorkspaceSettingsViews.ts";
import type { SampleWorkspace } from "../src/state/WorkspaceData.ts";
import { makeEmptyWorkspaceRecord } from "../src/state/WorkspaceData.ts";

const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });

const noop = () => ProbeMessage.Noop();

const workspaceWith = (overrides: Partial<SampleWorkspace>): SampleWorkspace => ({
  ...makeEmptyWorkspaceRecord({ id: "ws_x_stats", name: "Northstar", slug: "northstar" }),
  connections: [
    {
      expiresInDays: null,
      handle: "@northstar",
      health: "connected",
      id: "conn_x",
      name: "Northstar",
      platform: "x",
      xAnalyticsOptIn: false,
    },
  ],
  sections: { failed: [], loaded: ["connections", "entitlements"] },
  ...overrides,
});

const connectionsScene = (workspace: SampleWorkspace, serverBillingEnabled = true) =>
  HtmlScene.make(
    Html.component({ message: ProbeMessage, model: Schema.Null, name: "XStatsProbe" }).make({
      init: ($) => $.set(null),
      update: { Noop: ($) => $.model },
      view: (h) =>
        workspaceConnectionsSettingsView(h, {
          healthFilter: "all",
          onChangeHealthFilter: noop,
          onChangePlatformFilter: noop,
          onChangeSearch: noop,
          onClearFilters: noop(),
          onCloseMenus: noop(),
          onDisconnectConnection: noop,
          onOpenAddConnectionModal: noop(),
          onReconnectConnection: noop,
          onResumeConnections: noop,
          onSeePlans: noop(),
          onToggleRowMenu: noop,
          onToggleXAnalyticsOptIn: noop,
          openRowMenuId: "conn-conn_x",
          platformFilter: "all",
          searchQuery: "",
          serverBillingEnabled,
          workspace,
        }),
    }),
    {},
  );

const xStats = HtmlLocator.role("menuitem", { name: /X stats/u });
const reason = Locator.text("X stats need a paid plan or your own X app", { exact: false });

describe("X stats switch", () => {
  it.effect("can't be turned on where the plan has no X posts, and says why", () =>
    Effect.gen(function* () {
      const scene = yield* connectionsScene(workspaceWith({}));
      scene.expect(xStats).toHaveAttribute("aria-disabled", "true");
      scene.expect(reason).toExist();
    }),
  );

  it.effect("isn't refused because of a plan that hasn't loaded", () =>
    Effect.gen(function* () {
      const scene = yield* connectionsScene(
        workspaceWith({ sections: { failed: ["entitlements"], loaded: ["connections"] } }),
      );
      scene.expect(xStats).toHaveAttribute("aria-disabled", false);
      scene.expect(reason).toBeAbsent();
    }),
  );

  it.effect("can still be turned off there", () =>
    Effect.gen(function* () {
      const { connections } = workspaceWith({});
      const scene = yield* connectionsScene(
        workspaceWith({
          connections: connections.map((connection) => ({ ...connection, xAnalyticsOptIn: true })),
        }),
      );
      scene.expect(xStats).toHaveAttribute("aria-disabled", false);
    }),
  );

  it.effect("works on paid plans, with the own X app, and on self-hosted servers", () =>
    Effect.gen(function* () {
      const scenes = yield* Effect.all(
        [
          connectionsScene(workspaceWith({ planTier: "pro" })),
          connectionsScene(workspaceWith({ xBillingMode: "byoApp" })),
          connectionsScene(workspaceWith({}), false),
        ],
        { concurrency: 1 },
      );
      for (const scene of scenes) {
        scene.expect(xStats).toHaveAttribute("aria-disabled", false);
        scene.expect(reason).toBeAbsent();
      }
    }),
  );
});

describe("connections list", () => {
  it.effect("shows two accounts that have the same name", () =>
    Effect.gen(function* () {
      const { connections } = workspaceWith({});
      const scene = yield* connectionsScene(
        workspaceWith({
          connections: connections.flatMap((connection) => [
            connection,
            { ...connection, id: "conn_li", platform: "linkedin" as const },
          ]),
        }),
      );
      scene.expect(HtmlLocator.role("button", { name: "Actions for Northstar" })).toHaveCount(2);
    }),
  );
});
