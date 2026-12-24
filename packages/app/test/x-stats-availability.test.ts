import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { WorkspaceConnectionsSettingsView } from "../src/features/settings/WorkspaceSettingsViews.ts";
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
  ...overrides,
});

const connectionsScene = (workspace: SampleWorkspace, serverBillingEnabled = true) =>
  HtmlScene.make(
    Html.component({ message: ProbeMessage, model: Schema.Null, name: "XStatsProbe" }).make({
      init: ($) => $.set(null),
      update: { Noop: ($) => $.model },
      view: (h) =>
        WorkspaceConnectionsSettingsView(h, {
          activeFilterCategory: null,
          displayProps: ["handle", "health"],
          filterQuery: "",
          healthFilter: "all",
          onBackFilterCategory: noop(),
          onChangeFilterQuery: noop,
          onChangeHealthFilter: noop,
          onChangePlatformFilter: noop,
          onChangeSearch: noop,
          onChangeSort: noop,
          onClearFilters: noop(),
          onCloseMenus: noop(),
          onCopyHandle: noop,
          onDisconnectConnection: noop,
          onOpenAddConnectionModal: noop(),
          onOpenFilterCategory: noop,
          onReconnectConnection: noop,
          onResetDisplay: noop(),
          onResumeConnections: noop,
          onSeePlans: noop(),
          onToggleDisplayProp: noop,
          onToggleFilterBarMenu: noop,
          onToggleOnlyExpiring: noop,
          onToggleRowMenu: noop,
          onToggleXAnalyticsOptIn: noop,
          onlyExpiring: false,
          openFilterBarMenu: null,
          openRowMenuId: null,
          platformFilter: "all",
          searchQuery: "",
          serverBillingEnabled,
          sort: "name",
          workspace,
        }),
    }),
    {},
  );

const xStats = HtmlLocator.role("switch");
const reason = Locator.text("Needs a paid plan or your own X app");

describe("X stats switch", () => {
  it.effect("can't be turned on where the plan has no X posts, and says why", () =>
    Effect.gen(function* () {
      const scene = yield* connectionsScene(workspaceWith({}));
      scene.expect(xStats).toBeDisabled();
      scene.expect(reason).toExist();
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
      scene.expect(xStats).toBeDisabled(false);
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
        scene.expect(xStats).toBeDisabled(false);
        scene.expect(reason).toBeAbsent();
      }
    }),
  );
});
