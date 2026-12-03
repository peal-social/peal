import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Access } from "../src/Account/Access.view.ts";
import { AccountNotFound } from "../src/Account/AccountNotFound.rejection.ts";
import { AccountConnected } from "../src/Account/AdmitAccount.command.ts";
import { ClaimKey } from "../src/Account/Claim.id.ts";
import {
  AccountIdTaken,
  AlreadyConnected,
  ClaimTaken,
} from "../src/Account/ConnectAccount.command.ts";
import {
  AccountDisconnected,
  DisconnectAccount,
} from "../src/Account/DisconnectAccount.command.ts";
import { AccountMovedIn, AlreadyThere, MoveAccount } from "../src/Account/MoveAccount.command.ts";
import { ClaimReleased } from "../src/Account/ReleaseClaim.command.ts";
import { AccountRenamed, RenameAccount } from "../src/Account/RenameAccount.command.ts";
import { Roster } from "../src/Account/Roster.view.ts";
import { Allowance } from "../src/Allowance.external.ts";
import { TokenExpired } from "../src/Token/ExpireToken.command.ts";
import type { TokenLifetime } from "../src/Token/TokenLifetime.ts";
import { ExpiryApproaching } from "../src/Token/WarnExpiry.command.ts";
import { Tokens } from "../src/Tokens.external.ts";
import {
  a1,
  a2,
  account1,
  account2,
  as,
  at,
  claim1,
  claim2,
  connectNow,
  connector,
  givenConnected,
  held1,
  held2,
  otherWs,
  profile,
  story,
  time,
  ws,
} from "./fixtures.ts";

const a3 = SocialAccountId.make("acc-3");
const a9 = SocialAccountId.make("acc-9");
const claim3 = ClaimKey.make("3".repeat(64));

const sixtyDays: TokenLifetime = {
  _tag: "Expiring",
  issuedAt: time(at),
  expiresAt: time("2027-01-19T10:00:00Z"),
};

const move = (
  over: Partial<{ to: typeof ws; newAccountId: typeof a1; newClaim: typeof claim1 }> = {},
) =>
  MoveAccount.make({
    accountId: a1,
    to: over.to ?? otherWs,
    newAccountId: over.newAccountId ?? a2,
    newClaim: over.newClaim ?? claim2,
  });

const movedIn = (lifetime: TokenLifetime) =>
  AccountMovedIn.make({
    from: a1,
    workspaceId: otherWs,
    platform: "mastodon",
    login: null,
    claim: claim2,
    platformAccountId: "109876",
    ...profile,
    label: null,
    generation: 1,
    lifetime,
    scopes: ["write:statuses"],
    signedInAt: time(at),
    disabled: false,
    reconnectNeeded: false,
  });

// What `Departure` does for an account that moved: its claim goes, its tokens and place follow.
const follows = [
  Story.then(held1, ClaimReleased.make({ accountId: a1 })),
  Story.call(Tokens.rebind, { from: a1, to: a2 }),
  Story.succeed(Tokens.rebind, {}),
  Story.call(Allowance.transfer, {
    from: "social-account:acc-1",
    to: "social-account:acc-2",
    workspaceId: otherWs,
  }),
  Story.succeed(Allowance.transfer, {}),
] as const;

describe("moving an account to another workspace of its plan", () => {
  it.effect(
    "it leaves one workspace and arrives in the other, with its token and standing, without its name",
    () =>
      story(
        Story.clock(at),
        ...connectNow(),
        Story.when(RenameAccount.make({ accountId: a1, label: "Main" })),
        Story.then(account1, AccountRenamed.make({ label: "Main" })),
        Story.when(move()),
        Story.then(
          account1,
          AccountDisconnected.make({
            workspaceId: ws,
            platform: "mastodon",
            claim: claim1,
            cause: "moved",
            movedTo: { accountId: a2, workspaceId: otherWs },
          }),
        ),
        Story.then(
          account2,
          movedIn({ _tag: "Lasting" }),
          AccountConnected.make({
            workspaceId: otherWs,
            platform: "mastodon",
            login: null,
            claim: claim2,
          }),
        ),
        Story.then(held2, ClaimTaken.make({ accountId: a2 })),
        Story.replied({ accountId: a2 }),
        ...follows,
        Story.view(Roster, ws, { accounts: {} }),
        Story.view(Roster, otherWs, (roster) =>
          assert.deepInclude(roster.accounts[a2], { status: "active", label: null }),
        ),
        Story.view(Access, account2, {
          _tag: "Connected",
          workspaceId: otherWs,
          generation: 1,
          claim: claim2,
        }),
        // Sent again, it records nothing and answers the same account.
        Story.when(move()),
        Story.then(account1),
        Story.then(account2),
        Story.replied({ accountId: a2 }),
        // The account it was is forgotten a day later; the new one stays.
        Story.advance("1 day"),
        Story.then(account1),
        Story.state(account1, { _tag: "Absent" }),
        Story.state(account2, { _tag: "Connected", workspaceId: otherWs }),
      ),
  );

  it.effect(
    "disconnected in the other workspace before its place followed it, it keeps neither the place nor the tokens",
    () =>
      story(
        Story.clock(at),
        ...connectNow(),
        Story.when(move()),
        Story.then(
          account1,
          AccountDisconnected.make({
            workspaceId: ws,
            platform: "mastodon",
            claim: claim1,
            cause: "moved",
            movedTo: { accountId: a2, workspaceId: otherWs },
          }),
        ),
        Story.then(
          account2,
          movedIn({ _tag: "Lasting" }),
          AccountConnected.make({
            workspaceId: otherWs,
            platform: "mastodon",
            login: null,
            claim: claim2,
          }),
        ),
        Story.then(held2, ClaimTaken.make({ accountId: a2 })),
        Story.then(held1, ClaimReleased.make({ accountId: a1 })),
        Story.call(Tokens.rebind, { from: a1, to: a2 }),
        // While the tokens are handed over, a member of the other workspace disconnects the account:
        // its own departure finds nothing to let go yet.
        as(otherWs, connector),
        Story.when(DisconnectAccount.make({ accountId: a2 })),
        Story.then(
          account2,
          AccountDisconnected.make({
            workspaceId: otherWs,
            platform: "mastodon",
            claim: claim2,
            cause: "member",
            movedTo: null,
          }),
        ),
        Story.then(held2, ClaimReleased.make({ accountId: a2 })),
        Story.call(Tokens.discard, { accountId: a2 }),
        Story.succeed(Tokens.discard, {}),
        Story.call(Allowance.release, {
          reservation: "social-account:acc-2",
          workspaceId: otherWs,
        }),
        Story.succeed(Allowance.release, {}),
        // The first account's departure goes on, and hands its tokens and place to an account gone by now…
        Story.succeed(Tokens.rebind, {}),
        Story.call(Allowance.transfer, {
          from: "social-account:acc-1",
          to: "social-account:acc-2",
          workspaceId: otherWs,
        }),
        Story.succeed(Allowance.transfer, {}),
        // …so it lets them go.
        Story.call(Tokens.discard, { accountId: a2 }),
        Story.succeed(Tokens.discard, {}),
        Story.call(Allowance.release, {
          reservation: "social-account:acc-2",
          workspaceId: otherWs,
        }),
        Story.succeed(Allowance.release, {}),
      ),
  );

  it.effect("its token's deadlines move with it", () =>
    story(
      Story.clock(at),
      ...connectNow({ lifetime: sixtyDays }),
      Story.when(move()),
      Story.then(
        account1,
        AccountDisconnected.make({
          workspaceId: ws,
          platform: "mastodon",
          claim: claim1,
          cause: "moved",
          movedTo: { accountId: a2, workspaceId: otherWs },
        }),
      ),
      Story.then(
        account2,
        movedIn(sixtyDays),
        AccountConnected.make({
          workspaceId: otherWs,
          platform: "mastodon",
          login: null,
          claim: claim2,
        }),
      ),
      Story.then(held2, ClaimTaken.make({ accountId: a2 })),
      ...follows,
      Story.clock("2027-01-12T10:00:00Z"),
      Story.then(account1),
      Story.then(
        account2,
        ExpiryApproaching.make({
          workspaceId: otherWs,
          platform: "mastodon",
          expiresAt: time("2027-01-19T10:00:00Z"),
        }),
      ),
      Story.clock("2027-01-19T10:00:00Z"),
      Story.then(
        account2,
        TokenExpired.make({
          workspaceId: otherWs,
          platform: "mastodon",
          generation: 1,
          disabled: false,
        }),
      ),
    ),
  );

  it.effect(
    "it is refused where it is already, where the other workspace has it, and when it is not connected",
    () =>
      story(
        ...givenConnected(),
        ...givenConnected({ accountId: a2, claim: claim2, workspaceId: otherWs }),
        Story.when(move({ to: ws, newAccountId: a3 })),
        Story.rejected(AlreadyThere.make({ accountId: a1 })),
        Story.when(move({ newAccountId: a3 })),
        Story.rejected(AlreadyConnected.make({ accountId: a2 })),
        Story.when(move({ newClaim: claim3 })),
        Story.rejected(AccountIdTaken.make({ accountId: a2 })),
        Story.when(
          MoveAccount.make({ accountId: a9, to: otherWs, newAccountId: a3, newClaim: claim1 }),
        ),
        Story.rejected(AccountNotFound.make({ accountId: a9 })),
        Story.then(account1),
        Story.then(account2),
      ),
  );
});
