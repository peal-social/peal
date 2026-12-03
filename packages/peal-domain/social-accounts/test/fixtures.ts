import { Story } from "@alchemy.run/domain/Story";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { member, staff } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Account } from "../src/Account/Account.aggregate.ts";
import { MemoryAccountIndex } from "../src/Account/AccountIndex.ts";
import { AccountConnected } from "../src/Account/AdmitAccount.command.ts";
import { Claim } from "../src/Account/Claim.aggregate.ts";
import { ClaimKey } from "../src/Account/Claim.id.ts";
import {
  AccountRequested,
  ClaimTaken,
  ConnectAccount,
} from "../src/Account/ConnectAccount.command.ts";
import { ProfileReceived } from "../src/Account/ProfileReceived.event.ts";
import { Allowance } from "../src/Allowance.external.ts";
import { Announcements } from "../src/Announcements.ts";
import type { Login, Platform } from "../src/Platform.ts";
import { SocialAccounts, SocialAccountsHandlers } from "../src/SocialAccounts.model.ts";
import { TokenIssued } from "../src/Token/TokenIssued.event.ts";
import type { TokenLifetime } from "../src/Token/TokenLifetime.ts";
import { Tokens } from "../src/Tokens.external.ts";

// Synthetic ids and names only.
export const ws = WorkspaceId.make("ws-1");
export const otherWs = WorkspaceId.make("ws-2");
export const a1 = SocialAccountId.make("acc-1");
export const a2 = SocialAccountId.make("acc-2");
export const claim1 = ClaimKey.make("1".repeat(64));
export const claim2 = ClaimKey.make("2".repeat(64));
export const account1 = Account.ref(a1);
export const account2 = Account.ref(a2);
export const held1 = Claim.ref(claim1);
export const held2 = Claim.ref(claim2);

export const at = "2026-11-20T10:00:00Z";
export const time = (iso: string) => DateTime.makeUnsafe(iso);

export const story = Story.make(SocialAccounts, {
  layer: SocialAccountsHandlers.pipe(
    Layer.provide(MemoryAccountIndex),
    Layer.provide(Layer.succeed(Announcements, Announcements.of({ announce: () => Effect.void }))),
  ),
  stub: [Allowance, Tokens],
});

/** The member asking: of `workspace`, with these permissions. */
export const as = (workspace: string, permissions: ReadonlyArray<string>) =>
  Story.provide(CurrentActor, member(workspace, permissions));
export const asStaff = () => Story.provide(CurrentActor, staff("staff-7"));

export const connector = ["social-accounts:connect", "social-accounts:read"] as const;

export const lasting: TokenLifetime = { _tag: "Lasting" };

export const profile = { handle: "@peal_example", displayName: "Peal Example", avatarUrl: null };

interface Connect {
  readonly accountId?: SocialAccountId;
  readonly claim?: ClaimKey;
  readonly workspaceId?: WorkspaceId;
  readonly platform?: Platform;
  readonly login?: Login | null;
  readonly platformAccountId?: string;
  readonly lifetime?: TokenLifetime;
  readonly generation?: number;
  readonly scopes?: ReadonlyArray<string>;
}

export const connect = (over: Connect = {}) =>
  ConnectAccount.make({
    accountId: over.accountId ?? a1,
    claim: over.claim ?? claim1,
    workspaceId: over.workspaceId ?? ws,
    platform: over.platform ?? "mastodon",
    login: over.login ?? null,
    platformAccountId: over.platformAccountId ?? "109876",
    ...profile,
    scopes: over.scopes ?? ["write:statuses"],
    lifetime: over.lifetime ?? lasting,
    generation: over.generation ?? 1,
  });

/** The events a connection records on its account, in order. */
export const requested = (over: Connect = {}) =>
  [
    AccountRequested.make({
      workspaceId: over.workspaceId ?? ws,
      platform: over.platform ?? "mastodon",
      login: over.login ?? null,
      claim: over.claim ?? claim1,
      platformAccountId: over.platformAccountId ?? "109876",
    }),
    ProfileReceived.make(profile),
    TokenIssued.make({
      generation: over.generation ?? 1,
      lifetime: over.lifetime ?? lasting,
      scopes: over.scopes ?? ["write:statuses"],
    }),
  ] as const;

export const connected = (over: Connect = {}) =>
  AccountConnected.make({
    workspaceId: over.workspaceId ?? ws,
    platform: over.platform ?? "mastodon",
    login: over.login ?? null,
    claim: over.claim ?? claim1,
  });

/** An account connected and let in, as history. */
export const givenConnected = (over: Connect = {}) => [
  Story.given(Account.ref(over.accountId ?? a1), ...requested(over), connected(over)),
  Story.given(
    Claim.ref(over.claim ?? claim1),
    ClaimTaken.make({ accountId: over.accountId ?? a1 }),
  ),
];

/** A member connects the account now and billing lets it in, with its deadlines armed. */
export const connectNow = (over: Connect = {}) =>
  [
    as(over.workspaceId ?? ws, connector),
    Story.when(connect(over)),
    Story.then(Account.ref(over.accountId ?? a1), ...requested(over)),
    Story.then(
      Claim.ref(over.claim ?? claim1),
      ClaimTaken.make({ accountId: over.accountId ?? a1 }),
    ),
    Story.call(Allowance.reserve, {
      reservation: `social-account:${over.accountId ?? a1}`,
      workspaceId: over.workspaceId ?? ws,
      platform: over.platform ?? "mastodon",
    }),
    Story.succeed(Allowance.reserve, {}),
    Story.then(Account.ref(over.accountId ?? a1), connected(over)),
  ] as const;
