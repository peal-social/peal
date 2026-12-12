import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Redacted, Stream } from "effect";
import { Component, Query } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { complaintRight, dataRights, recipientCategories } from "peal-contract/data-processing";
import { InvitationId } from "peal-domain-access/Invitation/Invitation.id";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DeliveryId } from "peal-domain-webhooks/Delivery/Delivery.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { Url } from "peal-domain-webhooks/Endpoint/Url";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import { AccessUI, LegalUI, WebhooksUI } from "#api/domain-ui.ts";
import { CurrentSessionQuery, ShowToastCommand } from "#app-context.ts";
import {
  AuthDisableTwoFactorCommand,
  AuthEnableTwoFactorCommand,
  AuthListSessionsCommand,
  AuthRevokeOtherSessionsCommand,
  AuthRevokeSessionCommand,
  AuthVerifyTotpCommand,
} from "#auth/commands.ts";
import { AuthError } from "#auth/service.ts";
import { createTranslator } from "#i18n/translator.ts";
import {
  AccountProfilePage,
  AccountSecurityPage,
  MembersSettingsPage,
  WebhooksSettingsPage,
} from "#pages/settings.ts";
import { ApiKeysSettingsPage } from "#pages/settings/security.ts";

const atIndex = (locator: Locator.Locator, index: number): Locator.Locator =>
  Locator.make(`${locator.description}[${String(index)}]`, (root) => {
    const match = Locator.all(root, locator)[index];

    return match === undefined ? [] : [match];
  });

const directChild = (parent: Locator.Locator, child: Locator.Locator): Locator.Locator =>
  Locator.make(`${parent.description} > ${child.description}`, (root) => {
    const matched = new Set<Locator.Node>(child.all(root));
    const found = new Set<Locator.Node>();
    const collect = (node: Locator.Node): void => {
      for (const entry of node.children ?? []) {
        if (entry.tag === undefined) {
          collect(entry);
        } else if (matched.has(entry)) {
          found.add(entry);
        }
      }
    };

    for (const outer of parent.all(root)) {
      collect(outer);
    }

    return Locator.elements(root).filter((node) => found.has(node));
  });

const wsId = WorkspaceId.make("ws_0000000000000000000000000000007c");
const ownerId = UserId.make("usr_00000000000000000000000000000001");
const adminId = UserId.make("usr_00000000000000000000000000000002");
const editorId = UserId.make("usr_00000000000000000000000000000003");
const endpointId = EndpointId.make("ep_00000000000000000000000000000001");

const sampleUser = {
  activeWorkspaceId: wsId,
  email: "claire@example.com",
  emailVerified: true,
  id: ownerId,
  impersonatedBy: null,
  language: "en",
  name: "Claire Synthetic",
  role: null,
  twoFactorEnabled: false,
};

const noopToasts = ShowToastCommand.toLayer(Effect.succeed(() => Effect.void));

describe("MembersSettingsPage rules and invitation link wiring", () => {
  it.effect(
    "enforces member-rules for an admin manager and generates localized invitation links",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("fr");
        const invId = InvitationId.make("inv_00000000000000000000000000000099");
        let copiedText = "";
        const previousClipboard = globalThis.navigator?.clipboard;

        Object.defineProperty(globalThis, "navigator", {
          configurable: true,
          value: {
            clipboard: {
              writeText: async (text: string) => {
                copiedText = text;
              },
            },
          },
        });

        try {
          const MembersLayer = Layer.mergeAll(
            AccessUI.Members.toLayer(
              Effect.succeed(() =>
                Stream.make({
                  cursor: 1,
                  state: Option.some({
                    invitations: {},
                    members: {
                      [adminId]: "admin" as const,
                      [editorId]: "editor" as const,
                      [ownerId]: "owner" as const,
                    },
                    name: "Studio",
                    slug: Slug.make("studio"),
                    twoStepRequired: false,
                  }),
                }),
              ),
            ),
            AccessUI.PendingInvitations.toLayer(
              Effect.succeed(() =>
                Effect.succeed({
                  invitations: [
                    {
                      email: "newbie@example.com",
                      expiresAt: DateTime.makeUnsafe("2026-12-20T12:00:00Z"),
                      invitationId: invId,
                      invitedBy: ownerId,
                      role: "editor" as const,
                    },
                  ],
                }),
              ),
            ),
            AccessUI.Invite.toLayer(Effect.succeed(() => Effect.die("unused"))),
            AccessUI.CancelInvitation.toLayer(Effect.succeed(() => Effect.die("unused"))),
            AccessUI.ChangeRole.toLayer(Effect.succeed(() => Effect.die("unused"))),
            AccessUI.RemoveMember.toLayer(Effect.succeed(() => Effect.die("unused"))),
            Query.layer(),
          );

          const Page = Component.provide(MembersSettingsPage, MembersLayer);

          const play = yield* HtmlPlay.make(Page, {
            currentUserId: adminId,
            locale: "fr",
            origin: "https://app.peal.social",
            permissions: [
              "member:read",
              "member:update",
              "member:delete",
              "invitation:create",
              "invitation:cancel",
            ],
            workspaceId: wsId,
          }).pipe(Effect.provide(TestHost.layer()));

          // Admin sees "You" badge on themselves and cannot remove the owner or themselves.
          yield* play.expect(Locator.text(tr.t("WorkspaceSettings.members.you"))).toExist();
          yield* play
            .expect(
              HtmlLocator.role("button", {
                name: tr.t("WorkspaceSettings.members.removeMember", { name: ownerId }),
              }),
            )
            .toHaveCount(0);
          yield* play
            .expect(
              HtmlLocator.role("button", {
                name: tr.t("WorkspaceSettings.members.removeMember", { name: adminId }),
              }),
            )
            .toHaveCount(0);
          yield* play
            .expect(
              HtmlLocator.role("button", {
                name: tr.t("WorkspaceSettings.members.removeMember", { name: editorId }),
              }),
            )
            .toExist();

          // Clicking Copy link copies the localized FR invitation URL via invitationLink().
          yield* play.click(
            HtmlLocator.role("button", {
              name: tr.t("WorkspaceSettings.invitations.copyLinkFor", {
                email: "newbie@example.com",
              }),
            }),
          );

          yield* play
            .expect(
              Locator.text(
                tr.t("WorkspaceSettings.invitations.linkCopied", {
                  email: "newbie@example.com",
                }),
              ),
            )
            .toExist();
          assert.strictEqual(copiedText, `https://app.peal.social/fr/invitations/${invId}`);
        } finally {
          if (previousClipboard !== undefined) {
            Object.defineProperty(globalThis, "navigator", {
              configurable: true,
              value: { clipboard: previousClipboard },
            });
          }
        }
      }),
  );
});

describe("ApiKeysSettingsPage publishing capability indicator", () => {
  it.effect(
    "shows mayPublish indicator on existing keys and updates live on create-form permission toggles",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const KeysLayer = Layer.mergeAll(
          AccessUI.Keys.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  keys: {
                    key_draft_0001: {
                      createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                      expiresAt: null,
                      makerId: ownerId,
                      name: "Draft Bot",
                      permissions: ["post:read", "post:create"],
                      revokedAt: null,
                      start: "peal_drf",
                    },
                    key_pub_000001: {
                      createdAt: DateTime.makeUnsafe("2026-12-02T10:00:00Z"),
                      expiresAt: null,
                      makerId: ownerId,
                      name: "Publisher CI",
                      permissions: ["post:read", "post:publish"],
                      revokedAt: null,
                      start: "peal_pub",
                    },
                  },
                }),
              }),
            ),
          ),
          AccessUI.RevokeKey.toLayer(Effect.succeed(() => Effect.die("unused"))),
          noopToasts,
          Query.layer(),
        );

        const Page = Component.provide(ApiKeysSettingsPage, KeysLayer);
        const play = yield* HtmlPlay.make(Page, {
          locale: "en",
          workspaceId: wsId,
        }).pipe(Effect.provide(TestHost.layer()));

        const canPublishLabel = tr.t("WorkspaceSettings.apiKeys.publishing", { allowed: "yes" });
        const cannotPublishLabel = tr.t("WorkspaceSettings.apiKeys.publishing", { allowed: "no" });

        // Draft key + initial create form both show cannot-publish; publisher key shows can-publish.
        yield* play.expect(Locator.text(canPublishLabel)).toHaveCount(1);
        yield* play.expect(Locator.text(cannotPublishLabel)).toHaveCount(2);

        // Permission toggles expose selection state via aria-pressed.
        const postReadToggle = HtmlLocator.role("button", { name: "post:read" });
        const postPublishToggle = HtmlLocator.role("button", { name: "post:publish" });

        yield* play.expect(postReadToggle).toHaveAttribute("aria-pressed", "true");
        yield* play.expect(postPublishToggle).toHaveAttribute("aria-pressed", "false");

        // Toggling post:publish in the create form flips aria-pressed and the indicator to can-publish.
        yield* play.click(postPublishToggle);
        yield* play.expect(postPublishToggle).toHaveAttribute("aria-pressed", "true");
        yield* play.expect(Locator.text(canPublishLabel)).toHaveCount(2);
      }),
  );
});

describe("AccountSecurityPage 2FA QR code and revoke-other-sessions wiring", () => {
  it.effect(
    "renders qrCodeSvg during 2FA verification and classifies revoke-other-sessions refusal via settingsErrorKey",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const SecurityLayer = Layer.mergeAll(
          CurrentSessionQuery.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                hasPassword: true,
                origin: "https://app.peal.social",
                user: sampleUser,
              }),
            ),
          ),
          AuthListSessionsCommand.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                fresh: true,
                sessions: [
                  { id: "sess_current", token: null, userAgent: "Browser A" },
                  {
                    id: "sess_other",
                    token: Redacted.make("tok_other"),
                    userAgent: "Browser B",
                  },
                ],
              }),
            ),
          ),
          AuthEnableTwoFactorCommand.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                backupCodes: [Redacted.make("AAAA-1111")],
                totpUri: Redacted.make(
                  "otpauth://totp/Peal:claire@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Peal",
                ),
              }),
            ),
          ),
          AuthDisableTwoFactorCommand.toLayer(Effect.succeed(() => Effect.void)),
          AuthVerifyTotpCommand.toLayer(
            Effect.succeed(() => Effect.succeed({ userId: sampleUser.id })),
          ),
          AuthRevokeSessionCommand.toLayer(Effect.succeed(() => Effect.void)),
          AuthRevokeOtherSessionsCommand.toLayer(
            Effect.succeed(() =>
              Effect.fail(
                AuthError.make({
                  code: "RATE_LIMITED",
                  message: "Too fast",
                  status: 429,
                }),
              ),
            ),
          ),
          noopToasts,
          Query.layer(),
        );

        const Page = Component.provide(AccountSecurityPage, SecurityLayer);
        const play = yield* HtmlPlay.make(Page, {
          locale: "en",
          pathname: `/${wsId}/settings/account/security`,
        }).pipe(Effect.provide(TestHost.layer()));

        // Deduplicated TwoStep.off (badge only, never duplicated in row description)
        yield* play.expect(Locator.text(tr.t("TwoStep.off"), { exact: true })).toHaveCount(1);

        // Session rows are direct children of settings-card so divide-row-inset draws dividers
        const sessionsCard = Locator.attr("data-slot", "settings-card");
        const directSessionRows = directChild(
          sessionsCard,
          Locator.attr("data-slot", "settings-row"),
        );

        yield* play.expect(sessionsCard).toHaveCount(2);
        yield* play.expect(directSessionRows).toHaveCount(4);

        // Start 2FA enrollment -> submit password -> enroll returns redacted totpUri
        yield* play.click(HtmlLocator.role("button", { name: tr.t("TwoStep.turnOn") }));
        yield* play.type(HtmlLocator.label(tr.t("TwoStep.password")), "correct-horse-battery");
        yield* play.click(HtmlLocator.role("button", { name: tr.t("TwoStep.continue") }));

        // QR code SVG and extracted TOTP secret are both visible
        yield* play.expect(HtmlLocator.role("img", { name: "QR code" })).toExist();
        yield* play.expect(Locator.text("JBSWY3DPEHPK3PXP")).toExist();

        // Clicking "Sign out everywhere else" routes through signOutOtherSessions + settingsErrorKey
        yield* play.click(
          HtmlLocator.role("button", { name: tr.t("AccountSettings.sessions.revokeOthers") }),
        );
        yield* play.expect(Locator.text(tr.t("Settings.errors.tooManyRequests"))).toExist();
      }),
  );
});

describe("WebhooksSettingsPage draft headers, host-move warning, and bulk resend", () => {
  it.effect(
    "warns when moving a saved endpoint with headers to a new host and bulk-resends failed deliveries oldest-first",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const newerFailed = DeliveryId.make("del_00000000000000000000000000000002");
        const olderFailed = DeliveryId.make("del_00000000000000000000000000000001");
        const succeeded = DeliveryId.make("del_00000000000000000000000000000003");
        const resentCalls: (readonly string[])[] = [];

        const WebhooksLayer = Layer.mergeAll(
          WebhooksUI.Endpoints.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  endpoints: {
                    [endpointId]: {
                      createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                      description: "Gateway hook",
                      endpointId,
                      eventTypes: ["post.published" as const],
                      headerNames: ["X-Gateway-Token"],
                      socialAccountIds: [],
                      status: { _tag: "Enabled" as const },
                      updatedAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                      url: Url.make("https://hooks.example.com/peal"),
                    },
                  },
                }),
              }),
            ),
          ),
          WebhooksUI.List.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                cursor: null,
                entries: [
                  {
                    attempts: [],
                    createdAt: DateTime.makeUnsafe("2026-12-05T12:00:00Z"),
                    deliveryId: newerFailed,
                    endpointId,
                    eventId: EventId.make("evt_00000000000000000000000000000002"),
                    nextAttemptAt: null,
                    reason: null,
                    resourceId: "pst_00000000000000000000000000000001",
                    run: 1,
                    status: "failed" as const,
                    type: "post.published" as const,
                    workspaceId: wsId,
                  },
                  {
                    attempts: [],
                    createdAt: DateTime.makeUnsafe("2026-12-04T12:00:00Z"),
                    deliveryId: olderFailed,
                    endpointId,
                    eventId: EventId.make("evt_00000000000000000000000000000001"),
                    nextAttemptAt: null,
                    reason: null,
                    resourceId: "pst_00000000000000000000000000000001",
                    run: 1,
                    status: "failed" as const,
                    type: "post.failed" as const,
                    workspaceId: wsId,
                  },
                  {
                    attempts: [],
                    createdAt: DateTime.makeUnsafe("2026-12-03T12:00:00Z"),
                    deliveryId: succeeded,
                    endpointId,
                    eventId: EventId.make("evt_00000000000000000000000000000003"),
                    nextAttemptAt: null,
                    reason: null,
                    resourceId: "pst_00000000000000000000000000000001",
                    run: 1,
                    status: "succeeded" as const,
                    type: "post.published" as const,
                    workspaceId: wsId,
                  },
                ],
              }),
            ),
          ),
          WebhooksUI.UpdateEndpoint.toLayer(Effect.succeed(() => Effect.die("unused"))),
          WebhooksUI.DeleteEndpoint.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                commandId: "cmd_delete",
                commits: [],
                receipt: { stream: "webhooks", version: 1 },
                reply: undefined,
              }),
            ),
          ),
          WebhooksUI.SendTest.toLayer(Effect.succeed(() => Effect.die("unused"))),
          WebhooksUI.ResendDelivery.toLayer(Effect.succeed(() => Effect.die("unused"))),
          WebhooksUI.ResendDeliveries.toLayer(
            Effect.succeed(({ input }) => {
              resentCalls.push([...input.deliveryIds]);

              return Effect.succeed({
                commandId: "cmd_resend",
                commits: [],
                receipt: { stream: "webhooks", version: 1 },
                reply: { resent: input.deliveryIds },
              });
            }),
          ),
          noopToasts,
          Query.layer(),
        );

        const Page = Component.provide(WebhooksSettingsPage, WebhooksLayer);
        const play = yield* HtmlPlay.make(Page, {
          locale: "en",
          workspaceId: wsId,
        }).pipe(Effect.provide(TestHost.layer()));

        // Edit sits inline inside the endpoint row action group alongside the icon-sm Delete button
        const endpointActions = Locator.attr("data-slot", "webhook-endpoint-actions");
        const editBtn = Locator.inside(
          endpointActions,
          HtmlLocator.role("button", { name: tr.t("Webhooks.edit") }),
        );
        const deleteBtn = Locator.inside(
          endpointActions,
          HtmlLocator.role("button", { name: tr.t("Webhooks.delete") }),
        );

        yield* play.expect(editBtn).toExist();
        yield* play.expect(editBtn).toHaveAttribute("aria-pressed", "false");
        yield* play.expect(deleteBtn).toHaveAttribute("data-size", "icon-sm");
        yield* play.expect(Locator.attr("data-slot", "list-frame")).toBeAbsent();

        // Open Edit form -> move URL to another host -> headersNeedValues warning renders
        yield* play.click(editBtn);
        yield* play.expect(editBtn).toHaveAttribute("aria-pressed", "true");
        yield* play.type(
          atIndex(HtmlLocator.label(tr.t("Webhooks.url")), 1),
          "https://other-host.example.org/peal",
        );
        yield* play.expect(Locator.text(tr.t("Webhooks.headersMoved"))).toExist();
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Settings.cancel") }));
        yield* play.expect(editBtn).toHaveAttribute("aria-pressed", "false");

        // Click "Send all failed again" -> dispatches ResendDeliveries oldest-first
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Webhooks.sendAllFailed") }));

        assert.strictEqual(resentCalls.length, 1);
        assert.deepStrictEqual(resentCalls[0], [olderFailed, newerFailed]);

        // Deleting an endpoint while its inline edit panel is open closes the edit panel cleanly
        yield* play.click(editBtn);
        yield* play.expect(editBtn).toHaveAttribute("aria-pressed", "true");
        yield* play.click(deleteBtn);
        yield* play.expect(editBtn).toHaveAttribute("aria-pressed", "false");
        yield* play
          .expect(HtmlLocator.role("button", { name: tr.t("Settings.cancel") }))
          .toBeAbsent();
      }),
  );
});

describe("AccountProfilePage closure blockers and GDPR/Legal disclosures", () => {
  it.effect(
    "renders closingOf held workspaces, LegalUI.Connections rows, and GDPR Art. 13-21/77 disclosures",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const heldWsId = WorkspaceId.make("ws_00000000000000000000000000000088");
        const closeCalls: string[] = [];

        const AccountLayer = Layer.mergeAll(
          AccessUI.Workspaces.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                workspaces: [
                  {
                    name: "Shared Agency",
                    role: "owner" as const,
                    slug: Slug.make("shared-agency"),
                    twoStepRequired: false,
                    workspaceId: heldWsId,
                  },
                ],
              }),
            ),
          ),
          AccessUI.Closure.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  _tag: "Refused" as const,
                  at: DateTime.makeUnsafe("2026-12-06T12:00:00Z"),
                  reason: "lastOwner" as const,
                  workspaceIds: [heldWsId],
                }),
              }),
            ),
          ),
          AccessUI.CloseAccount.toLayer(
            Effect.succeed(({ input }) => {
              closeCalls.push(input.userId);

              return Effect.succeed({
                commandId: "cmd_close",
                commits: [],
                receipt: { stream: "access", version: 1 },
                reply: { closing: true },
              });
            }),
          ),
          LegalUI.Connections.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                cursor: null,
                entries: [
                  {
                    address: "198.51.100.42",
                    at: DateTime.makeUnsafe("2026-12-06T09:30:00Z"),
                    id: "req_00000000000000000000000000000001",
                    impersonatedBy: null,
                    keyId: null,
                    protocol: "https" as const,
                    signedInWith: "Session" as const,
                    userId: ownerId,
                    workspaceId: wsId,
                  },
                ],
              }),
            ),
          ),
          noopToasts,
          Query.layer(),
        );

        const Page = Component.provide(AccountProfilePage, AccountLayer);
        const play = yield* HtmlPlay.make(Page, {
          locale: "en",
          user: sampleUser,
          workspaceId: wsId,
        }).pipe(Effect.provide(TestHost.layer()));

        // Heading hierarchy: h2 page title -> h3 section titles -> h4 privacy sub-headings,
        // Account deletion group carries danger: true, and zero uiListFrame / nested settings-cards.
        yield* play
          .expect(
            HtmlLocator.role("heading", {
              level: 4,
              name: tr.t("AccountSettings.privacy.rightsTitle"),
            }),
          )
          .toExist();
        yield* play
          .expect(
            HtmlLocator.role("heading", {
              level: 4,
              name: tr.t("AccountSettings.privacy.recipientsTitle"),
            }),
          )
          .toExist();
        yield* play
          .expect(
            Locator.and(
              Locator.attr("data-slot", "settings-section"),
              Locator.attr("data-danger", "true"),
            ),
          )
          .toHaveCount(1);
        yield* play.expect(Locator.attr("data-slot", "list-frame")).toBeAbsent();
        yield* play
          .expect(
            Locator.inside(
              Locator.attr("data-slot", "settings-card"),
              Locator.attr("data-slot", "settings-card"),
            ),
          )
          .toBeAbsent();

        // Held workspace resolved by closingOf() with its display name
        yield* play.expect(Locator.text(tr.t("AccountSettings.delete.lastOwnerTitle"))).toExist();
        yield* play.expect(Locator.text("Shared Agency")).toExist();

        // LegalUI.Connections row rendered
        yield* play.expect(Locator.text("198.51.100.42")).toExist();

        // GDPR disclosures from peal-contract/data-processing rendered
        const firstRight = dataRights[0];
        const firstRecipient = recipientCategories[0];

        assert.isDefined(firstRight);
        assert.isDefined(firstRecipient);
        yield* play.expect(Locator.text(firstRight.right.en)).toExist();
        yield* play.expect(Locator.text(firstRecipient.recipient.en)).toExist();
        yield* play.expect(Locator.text(complaintRight.en)).toExist();

        // Confirmation flow gates CloseAccount behind matching email
        yield* play.click(
          HtmlLocator.role("button", { name: tr.t("AccountSettings.delete.open") }),
        );
        yield* play.type(
          HtmlLocator.label(tr.t("AccountSettings.delete.typeEmail", { email: sampleUser.email })),
          sampleUser.email,
        );
        yield* play.click(
          HtmlLocator.role("button", { name: tr.t("AccountSettings.delete.confirm") }),
        );

        assert.deepStrictEqual(closeCalls, [ownerId]);
      }),
  );
});
