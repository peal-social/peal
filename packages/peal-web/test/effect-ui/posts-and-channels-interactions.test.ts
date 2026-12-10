import { describe, it } from "@effect/vitest";
import { DateTime, Effect, Option } from "effect";
import { Command, Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Menu, MenuEvents, ToggleGroup, ToggleGroupEvents } from "effect/ui/kit";
import { Locator } from "effect/ui/testing";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SocialAccountsUI } from "#api/domain-ui.ts";
import { StartChannelConnectCommand } from "#browser/storage-commands.ts";
import { createTranslator } from "#i18n/translator.ts";
import { ChannelsPage, loadConnectablesCmd, NewChannelPage } from "#pages/channels.ts";
import { PostsPage } from "#pages/posts.ts";
import { AppRoute, localizedRouteOf } from "#routes.ts";

const atIndex = (locator: Locator.Locator, index: number): Locator.Locator =>
  Locator.make(`${locator.description}[${String(index)}]`, (root) => {
    const match = Locator.all(root, locator)[index];

    return match === undefined ? [] : [match];
  });

const wsId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");
const activeId = SocialAccountId.make("sa_00000000000000000000000000000011");
const reconnectId = SocialAccountId.make("sa_00000000000000000000000000000012");
const disabledId = SocialAccountId.make("sa_00000000000000000000000000000013");
const pendingId = SocialAccountId.make("sa_00000000000000000000000000000014");
const disabledReconnectId = SocialAccountId.make("sa_00000000000000000000000000000015");

const postDraftId = PostId.make("pst_00000000000000000000000000000001");
const postApprovalId = PostId.make("pst_00000000000000000000000000000002");
const postScheduledId = PostId.make("pst_00000000000000000000000000000003");

const samplePosts = [
  // Intentionally placed out of visual group order (draft before approval and scheduled)
  // to verify keyboard navigation follows rendered group order: approval -> scheduled -> draft.
  {
    createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
    postId: postDraftId,
    result: null,
    scheduledAt: null,
    socialAccountIds: [activeId],
    status: "draft" as const,
    tagIds: [],
  },
  {
    createdAt: DateTime.makeUnsafe("2026-12-02T10:00:00Z"),
    postId: postApprovalId,
    result: null,
    scheduledAt: DateTime.makeUnsafe("2026-12-10T10:00:00Z"),
    socialAccountIds: [activeId],
    status: "pendingApproval" as const,
    tagIds: [],
  },
  {
    createdAt: DateTime.makeUnsafe("2026-12-03T10:00:00Z"),
    postId: postScheduledId,
    result: null,
    scheduledAt: DateTime.makeUnsafe("2026-12-11T10:00:00Z"),
    socialAccountIds: [activeId],
    status: "scheduled" as const,
    tagIds: [],
  },
];

const sampleRoster = {
  accounts: {
    [activeId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Active Channel",
      handle: "@active",
      label: null,
      login: null,
      platform: "mastodon" as const,
      reconnectNeeded: false,
      status: "active" as const,
      tokenExpiresAt: null,
      tokenRenews: true,
    },
    [reconnectId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Reconnect Channel",
      handle: "@reconnect",
      label: null,
      login: null,
      platform: "facebook" as const,
      reconnectNeeded: true,
      status: "reconnectNeeded" as const,
      tokenExpiresAt: null,
      tokenRenews: false,
    },
    [disabledId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Disabled Channel",
      handle: "@disabled",
      label: null,
      login: null,
      platform: "instagram" as const,
      reconnectNeeded: false,
      status: "disabled" as const,
      tokenExpiresAt: null,
      tokenRenews: true,
    },
    [pendingId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Pending Channel",
      handle: "@pending",
      label: null,
      login: null,
      platform: "bluesky" as const,
      reconnectNeeded: false,
      status: "pending" as const,
      tokenExpiresAt: null,
      tokenRenews: true,
    },
    [disabledReconnectId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Disabled Reconnect Channel",
      handle: "@disabled-reconnect",
      label: null,
      login: null,
      platform: "x" as const,
      reconnectNeeded: true,
      status: "disabled" as const,
      tokenExpiresAt: null,
      tokenRenews: false,
    },
  },
};

const loadPostsScene = () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(PostsPage, {
      initialLayout: "list",
      initialTab: "all",
      locale: "en",
      workspaceId: wsId,
    });

    scene
      .loaded("posts", [{ cursor: null, entries: samplePosts }] as never)
      .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
      .loaded("today", CalendarDay.make("2026-12-07"));

    return scene;
  });

describe("PostsPage keyboard selection and pointer modality arbitration", () => {
  it.effect(
    "handles browser Shift+J and Shift+K range selection, Escape anchor reset, Caps Lock, and tab switches",
    () =>
      Effect.gen(function* () {
        const scene = yield* loadPostsScene();
        const rows = HtmlLocator.role("option");
        const row0 = atIndex(rows, 0);
        const row1 = atIndex(rows, 1);
        const row2 = atIndex(rows, 2);
        const list = HtmlLocator.role("listbox");

        // Visual grouped order: row 0 = approval (0002), row 1 = scheduled (0003), row 2 = draft (0001).
        scene
          .expect(rows)
          .toHaveCount(3)
          .expect(row0)
          .toHaveText(/0002/u)
          .expect(row1)
          .toHaveText(/0003/u)
          .expect(row2)
          .toHaveText(/0001/u);

        scene
          .fireDocument("keydown", { key: "j", shift: false })
          .expect(list)
          .toHaveAttributes({ "data-modality": "keyboard" })
          .expect(row0)
          .toHaveAttributes({ "data-active": "true", "data-selected": "false" })
          .expect(row1)
          .toHaveAttributes({ "data-active": "false", "data-selected": "false" });

        // Browser sends uppercase "J" with shift: true for Shift+J.
        scene
          .fireDocument("keydown", { key: "J", shift: true })
          .expect(row0)
          .toHaveAttributes({ "data-active": "false", "data-selected": "true" })
          .expect(row1)
          .toHaveAttributes({ "data-active": "true", "data-selected": "true" })
          .expect(row2)
          .toHaveAttributes({ "data-active": "false", "data-selected": "false" });

        // Extend once more with Shift+J to include the draft group row.
        scene
          .fireDocument("keydown", { key: "J", shift: true })
          .expect(row0)
          .toHaveAttributes({ "data-selected": "true" })
          .expect(row1)
          .toHaveAttributes({ "data-selected": "true" })
          .expect(row2)
          .toHaveAttributes({ "data-active": "true", "data-selected": "true" });

        // Browser sends uppercase "K" with shift: true for Shift+K.
        scene
          .fireDocument("keydown", { key: "K", shift: true })
          .expect(row0)
          .toHaveAttributes({ "data-selected": "true" })
          .expect(row1)
          .toHaveAttributes({ "data-active": "true", "data-selected": "true" })
          .expect(row2)
          .toHaveAttributes({ "data-active": "false", "data-selected": "false" });

        // Escape clears both selectedKeys and anchorKey while keeping activeKey on row 1.
        // Moving down with Caps Lock "J" (shift: false) to row 2 and pressing Shift+K WITHOUT pressing x
        // must select [row1, row2] from the fresh anchor at row 2 (not the stale row 0 anchor).
        scene
          .fireDocument("keydown", { key: "Escape" })
          .expect(row0)
          .toHaveAttributes({ "data-selected": "false" })
          .expect(row1)
          .toHaveAttributes({ "data-active": "true", "data-selected": "false" })
          .fireDocument("keydown", { key: "J", shift: false })
          .expect(row2)
          .toHaveAttributes({ "data-active": "true" })
          .fireDocument("keydown", { key: "k", shift: true })
          .expect(row0)
          .toHaveAttributes({ "data-selected": "false" })
          .expect(row1)
          .toHaveAttributes({ "data-active": "true", "data-selected": "true" })
          .expect(row2)
          .toHaveAttributes({ "data-selected": "true" });

        // Caps Lock "X" toggles selection on active row (row 1).
        scene
          .fireDocument("keydown", { key: "X", shift: false })
          .expect(row1)
          .toHaveAttributes({ "data-selected": "false" })
          .expect(row2)
          .toHaveAttributes({ "data-selected": "true" });

        // Switching tabs resets stale selection/activeKey so x, Shift+J, and o act on the visible draft row.
        scene
          .click(HtmlLocator.role("tab", { name: "Drafts" }))
          .loaded("posts", [{ cursor: null, entries: [samplePosts[0]] }] as never)
          .expect(rows)
          .toHaveCount(1)
          .fireDocument("keydown", { key: "x", shift: false })
          .expect(atIndex(rows, 0))
          .toHaveAttributes({ "data-active": "true", "data-selected": "true" })
          .fireDocument("keydown", { key: "o", shift: false })
          .expectExact(
            Router.push(
              AppRoute,
              localizedRouteOf(
                AppRoute.WorkspacePostDetail({
                  params: { postId: postDraftId, workspaceId: wsId },
                }),
                "en",
              ),
            ),
          )
          .resolve(Router.Push, undefined as never);
      }),
  );

  it.effect(
    "blocks stationary hover in keyboard mode, unlocks on >=4px move or pointerdown, and ignores hover while context menu is open",
    () =>
      Effect.gen(function* () {
        const scene = yield* loadPostsScene();
        const rows = HtmlLocator.role("option");
        const row0 = atIndex(rows, 0);
        const row2 = atIndex(rows, 2);
        const list = HtmlLocator.role("listbox");

        // Press j to enter keyboard modality on row 0.
        scene
          .fireDocument("keydown", { key: "j", shift: false })
          .expect(list)
          .toHaveAttributes({ "data-modality": "keyboard" })
          .expect(row0)
          .toHaveAttributes({ "data-active": "true" });

        // Stationary pointerenter on row 2 must NOT steal activeKey while modality is "keyboard".
        scene
          .fire(row2, "pointerenter")
          .expect(row0)
          .toHaveAttributes({ "data-active": "true" })
          .expect(row2)
          .toHaveAttributes({ "data-active": "false" });

        // First pointermove establishes origin; sub-threshold jitter (< 4px) stays in keyboard mode.
        scene
          .fire(list, "pointermove", { x: 100, y: 100 })
          .fire(list, "pointermove", { x: 101, y: 101 })
          .expect(list)
          .toHaveAttributes({ "data-modality": "keyboard" })
          .fire(row2, "pointerenter")
          .expect(row0)
          .toHaveAttributes({ "data-active": "true" });

        // Moving >= 4px Manhattan distance restores pointer modality and allows hover to focus row 2.
        scene
          .fire(list, "pointermove", { x: 105, y: 100 })
          .expect(list)
          .toHaveAttributes({ "data-modality": "pointer" })
          .fire(row2, "pointerenter")
          .expect(row2)
          .toHaveAttributes({ "data-active": "true" })
          .expect(row0)
          .toHaveAttributes({ "data-active": "false" });

        // Re-enter keyboard mode via k, then verify pointerdown also restores pointer modality.
        scene
          .fireDocument("keydown", { key: "k", shift: false })
          .expect(list)
          .toHaveAttributes({ "data-modality": "keyboard" })
          .fire(list, "pointerdown")
          .expect(list)
          .toHaveAttributes({ "data-modality": "pointer" });

        // While a row's context menu is open in pointer mode, hovering another row must NOT steal activeKey.
        scene
          .childEmit(
            Menu,
            `post-ctx-${postApprovalId}`,
            MenuEvents.RequestedOpen({ reason: "trigger-press", triggerId: null }),
          )
          .expect(row0)
          .toHaveAttributes({ "data-active": "true" })
          .fire(row2, "pointerenter")
          .expect(row0)
          .toHaveAttributes({ "data-active": "true" })
          .expect(row2)
          .toHaveAttributes({ "data-active": "false" });
      }),
  );
});

describe("ChannelsPage reconnectNeeded / disabled / pending status handling", () => {
  it.effect(
    "renders distinct status badges, guards pending actions, aligns views with viewOfChannel, and sends exact toggle payloads",
    () =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(ChannelsPage, {
          locale: "en",
          workspaceId: wsId,
        });

        scene.loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never);

        const turnedOffBadge = Locator.and(
          Locator.attr("data-slot", "badge"),
          Locator.text("Turned off", { exact: true }),
        );
        const reconnectBadge = Locator.and(
          Locator.attr("data-slot", "badge"),
          Locator.text("Reconnect needed", { exact: true }),
        );
        const pendingBadge = Locator.and(
          Locator.attr("data-slot", "badge"),
          Locator.text("Waiting for room", { exact: true }),
        );

        // Two disabled channels ("Disabled" + "Disabled Reconnect"), two reconnectNeeded badges, one pending badge.
        scene
          .expect(turnedOffBadge)
          .toHaveCount(2)
          .expect(reconnectBadge)
          .toHaveCount(2)
          .expect(pendingBadge)
          .toHaveCount(1);

        // Pending row has no Reconnect link and its Rename / Power / Disconnect buttons are all disabled.
        scene.expect(Locator.text("Reconnect Pending Channel on Bluesky")).toBeAbsent();
        const pendingRename = HtmlLocator.role("button", { name: "Rename @pending" });
        scene.expect(pendingRename).toBeDisabled();
        const disconnectButtons = HtmlLocator.role("button", { name: "Disconnect" });
        scene.expect(atIndex(disconnectButtons, 3)).toBeDisabled();

        // Clicking the power toggle on the reconnectNeeded row sends DisableAccount with exact accountId.
        const turnOffButtons = HtmlLocator.role("button", { name: "Turn off" });
        scene
          .expect(turnOffButtons)
          .toHaveCount(3)
          .click(atIndex(turnOffButtons, 1))
          .expectExact(
            Command.match(
              SocialAccountsUI.DisableAccount.make({ input: { accountId: reconnectId } }),
              { onFailure: () => null, onSuccess: () => null },
            ),
          )
          .resolve(SocialAccountsUI.DisableAccount, {
            _tag: "CommandDone",
          } as never);

        // Clicking the power toggle on the disabled row sends EnableAccount with exact accountId.
        const turnOnButtons = HtmlLocator.role("button", { name: "Turn on" });
        scene
          .expect(turnOnButtons)
          .toHaveCount(2)
          .click(atIndex(turnOnButtons, 0))
          .expectExact(
            Command.match(
              SocialAccountsUI.EnableAccount.make({ input: { accountId: disabledId } }),
              { onFailure: () => null, onSuccess: () => null },
            ),
          )
          .resolve(SocialAccountsUI.EnableAccount, {
            _tag: "CommandDone",
          } as never);

        // Pending row's power toggle is disabled.
        scene.expect(atIndex(turnOffButtons, 2)).toBeDisabled();

        // "Needs attention" view matches canonical viewOfChannel: reconnectNeeded + pending, NOT disabled+reconnectNeeded.
        scene
          .childEmit(
            ToggleGroup,
            "channels-view-tabs",
            ToggleGroupEvents.Toggled({ value: ["attention"] }),
          )
          .expect(Locator.text("Reconnect Channel", { exact: true }))
          .toExist()
          .expect(Locator.text("Pending Channel", { exact: true }))
          .toExist()
          .expect(Locator.text("Disabled Reconnect Channel", { exact: true }))
          .toBeAbsent()
          .expect(Locator.text("Disabled Channel", { exact: true }))
          .toBeAbsent()
          .expect(Locator.text("Active Channel", { exact: true }))
          .toBeAbsent();

        // "Turned off" view matches canonical viewOfChannel: disabled channels only.
        scene
          .childEmit(
            ToggleGroup,
            "channels-view-tabs",
            ToggleGroupEvents.Toggled({ value: ["off"] }),
          )
          .expect(Locator.text("Disabled Channel", { exact: true }))
          .toExist()
          .expect(Locator.text("Disabled Reconnect Channel", { exact: true }))
          .toExist()
          .expect(Locator.text("Pending Channel", { exact: true }))
          .toBeAbsent()
          .expect(Locator.text("Reconnect Channel", { exact: true }))
          .toBeAbsent()
          .expect(Locator.text("Active Channel", { exact: true }))
          .toBeAbsent();
      }),
  );

  it.effect(
    "NewChannelPage renders LinkedIn profile/page labels and scopes connecting state to the clicked login only",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const scene = yield* HtmlScene.make(NewChannelPage, {
          locale: "en",
          platform: "linkedin",
          reconnectAccountId: null,
          workspaceId: wsId,
        });

        scene.expectHas(loadConnectablesCmd).resolve(loadConnectablesCmd, {
          _tag: "ConnectablesLoaded",
          connectables: [
            {
              logins: ["linkedinProfile", "linkedinPage"],
              platform: "linkedin",
              server: false,
              signIn: "page",
            },
          ],
        } as never);

        const profileLabel = tr.t("LinkedInChannels.connect", { connection: "linkedinProfile" });
        const pageLabel = tr.t("LinkedInChannels.connect", { connection: "linkedinPage" });
        const connectingLabel = tr.t("LinkedInChannels.connecting");

        const profileBtn = HtmlLocator.role("button", { name: profileLabel });
        const pageBtn = HtmlLocator.role("button", { name: pageLabel });

        scene
          .expect(Locator.text("LinkedIn", { exact: true }))
          .toExist()
          .expect(profileBtn)
          .toExist()
          .expect(pageBtn)
          .toExist()
          .expect(
            Locator.text(tr.t("LinkedInChannels.description", { connection: "linkedinProfile" })),
          )
          .toExist()
          .expect(
            Locator.text(tr.t("LinkedInChannels.description", { connection: "linkedinPage" })),
          )
          .toExist();

        // Clicking profile connect puts ONLY the profile button in connecting state;
        // the company pages button stays disabled with its original label (not "Opening…").
        scene
          .click(profileBtn)
          .expectHas(StartChannelConnectCommand)
          .expect(HtmlLocator.role("button", { name: connectingLabel }))
          .toHaveCount(1)
          .expect(HtmlLocator.role("button", { name: connectingLabel }))
          .toBeDisabled()
          .expect(pageBtn)
          .toExist()
          .expect(pageBtn)
          .toBeDisabled();

        // When OAuth start fails, both buttons re-enable with their original labels.
        scene
          .resolve(StartChannelConnectCommand, {
            _tag: "ConnectFailed",
            message: "Unable to start LinkedIn sign-in",
          } as never)
          .expect(HtmlLocator.role("button", { name: connectingLabel }))
          .toBeAbsent()
          .expect(profileBtn)
          .toExist()
          .expect(pageBtn)
          .toExist();
      }),
  );
});
