import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Access } from "../src/Account/Access.view.ts";
import { AccountNotFound } from "../src/Account/AccountNotFound.rejection.ts";
import {
  AccountIdTaken,
  AlreadyConnected,
  ClaimTaken,
} from "../src/Account/ConnectAccount.command.ts";
import { Details } from "../src/Account/Details.view.ts";
import { AccountDisabled, DisableAccount } from "../src/Account/DisableAccount.command.ts";
import {
  AccountDisconnected,
  DisconnectAccount,
} from "../src/Account/DisconnectAccount.command.ts";
import { AccountEnabled, EnableAccount } from "../src/Account/EnableAccount.command.ts";
import { ProfileReceived } from "../src/Account/ProfileReceived.event.ts";
import {
  AccountReconnected,
  ReconnectAccount,
  ReconnectMismatch,
} from "../src/Account/ReconnectAccount.command.ts";
import { AccountRefused } from "../src/Account/RefuseAccount.command.ts";
import { ClaimReleased } from "../src/Account/ReleaseClaim.command.ts";
import { RemoveAccount } from "../src/Account/RemoveAccount.command.ts";
import { AccountRenamed, RenameAccount } from "../src/Account/RenameAccount.command.ts";
import { Roster } from "../src/Account/Roster.view.ts";
import { Allowance, LimitReached, PaymentRequired } from "../src/Allowance.external.ts";
import { TokenIssued } from "../src/Token/TokenIssued.event.ts";
import { Tokens } from "../src/Tokens.external.ts";
import {
  a1,
  a2,
  account1,
  account2,
  as,
  asStaff,
  at,
  claim1,
  claim2,
  connect,
  connected,
  connector,
  givenConnected,
  held1,
  held2,
  otherWs,
  profile,
  requested,
  story,
  ws,
} from "./fixtures.ts";

const reserve = {
  reservation: "social-account:acc-1",
  workspaceId: ws,
  platform: "mastodon",
} as const;

// The member's ReconnectAccount, with a newer set by default.
const reconnect = (
  over: Partial<{
    platformAccountId: string;
    generation: number;
    login: "linkedinPage" | null;
  }> = {},
) =>
  ReconnectAccount.make({
    accountId: a1,
    platformAccountId: over.platformAccountId ?? "109876",
    login: over.login ?? null,
    ...profile,
    handle: "@peal_renamed",
    scopes: ["write:statuses", "read:notifications"],
    lifetime: { _tag: "Lasting" },
    generation: over.generation ?? 2,
  });

describe("connecting an account", () => {
  it.effect("a sign-in adds it with its claim; billing's place lets it in", () =>
    story(
      as(ws, connector),
      Story.clock(at),
      Story.when(connect()),
      Story.then(account1, ...requested()),
      Story.then(held1, ClaimTaken.make({ accountId: a1 })),
      Story.replied({ accountId: a1 }),
      Story.view(Details, account1, {
        _tag: "Present",
        status: "pending",
        handle: "@peal_example",
      }),
      Story.call(Allowance.reserve, reserve),
      Story.succeed(Allowance.reserve, {}),
      Story.then(account1, connected()),
      Story.view(Details, account1, {
        _tag: "Present",
        status: "active",
        scopes: ["write:statuses"],
      }),
      Story.view(Roster, ws, (roster) => {
        assert.deepInclude(roster.accounts[a1], {
          platform: "mastodon",
          status: "active",
          label: null,
          reconnectNeeded: false,
          tokenExpiresAt: null,
        });
        assert.isNotNull(roster.accounts[a1]?.connectedAt);
      }),
      Story.view(Access, account1, {
        _tag: "Connected",
        generation: 1,
        disabled: false,
        reconnectNeeded: false,
        claim: claim1,
      }),
    ),
  );

  it.effect("the same connection sent again records nothing and answers the same account", () =>
    story(
      ...givenConnected(),
      as(ws, connector),
      Story.when(connect()),
      Story.then(account1),
      Story.then(held1),
      Story.replied({ accountId: a1 }),
    ),
  );

  it.effect("a platform account the workspace has is refused with the account that holds it", () =>
    story(
      ...givenConnected(),
      as(ws, connector),
      Story.when(connect({ accountId: a2 })),
      Story.rejected(AlreadyConnected.make({ accountId: a1 })),
      Story.then(account2),
      Story.then(held1),
    ),
  );

  it.effect("an id another account was made under is refused", () =>
    story(
      ...givenConnected(),
      as(ws, connector),
      Story.when(connect({ claim: claim2, platformAccountId: "555" })),
      Story.rejected(AccountIdTaken.make({ accountId: a1 })),
      Story.then(held2),
    ),
  );

  it.effect("a member without social-accounts:connect, or of another workspace, is refused", () =>
    story(
      as(ws, ["social-accounts:read"]),
      Story.when(connect()),
      Story.rejected(MissingPermission.make({ permission: "social-accounts:connect" })),
      as(otherWs, connector),
      Story.when(connect()),
      Story.rejected(MissingPermission.make({ permission: "social-accounts:connect" })),
      Story.then(account1),
      Story.then(held1),
    ),
  );

  it.effect(
    "a full plan turns it away: its claim and tokens go, and it is forgotten a day later",
    () =>
      story(
        as(ws, connector),
        Story.clock(at),
        Story.when(connect()),
        Story.then(account1, ...requested()),
        Story.then(held1, ClaimTaken.make({ accountId: a1 })),
        Story.call(Allowance.reserve, reserve),
        Story.fail(Allowance.reserve, LimitReached.make({ limit: 2 })),
        Story.then(
          account1,
          AccountRefused.make({
            workspaceId: ws,
            platform: "mastodon",
            claim: claim1,
            reason: "planLimit",
          }),
        ),
        Story.then(held1, ClaimReleased.make({ accountId: a1 })),
        Story.call(Tokens.discard, { accountId: a1 }),
        Story.succeed(Tokens.discard, {}),
        Story.view(Details, account1, { _tag: "Gone" }),
        Story.view(Roster, ws, { accounts: {} }),
        Story.view(Access, account1, { _tag: "Gone" }),
        // A day later it is removed, with its platform id and profile.
        Story.clock("2026-11-21T09:59:00Z"),
        Story.state(account1, { _tag: "Gone", forgotten: false }),
        Story.clock("2026-11-21T10:00:00Z"),
        Story.then(account1),
        Story.state(account1, { _tag: "Absent" }),
        Story.view(Details, account1, Story.none),
        // The platform account is free: a new sign-in adds it as a new account.
        Story.when(connect({ accountId: a2 })),
        Story.then(account2, ...requested()),
        Story.then(held1, ClaimTaken.make({ accountId: a2 })),
        Story.replied({ accountId: a2 }),
        Story.call(Allowance.reserve, { ...reserve, reservation: "social-account:acc-2" }),
        Story.succeed(Allowance.reserve, {}),
        Story.then(account2, connected()),
      ),
  );

  it.effect("an account billed per use is turned away while billing does not pay for it", () =>
    story(
      as(ws, connector),
      Story.when(connect({ platform: "x" })),
      Story.then(account1, ...requested({ platform: "x" })),
      Story.then(held1, ClaimTaken.make({ accountId: a1 })),
      Story.call(Allowance.reserve, { ...reserve, platform: "x" }),
      Story.fail(Allowance.reserve, PaymentRequired.make()),
      Story.then(
        account1,
        AccountRefused.make({
          workspaceId: ws,
          platform: "x",
          claim: claim1,
          reason: "paymentRequired",
        }),
      ),
      Story.then(held1, ClaimReleased.make({ accountId: a1 })),
      Story.call(Tokens.discard, { accountId: a1 }),
      Story.succeed(Tokens.discard, {}),
    ),
  );

  it.effect("an account removed while billing answers gives back the place it got too late", () =>
    story(
      as(ws, connector),
      Story.when(connect()),
      Story.then(account1, ...requested()),
      Story.then(held1, ClaimTaken.make({ accountId: a1 })),
      Story.call("reserve", Allowance.reserve, reserve),
      // A platform's data deletion removes it before billing answers.
      Story.when(RemoveAccount.make({ accountId: a1, cause: "dataDeletion" })),
      Story.then(
        account1,
        AccountDisconnected.make({
          workspaceId: ws,
          platform: "mastodon",
          claim: claim1,
          cause: "dataDeletion",
          movedTo: null,
        }),
      ),
      Story.then(held1, ClaimReleased.make({ accountId: a1 })),
      Story.call(Tokens.discard, { accountId: a1 }),
      Story.succeed(Tokens.discard, {}),
      Story.call("departure", Allowance.release, { reservation: "social-account:acc-1" }),
      Story.succeed("departure", Allowance.release, {}),
      // Billing answers: the account is no longer waiting, so the place goes back.
      Story.succeed("reserve", Allowance.reserve, {}),
      Story.then(account1),
      Story.call("admission", Allowance.release, { reservation: "social-account:acc-1" }),
      Story.succeed("admission", Allowance.release, {}),
    ),
  );
});

describe("connecting an account again", () => {
  it.effect("it takes the new set and profile, and keeps its id, its name and its place", () =>
    story(
      ...givenConnected(),
      as(ws, connector),
      Story.when(RenameAccount.make({ accountId: a1, label: "Main" })),
      Story.then(account1, AccountRenamed.make({ label: "Main" })),
      Story.when(reconnect()),
      Story.then(
        account1,
        AccountReconnected.make({
          workspaceId: ws,
          platform: "mastodon",
          login: null,
          claim: claim1,
        }),
        ProfileReceived.make({ ...profile, handle: "@peal_renamed" }),
        TokenIssued.make({
          generation: 2,
          lifetime: { _tag: "Lasting" },
          scopes: ["write:statuses", "read:notifications"],
        }),
      ),
      Story.replied({ status: "active", reconnectNeeded: false }),
      Story.view(Details, account1, { handle: "@peal_renamed", label: "Main", status: "active" }),
      Story.view(Access, account1, { generation: 2 }),
      // The same sign-in reported twice records nothing.
      Story.when(reconnect()),
      Story.then(account1),
    ),
  );

  it.effect("one turned off stays off", () =>
    story(
      ...givenConnected(),
      as(ws, connector),
      Story.when(DisableAccount.make({ accountId: a1 })),
      Story.then(account1, AccountDisabled.make({ workspaceId: ws, platform: "mastodon" })),
      Story.when(reconnect()),
      Story.then(
        account1,
        AccountReconnected.make({
          workspaceId: ws,
          platform: "mastodon",
          login: null,
          claim: claim1,
        }),
        ProfileReceived.make({ ...profile, handle: "@peal_renamed" }),
        TokenIssued.make({
          generation: 2,
          lifetime: { _tag: "Lasting" },
          scopes: ["write:statuses", "read:notifications"],
        }),
      ),
      Story.replied({ status: "disabled", reconnectNeeded: false }),
    ),
  );

  it.effect("a sign-in that reached another platform account is refused", () =>
    story(
      ...givenConnected(),
      as(ws, connector),
      Story.when(reconnect({ platformAccountId: "other" })),
      Story.rejected(ReconnectMismatch.make({ accountId: a1 })),
      Story.then(account1),
    ),
  );

  it.effect("an account of another workspace, one still waiting, or none, is not found", () =>
    story(
      Story.given(account2, ...requested({ accountId: a2, claim: claim2 })),
      ...givenConnected(),
      as(otherWs, connector),
      Story.when(reconnect()),
      Story.rejected(AccountNotFound.make({ accountId: a1 })),
      as(ws, connector),
      Story.when(ReconnectAccount.make({ ...reconnect(), accountId: a2 })),
      Story.rejected(AccountNotFound.make({ accountId: a2 })),
      asStaff(),
      Story.when(reconnect()),
      Story.rejected(AccountNotFound.make({ accountId: a1 })),
      as(ws, ["social-accounts:read"]),
      Story.when(reconnect()),
      Story.rejected(MissingPermission.make({ permission: "social-accounts:connect" })),
    ),
  );
});

describe("turning an account off and on, and naming it", () => {
  it.effect("off and on again, each once; the list follows", () =>
    story(
      ...givenConnected(),
      as(ws, connector),
      Story.when(DisableAccount.make({ accountId: a1 })),
      Story.then(account1, AccountDisabled.make({ workspaceId: ws, platform: "mastodon" })),
      Story.replied({ status: "disabled", reconnectNeeded: false }),
      Story.view(Roster, ws, (roster) =>
        assert.strictEqual(roster.accounts[a1]?.status, "disabled"),
      ),
      Story.view(Access, account1, { disabled: true }),
      Story.when(DisableAccount.make({ accountId: a1 })),
      Story.then(account1),
      Story.when(EnableAccount.make({ accountId: a1 })),
      Story.then(
        account1,
        AccountEnabled.make({ workspaceId: ws, platform: "mastodon", reconnectNeeded: false }),
      ),
      Story.replied({ status: "active", reconnectNeeded: false }),
      Story.when(EnableAccount.make({ accountId: a1 })),
      Story.then(account1),
    ),
  );

  it.effect("a name is given, kept once, and taken back", () =>
    story(
      ...givenConnected(),
      as(ws, connector),
      Story.when(RenameAccount.make({ accountId: a1, label: "Main" })),
      Story.then(account1, AccountRenamed.make({ label: "Main" })),
      Story.replied({ label: "Main" }),
      Story.view(Roster, ws, (roster) => assert.strictEqual(roster.accounts[a1]?.label, "Main")),
      Story.when(RenameAccount.make({ accountId: a1, label: "Main" })),
      Story.then(account1),
      Story.when(RenameAccount.make({ accountId: a1, label: null })),
      Story.then(account1, AccountRenamed.make({ label: null })),
      Story.replied({ label: null }),
    ),
  );

  it.effect(
    "a member without social-accounts:connect, or of another workspace, changes nothing",
    () =>
      story(
        ...givenConnected(),
        as(ws, ["social-accounts:read"]),
        Story.when(DisableAccount.make({ accountId: a1 })),
        Story.rejected(MissingPermission.make({ permission: "social-accounts:connect" })),
        as(otherWs, connector),
        Story.when(RenameAccount.make({ accountId: a1, label: "Mine" })),
        Story.rejected(AccountNotFound.make({ accountId: a1 })),
        Story.when(EnableAccount.make({ accountId: a2 })),
        Story.rejected(AccountNotFound.make({ accountId: a2 })),
        Story.then(account1),
      ),
  );
});

describe("disconnecting an account", () => {
  it.effect(
    "a member disconnects it: claim, tokens and place go, then the account a day later",
    () =>
      story(
        ...givenConnected(),
        Story.clock(at),
        as(ws, connector),
        Story.when(DisconnectAccount.make({ accountId: a1 })),
        Story.then(
          account1,
          AccountDisconnected.make({
            workspaceId: ws,
            platform: "mastodon",
            claim: claim1,
            cause: "member",
            movedTo: null,
          }),
        ),
        Story.then(held1, ClaimReleased.make({ accountId: a1 })),
        Story.call(Tokens.discard, { accountId: a1 }),
        Story.succeed(Tokens.discard, {}),
        Story.call(Allowance.release, { reservation: "social-account:acc-1" }),
        Story.succeed(Allowance.release, {}),
        Story.view(Roster, ws, { accounts: {} }),
        Story.when(DisconnectAccount.make({ accountId: a1 })),
        Story.rejected(AccountNotFound.make({ accountId: a1 })),
        Story.advance("1 day"),
        Story.then(account1),
        Story.state(account1, { _tag: "Absent" }),
        Story.state(held1, { _tag: "Free" }),
      ),
  );

  it.effect("a platform's data deletion removes it without a member, once", () =>
    story(
      ...givenConnected(),
      Story.when(RemoveAccount.make({ accountId: a1, cause: "dataDeletion" })),
      Story.then(
        account1,
        AccountDisconnected.make({
          workspaceId: ws,
          platform: "mastodon",
          claim: claim1,
          cause: "dataDeletion",
          movedTo: null,
        }),
      ),
      Story.then(held1, ClaimReleased.make({ accountId: a1 })),
      Story.call(Tokens.discard, { accountId: a1 }),
      Story.succeed(Tokens.discard, {}),
      Story.call(Allowance.release, { reservation: "social-account:acc-1" }),
      Story.succeed(Allowance.release, {}),
      Story.when(RemoveAccount.make({ accountId: a1, cause: "workspaceErased" })),
      Story.then(account1),
    ),
  );

  it.effect("a member without social-accounts:connect cannot", () =>
    story(
      ...givenConnected(),
      as(ws, ["social-accounts:read"]),
      Story.when(DisconnectAccount.make({ accountId: a1 })),
      Story.rejected(MissingPermission.make({ permission: "social-accounts:connect" })),
      Story.then(account1),
    ),
  );
});
