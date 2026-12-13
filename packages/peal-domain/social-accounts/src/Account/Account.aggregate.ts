import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { memberWith } from "peal-domain-shared/Permission";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { connectSocialAccounts } from "../Permissions.ts";
import { Login, Platform } from "../Platform.ts";
import { ExpireToken, TokenExpired } from "../Token/ExpireToken.command.ts";
import { RecordRenewal, TokenRenewed } from "../Token/RecordRenewal.command.ts";
import { RejectToken, TokenRejected } from "../Token/RejectToken.command.ts";
import { RenewalDue, RenewToken } from "../Token/RenewToken.command.ts";
import { TokenIssued } from "../Token/TokenIssued.event.ts";
import { TokenLifetime } from "../Token/TokenLifetime.ts";
import { ExpiryApproaching, WarnExpiry } from "../Token/WarnExpiry.command.ts";
import { AccountNotFound } from "./AccountNotFound.rejection.ts";
import { AccountConnected, AdmitAccount } from "./AdmitAccount.command.ts";
import { ClaimKey } from "./Claim.id.ts";
import { AccountRequested } from "./ConnectAccount.command.ts";
import { AccountDisabled, DisableAccount } from "./DisableAccount.command.ts";
import { AccountDisconnected, DisconnectAccount } from "./DisconnectAccount.command.ts";
import { AccountEnabled, EnableAccount } from "./EnableAccount.command.ts";
import { AccountForgotten, ForgetAccount } from "./ForgetAccount.command.ts";
import { AccountMovedIn } from "./MoveAccount.command.ts";
import { Label } from "./Profile.ts";
import { ProfileReceived } from "./ProfileReceived.event.ts";
import {
  AccountReconnected,
  ReconnectAccount,
  ReconnectMismatch,
} from "./ReconnectAccount.command.ts";
import { AccountRefused, RefuseAccount } from "./RefuseAccount.command.ts";
import { RemoveAccount } from "./RemoveAccount.command.ts";
import { AccountRenamed, RenameAccount } from "./RenameAccount.command.ts";
import { statusOf } from "./Standing.ts";

/**
 * What an account holds while it is in its workspace. Plain strings and a
 * plain count here: a connection's first event opens it before its profile
 * and its token set arrive, in the same commit.
 */
const held = {
  workspaceId: WorkspaceId,
  platform: Platform,
  login: Schema.NullOr(Login),
  claim: ClaimKey,
  // The account's own id on the platform (a website's: its API's root).
  platformAccountId: Schema.String,
  handle: Schema.String,
  displayName: Schema.NullOr(Schema.String),
  avatarUrl: Schema.NullOr(Schema.String),
  label: Schema.NullOr(Label),
  // The token set in force, as the Tokens store numbers it, and what it allows.
  generation: Schema.Int,
  lifetime: TokenLifetime,
  scopes: Schema.Array(Schema.String),
  // When a member last signed in to it: a platform's deauthorization older than that is stale.
  signedInAt: Schema.DateTimeUtc,
  disabled: Schema.Boolean,
  reconnectNeeded: Schema.Boolean,
};

const Pending = Schema.TaggedStruct("Pending", held);
const Connected = Schema.TaggedStruct("Connected", held);
const Held = Schema.Union([Pending, Connected]);
type Held = typeof Held.Type;

export const AccountState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Pending,
  Connected,
  // Refused or disconnected: kept a day for the other models, then forgotten and removed.
  Schema.TaggedStruct("Gone", {
    workspaceId: WorkspaceId,
    platform: Platform,
    claim: ClaimKey,
    forgotten: Schema.Boolean,
  }),
]);
export type AccountState = typeof AccountState.Type;

const isHeld = (s: AccountState): s is Held => s._tag === "Pending" || s._tag === "Connected";

/**
 * The connected account the current member may change: one of their
 * workspace's, with social-accounts:connect. Any other account, or one of another
 * workspace, is not found.
 */
const changeableBy = Effect.fn(function* (s: AccountState, accountId: SocialAccountId) {
  const actor = yield* CurrentActor;
  if (s._tag !== "Connected" || actor._tag !== "Member" || actor.workspaceId !== s.workspaceId) {
    return yield* AccountNotFound.make({ accountId });
  }
  yield* memberWith(connectSocialAccounts, s.workspaceId);

  return s;
});

// What the commands that change an account answer: where it stands after them.
const standingOf = (s: AccountState) =>
  isHeld(s)
    ? { status: statusOf(s), reconnectNeeded: s.reconnectNeeded }
    : { status: "pending" as const, reconnectNeeded: false };

const whileHeld = (s: AccountState, f: (account: Held) => Held): AccountState =>
  isHeld(s) ? f(s) : s;

/**
 * The account's current set, still working: the only one a token fact can
 * change. An account still waiting for its place in the plan holds its set
 * too: a refusal or an expiry that reaches it then is kept, so it does not
 * count as working once billing lets it in.
 */
const inForce = (s: AccountState, generation: number): s is Held =>
  isHeld(s) && s.generation === generation && !s.reconnectNeeded;

/**
 * One account connected to a workspace: a social account, a chat or a
 * website, keyed by its id. It knows where it stands, what the platform
 * shows of it and the facts of its token, never the token, which the
 * `Tokens` store keeps. `Connection` adds it with its claim; it then waits
 * for room in the plan (`Admission`).
 */
export class Account extends Domain.Aggregate(
  "Account",
  {
    id: SocialAccountId,
    state: AccountState,
    initial: { _tag: "Absent" },
    events: [AccountRequested, ProfileReceived, TokenIssued, AccountMovedIn],
    commands: [
      AdmitAccount,
      RefuseAccount,
      ReconnectAccount,
      DisableAccount,
      EnableAccount,
      RenameAccount,
      DisconnectAccount,
      RemoveAccount,
      ForgetAccount,
      RenewToken,
      RecordRenewal,
      RejectToken,
      WarnExpiry,
      ExpireToken,
    ],
    keyOf: (command) => command.accountId,
    decide: {
      AdmitAccount: (s) =>
        s._tag === "Pending"
          ? [
              AccountConnected.make({
                workspaceId: s.workspaceId,
                platform: s.platform,
                login: s.login,
                claim: s.claim,
              }),
            ]
          : [],
      RefuseAccount: (s, cmd) =>
        s._tag === "Pending"
          ? [
              AccountRefused.make({
                workspaceId: s.workspaceId,
                platform: s.platform,
                claim: s.claim,
                reason: cmd.reason,
              }),
            ]
          : [],
      ReconnectAccount: Effect.fn(function* (s, cmd) {
        const account = yield* changeableBy(s, cmd.accountId);
        if (cmd.platformAccountId !== account.platformAccountId) {
          return yield* ReconnectMismatch.make({ accountId: cmd.accountId });
        }

        // A set no newer than the one in force: this sign-in was recorded already.
        if (cmd.generation <= account.generation) return [];
        return [
          AccountReconnected.make({
            workspaceId: account.workspaceId,
            platform: account.platform,
            login: cmd.login,
            claim: account.claim,
          }),
          ProfileReceived.make({
            handle: cmd.handle,
            displayName: cmd.displayName,
            avatarUrl: cmd.avatarUrl,
          }),
          TokenIssued.make({
            generation: cmd.generation,
            lifetime: cmd.lifetime,
            scopes: cmd.scopes,
          }),
        ];
      }),
      DisableAccount: Effect.fn(function* (s, cmd) {
        const account = yield* changeableBy(s, cmd.accountId);

        return account.disabled
          ? []
          : [
              AccountDisabled.make({
                workspaceId: account.workspaceId,
                platform: account.platform,
              }),
            ];
      }),
      EnableAccount: Effect.fn(function* (s, cmd) {
        const account = yield* changeableBy(s, cmd.accountId);

        return account.disabled
          ? [
              AccountEnabled.make({
                workspaceId: account.workspaceId,
                platform: account.platform,
                reconnectNeeded: account.reconnectNeeded,
              }),
            ]
          : [];
      }),
      RenameAccount: Effect.fn(function* (s, cmd) {
        const account = yield* changeableBy(s, cmd.accountId);

        return account.label === cmd.label ? [] : [AccountRenamed.make({ label: cmd.label })];
      }),
      DisconnectAccount: Effect.fn(function* (s, cmd) {
        const account = yield* changeableBy(s, cmd.accountId);

        return [
          AccountDisconnected.make({
            workspaceId: account.workspaceId,
            platform: account.platform,
            claim: account.claim,
            cause: "member",
            movedTo: null,
          }),
        ];
      }),
      RemoveAccount: (s, cmd) =>
        isHeld(s)
          ? [
              AccountDisconnected.make({
                workspaceId: s.workspaceId,
                platform: s.platform,
                claim: s.claim,
                cause: cmd.cause,
                movedTo: null,
              }),
            ]
          : [],
      ForgetAccount: (s) => (s._tag === "Gone" && !s.forgotten ? [AccountForgotten.make()] : []),
      RenewToken: (s, cmd) =>
        inForce(s, cmd.generation) && s.lifetime._tag === "Renewable"
          ? [RenewalDue.make({ generation: cmd.generation })]
          : [],
      RecordRenewal: (s, cmd) =>
        isHeld(s) && cmd.generation > s.generation
          ? [
              TokenRenewed.make({
                generation: cmd.generation,
                lifetime: cmd.lifetime,
                scopes: cmd.scopes,
              }),
            ]
          : [],
      RejectToken: (s, cmd) =>
        inForce(s, cmd.generation) &&
        (cmd.issuedAt === null || DateTime.isGreaterThanOrEqualTo(cmd.issuedAt, s.signedInAt))
          ? [
              TokenRejected.make({
                workspaceId: s.workspaceId,
                platform: s.platform,
                generation: cmd.generation,
                cause: cmd.cause,
                disabled: s.disabled,
              }),
            ]
          : [],
      WarnExpiry: (s, cmd) =>
        inForce(s, cmd.generation) && !s.disabled && s.lifetime._tag === "Expiring"
          ? [
              ExpiryApproaching.make({
                workspaceId: s.workspaceId,
                platform: s.platform,
                expiresAt: s.lifetime.expiresAt,
              }),
            ]
          : [],
      ExpireToken: (s, cmd) =>
        inForce(s, cmd.generation) && s.lifetime._tag === "Expiring"
          ? [
              TokenExpired.make({
                workspaceId: s.workspaceId,
                platform: s.platform,
                generation: cmd.generation,
                disabled: s.disabled,
              }),
            ]
          : [],
    },
    evolve: {
      AccountRequested: (_, e, { at }) => ({
        _tag: "Pending" as const,
        workspaceId: e.workspaceId,
        platform: e.platform,
        login: e.login,
        claim: e.claim,
        platformAccountId: e.platformAccountId,
        handle: "",
        displayName: null,
        avatarUrl: null,
        label: null,
        generation: 0,
        lifetime: { _tag: "Lasting" as const },
        scopes: [],
        signedInAt: at,
        disabled: false,
        reconnectNeeded: false,
      }),
      ProfileReceived: (s, e) =>
        whileHeld(s, (a) => ({
          ...a,
          handle: e.handle,
          displayName: e.displayName,
          avatarUrl: e.avatarUrl,
        })),
      TokenIssued: (s, e, { at }) =>
        whileHeld(s, (a) => ({
          ...a,
          generation: e.generation,
          lifetime: e.lifetime,
          scopes: e.scopes,
          signedInAt: at,
        })),
      AccountConnected: (s) => (s._tag === "Pending" ? { ...s, _tag: "Connected" as const } : s),
      AccountMovedIn: (_, e) => ({
        _tag: "Connected" as const,
        workspaceId: e.workspaceId,
        platform: e.platform,
        login: e.login,
        claim: e.claim,
        platformAccountId: e.platformAccountId,
        handle: e.handle,
        displayName: e.displayName,
        avatarUrl: e.avatarUrl,
        label: e.label,
        generation: e.generation,
        lifetime: e.lifetime,
        scopes: e.scopes,
        signedInAt: e.signedInAt,
        disabled: e.disabled,
        reconnectNeeded: e.reconnectNeeded,
      }),
      AccountRefused: (s) =>
        isHeld(s)
          ? {
              _tag: "Gone" as const,
              workspaceId: s.workspaceId,
              platform: s.platform,
              claim: s.claim,
              forgotten: false,
            }
          : s,
      AccountReconnected: (s, e) =>
        whileHeld(s, (a) => ({ ...a, login: e.login, reconnectNeeded: false })),
      AccountDisabled: (s) => whileHeld(s, (a) => ({ ...a, disabled: true })),
      AccountEnabled: (s) => whileHeld(s, (a) => ({ ...a, disabled: false })),
      AccountRenamed: (s, e) => whileHeld(s, (a) => ({ ...a, label: e.label })),
      AccountDisconnected: (s) =>
        isHeld(s)
          ? {
              _tag: "Gone" as const,
              workspaceId: s.workspaceId,
              platform: s.platform,
              claim: s.claim,
              forgotten: false,
            }
          : s,
      AccountForgotten: (s) => (s._tag === "Gone" ? { ...s, forgotten: true } : s),
      RenewalDue: (s) => s,
      TokenRenewed: (s, e) =>
        whileHeld(s, (a) => ({
          ...a,
          generation: e.generation,
          lifetime: e.lifetime,
          scopes: e.scopes,
          reconnectNeeded: false,
        })),
      TokenRejected: (s) => whileHeld(s, (a) => ({ ...a, reconnectNeeded: true })),
      ExpiryApproaching: (s) => s,
      TokenExpired: (s) => whileHeld(s, (a) => ({ ...a, reconnectNeeded: true })),
    },
    reply: {
      ReconnectAccount: standingOf,
      DisableAccount: standingOf,
      EnableAccount: standingOf,
      RenameAccount: (s) => ({ label: isHeld(s) ? s.label : null }),
    },
    transitions: {
      /** The token set in force is only ever replaced by a newer one. */
      TokenSetsOnlyMoveForward: ({ before, after }) =>
        !isHeld(before) || !isHeld(after) || after.generation >= before.generation,
      /** An account that left never comes back under the same id. */
      AGoneAccountStaysGone: ({ before, after }) => before._tag !== "Gone" || after._tag === "Gone",
    },
  },
  {
    description:
      "One account connected to a workspace: where it stands, what the platform shows of it and the facts of its token.",
  },
) {}
