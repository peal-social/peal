import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { Access } from "../src/Account/Access.view.ts";
import { Account } from "../src/Account/Account.aggregate.ts";
import { AccountConnected, AdmitAccount } from "../src/Account/AdmitAccount.command.ts";
import { Details } from "../src/Account/Details.view.ts";
import { AccountDisabled, DisableAccount } from "../src/Account/DisableAccount.command.ts";
import { AccountEnabled, EnableAccount } from "../src/Account/EnableAccount.command.ts";
import { ProfileReceived } from "../src/Account/ProfileReceived.event.ts";
import { AccountReconnected, ReconnectAccount } from "../src/Account/ReconnectAccount.command.ts";
import { everyWorkspace, Reconnecting } from "../src/Account/Reconnecting.view.ts";
import { Roster } from "../src/Account/Roster.view.ts";
import { ExpireToken, TokenExpired } from "../src/Token/ExpireToken.command.ts";
import { RecordRenewal, TokenRenewed } from "../src/Token/RecordRenewal.command.ts";
import { RejectToken, TokenRejected } from "../src/Token/RejectToken.command.ts";
import { RenewalDue } from "../src/Token/RenewToken.command.ts";
import { TokenIssued } from "../src/Token/TokenIssued.event.ts";
import type { TokenLifetime } from "../src/Token/TokenLifetime.ts";
import { ExpiryApproaching } from "../src/Token/WarnExpiry.command.ts";
import { PlatformUnavailable, RenewalRefused, Superseded, Tokens } from "../src/Tokens.external.ts";
import {
  a1,
  account1,
  as,
  at,
  claim1,
  connectNow,
  connector,
  givenConnected,
  profile,
  requested,
  story,
  time,
  ws,
} from "./fixtures.ts";

// A token of two hours, renewed unasked once it has gone 30 days unused.
const renewable = (expiresAt: string, renewAt: string): TokenLifetime => ({
  _tag: "Renewable",
  expiresAt: time(expiresAt),
  renewAt: time(renewAt),
});
const first = renewable("2026-11-20T12:00:00Z", "2026-12-20T12:00:00Z");
const second = renewable("2026-12-20T14:00:00Z", "2027-01-19T14:00:00Z");

// A token of 60 days that cannot be renewed.
const expiring = (issuedAt: string, expiresAt: string): TokenLifetime => ({
  _tag: "Expiring",
  issuedAt: time(issuedAt),
  expiresAt: time(expiresAt),
});
const sixtyDays = expiring(at, "2027-01-19T10:00:00Z");

const scopes = ["write:statuses"];

const reconnect = (generation: number, lifetime: TokenLifetime) =>
  ReconnectAccount.make({
    accountId: a1,
    platformAccountId: "109876",
    login: null,
    ...profile,
    scopes,
    lifetime,
    generation,
  });

const reconnected = (generation: number, lifetime: TokenLifetime) =>
  [
    AccountReconnected.make({ workspaceId: ws, platform: "mastodon", login: null, claim: claim1 }),
    ProfileReceived.make(profile),
    TokenIssued.make({ generation, lifetime, scopes }),
  ] as const;

describe("renewing a token unasked", () => {
  it.effect(
    "at its renewal time the store renews and saves it, and the next renewal is armed",
    () =>
      story(
        Story.clock(at),
        ...connectNow({ lifetime: first }),
        // A minute before, nothing.
        Story.clock("2026-12-20T11:59:00Z"),
        Story.then(account1),
        Story.clock("2026-12-20T12:00:00Z"),
        Story.then(account1, RenewalDue.make({ generation: 1 })),
        Story.call(Tokens.renew, { accountId: a1, generation: 1 }),
        Story.succeed(Tokens.renew, { generation: 2, lifetime: second, scopes }),
        Story.then(account1, TokenRenewed.make({ generation: 2, lifetime: second, scopes })),
        Story.view(Access, account1, { generation: 2 }),
        Story.view(Details, account1, {
          tokenExpiresAt: time("2026-12-20T14:00:00Z"),
          status: "active",
        }),
        // The next one, armed by the renewal.
        Story.clock("2027-01-19T14:00:00Z"),
        Story.then(account1, RenewalDue.make({ generation: 2 })),
        Story.call(Tokens.renew, { accountId: a1, generation: 2 }),
        Story.succeed(Tokens.renew, {
          generation: 3,
          lifetime: renewable("2027-01-19T16:00:00Z", "2027-02-18T16:00:00Z"),
          scopes,
        }),
        Story.then(
          account1,
          TokenRenewed.make({
            generation: 3,
            lifetime: renewable("2027-01-19T16:00:00Z", "2027-02-18T16:00:00Z"),
            scopes,
          }),
        ),
      ),
  );

  it.effect(
    "a refresh refused for good makes the account ask to be reconnected, and nothing more is renewed",
    () =>
      story(
        Story.clock(at),
        ...connectNow({ lifetime: first }),
        Story.clock("2026-12-20T12:00:00Z"),
        Story.then(account1, RenewalDue.make({ generation: 1 })),
        Story.call(Tokens.renew, { accountId: a1, generation: 1 }),
        Story.fail(Tokens.renew, RenewalRefused.make()),
        Story.then(
          account1,
          TokenRejected.make({
            workspaceId: ws,
            platform: "mastodon",
            generation: 1,
            cause: "renewalRefused",
            disabled: false,
          }),
        ),
        Story.view(Details, account1, { status: "reconnectNeeded", reconnectNeeded: true }),
        Story.view(Access, account1, { reconnectNeeded: true }),
        // The list says it too, with when the token ran out and when the account was connected.
        Story.view(Roster, ws, (roster) => {
          assert.deepInclude(roster.accounts[a1], {
            status: "reconnectNeeded",
            reconnectNeeded: true,
            tokenExpiresAt: time("2026-11-20T12:00:00Z"),
            tokenRenews: true,
            connectedAt: time(at),
          });
        }),
      ),
  );

  it.effect("a platform that does not answer is asked again an hour later", () =>
    story(
      Story.clock(at),
      ...connectNow({ lifetime: first }),
      Story.clock("2026-12-20T12:00:00Z"),
      Story.then(account1, RenewalDue.make({ generation: 1 })),
      Story.call(Tokens.renew, { accountId: a1, generation: 1 }),
      Story.fail(Tokens.renew, PlatformUnavailable.make()),
      Story.then(account1),
      Story.clock("2026-12-20T12:59:00Z"),
      Story.then(account1),
      Story.clock("2026-12-20T13:00:00Z"),
      Story.then(account1, RenewalDue.make({ generation: 1 })),
      Story.call(Tokens.renew, { accountId: a1, generation: 1 }),
      Story.succeed(Tokens.renew, { generation: 2, lifetime: second, scopes }),
      Story.then(account1, TokenRenewed.make({ generation: 2, lifetime: second, scopes })),
    ),
  );

  it.effect(
    "a sign-in's newer set wins: the renewal records nothing, and the old deadline nothing",
    () =>
      story(
        Story.clock(at),
        ...connectNow({ lifetime: first }),
        Story.clock("2026-12-20T12:00:00Z"),
        Story.then(account1, RenewalDue.make({ generation: 1 })),
        Story.call(Tokens.renew, { accountId: a1, generation: 1 }),
        // A member signs in meanwhile; the store answers that a newer set exists.
        Story.fail(Tokens.renew, Superseded.make({ generation: 2 })),
        Story.then(account1),
        as(ws, connector),
        Story.when(reconnect(2, { _tag: "Lasting" })),
        Story.then(account1, ...reconnected(2, { _tag: "Lasting" })),
        // A renewal of the old set that arrives late changes nothing.
        Story.when(RecordRenewal.make({ accountId: a1, generation: 2, lifetime: second, scopes })),
        Story.then(account1),
        Story.view(Access, account1, { generation: 2 }),
      ),
  );

  it.effect(
    "a platform that did not answer for an old set never moves the renewal of a sign-in's newer set",
    () =>
      story(
        Story.clock(at),
        ...connectNow({ lifetime: first }),
        Story.clock("2026-12-20T12:00:00Z"),
        Story.then(account1, RenewalDue.make({ generation: 1 })),
        Story.call(Tokens.renew, { accountId: a1, generation: 1 }),
        // A member signs in meanwhile: the newer set's renewal is armed for its own time.
        as(ws, connector),
        Story.when(reconnect(2, second)),
        Story.then(account1, ...reconnected(2, second)),
        // Then the platform does not answer the old set's renewal: asking again in an hour is for the old set.
        Story.fail(Tokens.renew, PlatformUnavailable.make()),
        Story.then(account1),
        Story.clock("2026-12-20T13:00:00Z"),
        Story.then(account1),
        // The newer set is renewed at its own time.
        Story.clock("2027-01-19T14:00:00Z"),
        Story.then(account1, RenewalDue.make({ generation: 2 })),
        Story.call(Tokens.renew, { accountId: a1, generation: 2 }),
        Story.succeed(Tokens.renew, {
          generation: 3,
          lifetime: renewable("2027-01-19T16:00:00Z", "2027-02-18T16:00:00Z"),
          scopes,
        }),
        Story.then(
          account1,
          TokenRenewed.make({
            generation: 3,
            lifetime: renewable("2027-01-19T16:00:00Z", "2027-02-18T16:00:00Z"),
            scopes,
          }),
        ),
      ),
  );

  it.effect("a renewal a call made in the gate is recorded once and moves the deadline", () =>
    story(
      Story.clock(at),
      ...connectNow({ lifetime: first }),
      Story.clock("2026-11-25T10:00:00Z"),
      Story.when(RecordRenewal.make({ accountId: a1, generation: 2, lifetime: second, scopes })),
      Story.then(account1, TokenRenewed.make({ generation: 2, lifetime: second, scopes })),
      Story.when(RecordRenewal.make({ accountId: a1, generation: 2, lifetime: second, scopes })),
      Story.then(account1),
      // The first set's deadline was replaced by the second's.
      Story.clock("2026-12-20T12:00:00Z"),
      Story.then(account1),
      Story.clock("2027-01-19T14:00:00Z"),
      Story.then(account1, RenewalDue.make({ generation: 2 })),
      Story.call(Tokens.renew, { accountId: a1, generation: 2 }),
      Story.fail(Tokens.renew, RenewalRefused.make()),
      Story.then(
        account1,
        TokenRejected.make({
          workspaceId: ws,
          platform: "mastodon",
          generation: 2,
          cause: "renewalRefused",
          disabled: false,
        }),
      ),
    ),
  );
});

describe("a token that cannot be renewed", () => {
  it.effect(
    "the workspace is warned a week ahead, then the account asks to be reconnected at its expiry",
    () =>
      story(
        Story.clock(at),
        ...connectNow({ lifetime: sixtyDays }),
        Story.clock("2027-01-12T09:59:00Z"),
        Story.then(account1),
        Story.clock("2027-01-12T10:00:00Z"),
        Story.then(
          account1,
          ExpiryApproaching.make({
            workspaceId: ws,
            platform: "mastodon",
            expiresAt: time("2027-01-19T10:00:00Z"),
          }),
        ),
        Story.clock("2027-01-19T10:00:00Z"),
        Story.then(
          account1,
          TokenExpired.make({
            workspaceId: ws,
            platform: "mastodon",
            generation: 1,
            disabled: false,
          }),
        ),
        Story.view(Details, account1, { status: "reconnectNeeded" }),
      ),
  );

  it.effect("a token of four days is warned about half its life ahead", () =>
    story(
      Story.clock(at),
      ...connectNow({ lifetime: expiring(at, "2026-11-24T10:00:00Z") }),
      Story.clock("2026-11-22T10:00:00Z"),
      Story.then(
        account1,
        ExpiryApproaching.make({
          workspaceId: ws,
          platform: "mastodon",
          expiresAt: time("2026-11-24T10:00:00Z"),
        }),
      ),
      Story.clock("2026-11-24T10:00:00Z"),
      Story.then(
        account1,
        TokenExpired.make({
          workspaceId: ws,
          platform: "mastodon",
          generation: 1,
          disabled: false,
        }),
      ),
    ),
  );

  it.effect(
    "an account turned off is not warned; its expiry is kept for when it is turned back on",
    () =>
      story(
        Story.clock(at),
        ...connectNow({ lifetime: sixtyDays }),
        Story.when(DisableAccount.make({ accountId: a1 })),
        Story.then(account1, AccountDisabled.make({ workspaceId: ws, platform: "mastodon" })),
        Story.clock("2027-01-12T10:00:00Z"),
        Story.then(account1),
        Story.clock("2027-01-19T10:00:00Z"),
        Story.then(
          account1,
          TokenExpired.make({
            workspaceId: ws,
            platform: "mastodon",
            generation: 1,
            disabled: true,
          }),
        ),
        Story.view(Details, account1, { status: "disabled", reconnectNeeded: true }),
        Story.when(EnableAccount.make({ accountId: a1 })),
        Story.then(
          account1,
          AccountEnabled.make({ workspaceId: ws, platform: "mastodon", reconnectNeeded: true }),
        ),
        Story.replied({ status: "reconnectNeeded" as const, reconnectNeeded: true }),
      ),
  );

  it.effect("connecting it again in time replaces its deadlines", () =>
    story(
      Story.clock(at),
      ...connectNow({ lifetime: sixtyDays }),
      Story.clock("2027-01-01T10:00:00Z"),
      Story.when(reconnect(2, { _tag: "Lasting" })),
      Story.then(account1, ...reconnected(2, { _tag: "Lasting" })),
      // The first set's warning and expiry fire, and record nothing.
      Story.clock("2027-01-12T10:00:00Z"),
      Story.then(account1),
      Story.clock("2027-01-19T10:00:00Z"),
      Story.then(account1),
      Story.view(Details, account1, { status: "active", tokenExpiresAt: null }),
    ),
  );

  it.effect("a deadline that arrives for a set no longer in force records nothing", () =>
    story(
      ...givenConnected(),
      Story.when(ExpireToken.make({ accountId: a1, generation: 7 })),
      Story.then(account1),
    ),
  );
});

describe("a token the platform refused", () => {
  it.effect(
    "the gate's report marks the account once; a report about an older set changes nothing",
    () =>
      story(
        ...givenConnected(),
        Story.when(
          RejectToken.make({ accountId: a1, generation: 1, cause: "tokenRefused", issuedAt: null }),
        ),
        Story.then(
          account1,
          TokenRejected.make({
            workspaceId: ws,
            platform: "mastodon",
            generation: 1,
            cause: "tokenRefused",
            disabled: false,
          }),
        ),
        Story.when(
          RejectToken.make({ accountId: a1, generation: 1, cause: "tokenRefused", issuedAt: null }),
        ),
        Story.then(account1),
        // The staff's health page lists it, across workspaces, until it is connected again.
        Story.view(Reconnecting, everyWorkspace, {
          accounts: { [a1]: { workspaceId: ws, platform: "mastodon" } },
        }),
        // Connected again, the account works; the old set's refusal arrives late.
        as(ws, connector),
        Story.when(reconnect(2, { _tag: "Lasting" })),
        Story.then(account1, ...reconnected(2, { _tag: "Lasting" })),
        Story.replied({ status: "active", reconnectNeeded: false }),
        Story.view(Reconnecting, everyWorkspace, { accounts: {} }),
        Story.when(
          RejectToken.make({ accountId: a1, generation: 1, cause: "tokenRefused", issuedAt: null }),
        ),
        Story.then(account1),
      ),
  );

  // Meta's deauthorize callback can come while billing still has to answer:
  // the set it names is the account's, and it stays refused once the account is in.
  it.effect(
    "a refusal that reaches an account still waiting for its place is kept once billing lets it in",
    () =>
      story(
        Story.given(Account.ref(a1), ...requested()),
        Story.when(
          RejectToken.make({ accountId: a1, generation: 1, cause: "deauthorized", issuedAt: null }),
        ),
        Story.then(
          account1,
          TokenRejected.make({
            workspaceId: ws,
            platform: "mastodon",
            generation: 1,
            cause: "deauthorized",
            disabled: false,
          }),
        ),
        Story.view(Access, account1, { _tag: "Pending", reconnectNeeded: true }),
        Story.when(AdmitAccount.make({ accountId: a1 })),
        Story.then(
          account1,
          AccountConnected.make({
            workspaceId: ws,
            platform: "mastodon",
            login: null,
            claim: claim1,
          }),
        ),
        Story.view(Access, account1, { _tag: "Connected", reconnectNeeded: true }),
      ),
  );

  it.effect("a platform's deauthorization older than the last sign-in is ignored", () =>
    story(
      Story.clock(at),
      ...connectNow(),
      Story.when(
        RejectToken.make({
          accountId: a1,
          generation: 1,
          cause: "deauthorized",
          issuedAt: time("2026-11-20T09:00:00Z"),
        }),
      ),
      Story.then(account1),
      Story.when(
        RejectToken.make({
          accountId: a1,
          generation: 1,
          cause: "deauthorized",
          issuedAt: time("2026-11-20T11:00:00Z"),
        }),
      ),
      Story.then(
        account1,
        TokenRejected.make({
          workspaceId: ws,
          platform: "mastodon",
          generation: 1,
          cause: "deauthorized",
          disabled: false,
        }),
      ),
    ),
  );

  it.effect(
    "RecordRenewal on a strictly newer generation clears reconnectNeeded set on the prior generation",
    () =>
      story(
        Story.clock(at),
        ...connectNow({ lifetime: first }),
        // Gen 1 is rejected while a renewal to gen 2 is in flight.
        Story.when(
          RejectToken.make({
            accountId: a1,
            generation: 1,
            cause: "tokenRefused",
            issuedAt: null,
          }),
        ),
        Story.then(
          account1,
          TokenRejected.make({
            workspaceId: ws,
            platform: "mastodon",
            generation: 1,
            cause: "tokenRefused",
            disabled: false,
          }),
        ),
        Story.view(Access, account1, { generation: 1, reconnectNeeded: true }),
        Story.view(Details, account1, {
          status: "reconnectNeeded",
          reconnectNeeded: true,
          reconnectReason: "tokenRejected",
        }),
        Story.view(Reconnecting, everyWorkspace, (view) => {
          assert.isDefined(view.accounts[a1]);
        }),
        // In-flight renewal commits gen 2 -> must clear reconnectNeeded across aggregate and views!
        Story.when(RecordRenewal.make({ accountId: a1, generation: 2, lifetime: second, scopes })),
        Story.then(account1, TokenRenewed.make({ generation: 2, lifetime: second, scopes })),
        Story.state(account1, { _tag: "Connected", generation: 2, reconnectNeeded: false }),
        Story.view(Access, account1, { generation: 2, reconnectNeeded: false }),
        Story.view(Details, account1, {
          status: "active",
          reconnectNeeded: false,
          reconnectReason: null,
        }),
        Story.view(Roster, ws, (roster) => {
          assert.deepInclude(roster.accounts[a1], {
            status: "active",
            reconnectNeeded: false,
          });
        }),
        Story.view(Reconnecting, everyWorkspace, (view) => {
          assert.isUndefined(view.accounts[a1]);
        }),
        // Gen 2's scheduled renewal is NOT blocked by stale reconnectNeeded.
        Story.clock("2027-01-19T14:00:00Z"),
        Story.then(account1, RenewalDue.make({ generation: 2 })),
        Story.call(Tokens.renew, { accountId: a1, generation: 2 }),
        Story.succeed(Tokens.renew, {
          generation: 3,
          lifetime: renewable("2027-01-19T16:00:00Z", "2027-02-18T16:00:00Z"),
          scopes,
        }),
        Story.then(
          account1,
          TokenRenewed.make({
            generation: 3,
            lifetime: renewable("2027-01-19T16:00:00Z", "2027-02-18T16:00:00Z"),
            scopes,
          }),
        ),
      ),
  );

  it.effect(
    "RecordRenewal on a disabled account clears reconnectNeeded while keeping status disabled",
    () =>
      story(
        Story.clock(at),
        ...connectNow({ lifetime: first }),
        as(ws, connector),
        Story.when(DisableAccount.make({ accountId: a1 })),
        Story.then(account1, AccountDisabled.make({ workspaceId: ws, platform: "mastodon" })),
        Story.when(
          RejectToken.make({
            accountId: a1,
            generation: 1,
            cause: "tokenRefused",
            issuedAt: null,
          }),
        ),
        Story.then(
          account1,
          TokenRejected.make({
            workspaceId: ws,
            platform: "mastodon",
            generation: 1,
            cause: "tokenRefused",
            disabled: true,
          }),
        ),
        Story.view(Details, account1, { status: "disabled", reconnectNeeded: true }),
        Story.when(RecordRenewal.make({ accountId: a1, generation: 2, lifetime: second, scopes })),
        Story.then(account1, TokenRenewed.make({ generation: 2, lifetime: second, scopes })),
        Story.view(Details, account1, {
          status: "disabled",
          reconnectNeeded: false,
          reconnectReason: null,
        }),
        Story.view(Access, account1, { generation: 2, disabled: true, reconnectNeeded: false }),
      ),
  );
});
