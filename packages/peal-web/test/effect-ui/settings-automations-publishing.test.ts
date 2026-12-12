import { describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { Command } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Checkbox, CheckboxEvents, Menu, MenuEvents, Select, SelectEvents } from "effect/ui/kit";
import { Locator } from "effect/ui/testing";
import { FollowUpRuleId } from "peal-domain-publishing/FollowUps/FollowUpRule.id";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { NameInUse } from "peal-domain-publishing/Saved/Name.aggregate";
import { LimitReached } from "peal-domain-publishing/Saved/Saved.aggregate";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { SocialAccountSetId } from "peal-domain-publishing/Set/SocialAccountSet.id";
import { SignatureId } from "peal-domain-publishing/Signature/Signature.id";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PublishingUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { ShowToastCommand } from "#app-context.ts";
import { maxChannelLabelLength } from "#channels/channel-label.ts";
import { createTranslator } from "#i18n/translator.ts";
import { ChannelsPage } from "#pages/channels.ts";
import { TagsSettingsPage } from "#pages/settings.ts";
import { FollowUpsSettingsPage, QueuesSettingsPage } from "#pages/settings/automations.ts";
import { ChannelSetsSettingsPage, SignaturesSettingsPage } from "#pages/settings/publishing.ts";

const wsId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");
const blueskyId = SocialAccountId.make("sa_00000000000000000000000000000001");
const xId = SocialAccountId.make("sa_00000000000000000000000000000002");
const linkedinId = SocialAccountId.make("sa_00000000000000000000000000000003");

const sampleRoster = {
  accounts: {
    [blueskyId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Peal Bluesky",
      handle: "@peal.bsky.social",
      label: null,
      login: null,
      platform: "bluesky" as const,
      reconnectNeeded: false,
      status: "active" as const,
      tokenExpiresAt: null,
      tokenRenews: true,
    },
    [xId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Peal X",
      handle: "@peal_x",
      label: null,
      login: null,
      platform: "x" as const,
      reconnectNeeded: false,
      status: "active" as const,
      tokenExpiresAt: null,
      tokenRenews: true,
    },
    [linkedinId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Peal LinkedIn",
      handle: "peal-linkedin",
      label: null,
      login: null,
      platform: "linkedin" as const,
      reconnectNeeded: false,
      status: "active" as const,
      tokenExpiresAt: null,
      tokenRenews: true,
    },
  },
};

const emptyShelf = {
  defaultQueue: null,
  defaultSignatures: [],
  endedFollowUpRule: [],
  endedRecyclingRule: [],
  feed: [],
  followUpRule: [],
  queue: [],
  recyclingRule: [],
  set: [],
  signature: [],
  tag: [],
};

describe("ChannelsPage rename validation via labelUpdateOf", () => {
  it.effect("trims valid labels, clears whitespace-only labels, and blocks invalid labels", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(ChannelsPage, {
        locale: "en",
        workspaceId: wsId,
      });

      scene.loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never);

      // Rename is in the Bluesky channel's ⋯ menu.
      const renameMenu = `channel-menu-${blueskyId}`;

      // Open rename dialog on Bluesky channel.
      scene
        .childEmit(Menu, renameMenu, MenuEvents.Picked({ value: "rename" }))
        .type(HtmlLocator.label("Name in Peal"), "  Launch feed  ")
        .click(HtmlLocator.role("button", { name: "Save" }))
        .expectExact(
          Command.match(
            SocialAccountsUI.RenameAccount.make({
              input: { accountId: blueskyId, label: "Launch feed" },
            }),
            { onFailure: () => null, onSuccess: () => null },
          ),
        )
        .resolve(SocialAccountsUI.RenameAccount, { _tag: "CommandDone" } as never);

      // Whitespace-only input sends null (clears the custom label).
      scene
        .childEmit(Menu, renameMenu, MenuEvents.Picked({ value: "rename" }))
        .type(HtmlLocator.label("Name in Peal"), "   ")
        .click(HtmlLocator.role("button", { name: "Save" }))
        .expectExact(
          Command.match(
            SocialAccountsUI.RenameAccount.make({
              input: { accountId: blueskyId, label: null },
            }),
            { onFailure: () => null, onSuccess: () => null },
          ),
        )
        .resolve(SocialAccountsUI.RenameAccount, { _tag: "CommandDone" } as never);

      // Label exceeding maxChannelLabelLength or containing control characters disables Save.
      scene
        .childEmit(Menu, renameMenu, MenuEvents.Picked({ value: "rename" }))
        .type(HtmlLocator.label("Name in Peal"), "a".repeat(maxChannelLabelLength + 1))
        .expect(HtmlLocator.role("button", { name: "Save" }))
        .toBeDisabled()
        .type(HtmlLocator.label("Name in Peal"), "Line one\nLine two")
        .expect(HtmlLocator.role("button", { name: "Save" }))
        .toBeDisabled();
    }),
  );
});

describe("SignaturesSettingsPage via signatureDetailsOf and savedItemErrorOf", () => {
  it.effect(
    "validates platform scope + default toggle, submits trimmed details, and maps LimitReached",
    () =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(SignaturesSettingsPage, {
          locale: "en",
          workspaceId: wsId,
        });

        scene
          .loaded("shelf", { cursor: 1, state: Option.some(emptyShelf) } as never)
          .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never);

        const submitBtn = HtmlLocator.role("button", { name: "Add the signature" });

        // Empty draft cannot submit.
        scene.expect(submitBtn).toBeDisabled();

        // Platform scope without a chosen platform stays disabled.
        scene
          .type(HtmlLocator.label("Name"), "  Team sign-off  ")
          .type(HtmlLocator.label("Text"), "  The Peal team  ")
          .childEmit(
            Select,
            "signature-create-scope",
            SelectEvents.Picked({ reason: "item-press", value: "platform" }),
          )
          .expect(submitBtn)
          .toBeDisabled();

        // Choosing a platform and marking default enables submit and dispatches trimmed details.
        scene
          .childEmit(
            Select,
            "signature-create-platform",
            SelectEvents.Picked({ reason: "item-press", value: "bluesky" }),
          )
          .childEmit(Checkbox, "signature-default", CheckboxEvents.Toggled({ checked: true }))
          .expect(submitBtn)
          .toBeDisabled(false)
          .click(submitBtn)
          .resolve(AllocateIdCommand, "sig_01")
          .expectExact(
            Command.match(
              PublishingUI.CreateSignature.make({
                input: {
                  isDefault: true,
                  name: "Team sign-off",
                  scope: { _tag: "platform", platform: "bluesky" },
                  signatureId: SignatureId.make("sig_01"),
                  text: "The Peal team",
                  workspaceId: wsId,
                },
              }),
              { onFailure: () => null, onSuccess: () => null },
            ),
          )
          .fail(PublishingUI.CreateSignature, {
            _tag: "Rejected",
            commandId: "cmd_sig_1",
            rejection: LimitReached.make({ kind: "signature", maximum: 50 }),
          })
          .expect(HtmlLocator.role("alert"))
          .toHaveText(/50 signatures/u);
      }),
  );

  it.effect("closing one signature select does not clobber another open select", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(SignaturesSettingsPage, {
        locale: "en",
        workspaceId: wsId,
      });

      scene
        .loaded("shelf", { cursor: 1, state: Option.some(emptyShelf) } as never)
        .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never);

      const tr = createTranslator("en");
      const scopeTrigger = HtmlLocator.role("combobox", { name: tr.t("Signatures.scope") });
      const platformTrigger = HtmlLocator.role("combobox", { name: tr.t("Signatures.platform") });

      scene
        .childEmit(
          Select,
          "signature-create-scope",
          SelectEvents.Picked({ reason: "item-press", value: "platform" }),
        )
        .childEmit(
          Select,
          "signature-create-scope",
          SelectEvents.RequestedOpen({ reason: "trigger-press" }),
        )
        .expect(scopeTrigger)
        .toHaveAttribute("aria-expanded", "true")
        .childEmit(
          Select,
          "signature-create-platform",
          SelectEvents.RequestedOpen({ reason: "trigger-press" }),
        )
        .expect(platformTrigger)
        .toHaveAttribute("aria-expanded", "true")
        // Stale close from the previously open Scope select must not close Platform.
        .childEmit(
          Select,
          "signature-create-scope",
          SelectEvents.RequestedClose({ reason: "outside-press" }),
        )
        .expect(platformTrigger)
        .toHaveAttribute("aria-expanded", "true")
        .childEmit(
          Select,
          "signature-create-platform",
          SelectEvents.RequestedClose({ reason: "outside-press" }),
        )
        .expect(platformTrigger)
        .toHaveAttribute("aria-expanded", "false");
    }),
  );
});

describe("ChannelSetsSettingsPage via channelSetDetailsOf, withChannel, and savedItemErrorOf", () => {
  it.effect("orders selected channels by workspace roster and surfaces NameInUse copy", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(ChannelSetsSettingsPage, {
        locale: "en",
        workspaceId: wsId,
      });

      scene
        .loaded("shelf", { cursor: 1, state: Option.some(emptyShelf) } as never)
        .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never);

      const submitBtn = HtmlLocator.role("button", { name: "Add the channel set" });

      // Name alone without any channel selected keeps submit disabled.
      scene.type(HtmlLocator.label("Name"), "  Launch channels  ").expect(submitBtn).toBeDisabled();

      // Tick X first, then Bluesky — withChannel preserves roster order [blueskyId, xId].
      scene
        .childEmit(Checkbox, `channel-set-create-${xId}`, CheckboxEvents.Toggled({ checked: true }))
        .childEmit(
          Checkbox,
          `channel-set-create-${blueskyId}`,
          CheckboxEvents.Toggled({ checked: true }),
        )
        .expect(submitBtn)
        .toBeDisabled(false)
        .click(submitBtn)
        .resolve(AllocateIdCommand, "set_01")
        .expectExact(
          Command.match(
            PublishingUI.CreateSocialAccountSet.make({
              input: {
                name: "Launch channels",
                options: [],
                setId: SocialAccountSetId.make("set_01"),
                socialAccountIds: [blueskyId, xId],
                workspaceId: wsId,
              },
            }),
            { onFailure: () => null, onSuccess: () => null },
          ),
        )
        .fail(PublishingUI.CreateSocialAccountSet, {
          _tag: "Rejected",
          commandId: "cmd_set_1",
          rejection: NameInUse.make({ name: "Launch channels" }),
        })
        .expect(HtmlLocator.role("alert"))
        .toHaveText(/already has a channel set of this name/u);
    }),
  );
});

describe("QueuesSettingsPage via slots.ts and savedItemErrorOf", () => {
  it.effect(
    "deduplicates and orders weekly slots, rejects bad timezones, and submits CreateQueue",
    () =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(QueuesSettingsPage, {
          locale: "en",
          workspaceId: wsId,
        });

        scene
          .loaded("shelf", { cursor: 1, state: Option.some(emptyShelf) } as never)
          .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never);

        const submitBtn = HtmlLocator.role("button", { name: "Add the queue" });
        const addSlotBtn = HtmlLocator.role("button", { name: "Add the slot" });

        // Invalid timezone keeps submit disabled even with a valid name.
        scene
          .type(HtmlLocator.label("Name"), "  Weekdays  ")
          .type(HtmlLocator.label("Time zone"), "Mars/Olympus")
          .expect(submitBtn)
          .toBeDisabled();

        // Add Friday 14:30 then Monday 09:00 twice (deduplicated + sorted Monday before Friday).
        scene
          .type(HtmlLocator.label("Time zone"), "Europe/Paris")
          .childEmit(
            Select,
            "queue-create-day",
            SelectEvents.Picked({ reason: "item-press", value: "friday" }),
          )
          .type(HtmlLocator.label("Time"), "14:30")
          .click(addSlotBtn)
          .childEmit(
            Select,
            "queue-create-day",
            SelectEvents.Picked({ reason: "item-press", value: "monday" }),
          )
          .type(HtmlLocator.label("Time"), "09:00")
          .click(addSlotBtn)
          .click(addSlotBtn)
          .expect(Locator.text("Monday, 09:00"))
          .toHaveCount(1)
          .expect(Locator.text("Friday, 14:30"))
          .toHaveCount(1)
          .expect(Locator.attr("data-slot", "filter-chip"))
          .toHaveCount(2)
          .expect(Locator.attr("data-slot", "filter-chip-remove"))
          .toHaveCount(2)
          .expect(
            HtmlLocator.role("heading", { level: 4, name: "The workspace has no queue yet." }),
          )
          .toExist()
          .expect(submitBtn)
          .toBeDisabled(false)
          .click(submitBtn)
          .resolve(AllocateIdCommand, "que_01")
          .expectExact(
            Command.match(
              PublishingUI.CreateQueue.make({
                input: {
                  isDefault: false,
                  name: "Weekdays",
                  queueId: QueueId.make("que_01"),
                  socialAccountIds: [],
                  timeZone: TimeZone.make("Europe/Paris"),
                  week: [
                    { day: "monday", time: { hour: 9, minute: 0 } },
                    { day: "friday", time: { hour: 14, minute: 30 } },
                  ],
                  workspaceId: wsId,
                },
              }),
              { onFailure: () => null, onSuccess: () => null },
            ),
          )
          .resolve(PublishingUI.CreateQueue, { _tag: "Succeeded" } as never)
          .resolve(ShowToastCommand, undefined as never);
      }),
  );
});

describe("FollowUpsSettingsPage via follow-ups/rules.ts", () => {
  it.effect(
    "filters channels by followUpOfferOn, validates draft via followUpRequestOf, and lists ended rules",
    () =>
      Effect.gen(function* () {
        const endedRuleId = FollowUpRuleId.make("fur_ended");
        const scene = yield* HtmlScene.make(FollowUpsSettingsPage, {
          locale: "en",
          workspaceId: wsId,
        });

        scene
          .loaded("shelf", {
            cursor: 1,
            state: Option.some({
              ...emptyShelf,
              endedFollowUpRule: [endedRuleId],
              followUpRule: [],
            }),
          } as never)
          .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never);

        // Ended rules from rulesOnShelf still render the settings card (not the empty state).
        scene
          .expect(Locator.attr("data-slot", "list-frame"))
          .toBeAbsent()
          .expect(Locator.attr("data-slot", "settings-card"))
          .toHaveCount(2)
          .expect(Locator.text("No rule follows a post up"))
          .toBeAbsent();

        // LinkedIn carries neither comment nor repost so it is omitted from the channel select.
        scene.expect(Locator.text("Peal LinkedIn")).toBeAbsent();

        const startBtn = HtmlLocator.role("button", { name: "Start" });

        // X supports comment only (no repost checkbox).
        scene
          .childEmit(
            Select,
            "follow-up-channel",
            SelectEvents.Picked({ reason: "item-press", value: xId }),
          )
          .expect(HtmlLocator.label("Comment"))
          .toExist()
          .expect(Locator.attr("id", "follow-up-repost"))
          .toBeAbsent()
          .expect(startBtn)
          .toBeDisabled();

        // Bluesky supports both comment and repost; invalid likes ("0") shows validation message.
        scene
          .childEmit(
            Select,
            "follow-up-channel",
            SelectEvents.Picked({ reason: "item-press", value: blueskyId }),
          )
          .expect(Locator.attr("id", "follow-up-repost"))
          .toExist()
          .type(HtmlLocator.label("Likes"), "0")
          .expect(Locator.text("from 1 to 1,000,000"))
          .toExist()
          .expect(startBtn)
          .toBeDisabled();

        // Valid likes + comment starts the rule via PublishingUI.StartFollowUpRule.
        scene
          .type(HtmlLocator.label("Likes"), "25")
          .type(HtmlLocator.label("Comment"), "  Thanks for reading!  ")
          .expect(startBtn)
          .toBeDisabled(false)
          .click(startBtn)
          .resolve(AllocateIdCommand, "fur_new")
          .expectExact(
            Command.match(
              PublishingUI.StartFollowUpRule.make({
                input: {
                  comment: "Thanks for reading!",
                  repost: false,
                  ruleId: FollowUpRuleId.make("fur_new"),
                  scope: { _tag: "Account", socialAccountId: blueskyId },
                  trigger: { _tag: "Likes", likes: 25 },
                  workspaceId: wsId,
                },
              }),
              { onFailure: () => null, onSuccess: () => null },
            ),
          )
          .resolve(PublishingUI.StartFollowUpRule, { _tag: "Succeeded" } as never)
          .resolve(ShowToastCommand, undefined as never);
      }),
  );
});

describe("TagsSettingsPage via tagDetailsOf and savedItemErrorOf", () => {
  it.effect("blocks multiline names, trims valid tags, and renders LimitReached copy", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(TagsSettingsPage, {
        locale: "en",
        workspaceId: wsId,
      });

      scene.loaded("shelf", { cursor: 1, state: Option.some(emptyShelf) } as never);

      const createBtn = HtmlLocator.role("button", { name: "Add the tag" });

      // Multiline name is refused by tagDetailsOf.
      scene.type(HtmlLocator.label("Name"), "Launch\nweek").expect(createBtn).toBeDisabled();

      // Valid name is trimmed and colour picked via uiSelect is dispatched.
      scene
        .type(HtmlLocator.label("Name"), "  Launch  ")
        .childEmit(
          Select,
          "tag-create-colour",
          SelectEvents.Picked({ reason: "item-press", value: "blue" }),
        )
        .expect(createBtn)
        .toBeDisabled(false)
        .click(createBtn)
        .resolve(AllocateIdCommand, "tag_01")
        .expectExact(
          Command.match(
            PublishingUI.CreateTag.make({
              input: {
                colour: "blue",
                name: "Launch",
                tagId: TagId.make("tag_01"),
                workspaceId: wsId,
              },
            }),
            { onFailure: () => null, onSuccess: () => null },
          ),
        )
        .fail(PublishingUI.CreateTag, {
          _tag: "Rejected",
          commandId: "cmd_tag_1",
          rejection: LimitReached.make({ kind: "tag", maximum: 100 }),
        })
        .expect(HtmlLocator.role("alert"))
        .toHaveText(/100 tags/u);
    }),
  );
});
