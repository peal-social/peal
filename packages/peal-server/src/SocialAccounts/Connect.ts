import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ClaimKey } from "peal-domain-social-accounts/Account/Claim.id";
import { ReconnectMismatch } from "peal-domain-social-accounts/Account/ReconnectAccount.command";
import type { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import type { Login, Platform } from "peal-domain-social-accounts/Platform";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { sha256Hex } from "../Hashes.ts";
import type { Reached } from "../Platforms/Adapter.ts";
import { randomUuid } from "../RandomIds.ts";
import { type Secret, TokenVault } from "./TokenVault.ts";

/** The social accounts model's in-process internal client. */
export type SocialAccountsClient = typeof SocialAccountsInternalApi.Client.Service;

/**
 * What makes an account one of a kind in a workspace, as the model asks
 * (`Claim.id.ts`): the SHA-256 of the workspace, the platform and the
 * platform's id of the account, joined by newlines, so no stream names it.
 */
export const claimOf = (
  workspaceId: string,
  platform: string,
  platformAccountId: string,
): Effect.Effect<ClaimKey> =>
  Effect.map(sha256Hex(`${workspaceId}\n${platform}\n${platformAccountId}`), (hex) =>
    ClaimKey.make(hex),
  );

/** A new account id: `acc_` and 32 random hex digits. */
export const newSocialAccountId = Effect.map(randomUuid, (uuid) =>
  SocialAccountId.make(`acc_${uuid.replaceAll("-", "")}`),
);

/** Where a sign-in connects what it reached: the workspace, the platform and way in, and the account it connects again, if any. */
export interface Destination {
  readonly workspaceId: WorkspaceId;
  readonly platform: Platform;
  readonly login: Login | null;
  readonly accountId: SocialAccountId | null;
}

/** The platform's answer as the model takes it: the profile, without empty names. */
const profileOf = (reached: Reached) => ({
  handle: reached.handle,
  displayName:
    reached.displayName === null || reached.displayName.trim() === "" ? null : reached.displayName,
  avatarUrl: reached.avatarUrl,
});

/** The token set as the vault keeps it: the tokens, with how long they last and what they allow. */
const secretOf = (reached: Reached) => ({
  ...reached.secret,
  lifetime: reached.lifetime,
  scopes: [...reached.scopes],
});

/**
 * Keeps a sign-in's set for an account that exists already, under the
 * account's renewal lock: a renewal running saves first, and one that
 * comes after reads this newer set and renews nothing over it
 * (`renewAndSave`). Answers its generation.
 */
export const saveSignIn = (
  accountId: SocialAccountId,
  platform: Platform,
  secret: Secret,
  afterGeneration = 0,
) =>
  Effect.gen(function* () {
    const vault = yield* TokenVault;
    return yield* vault.exclusive(
      accountId,
      vault.save(accountId, platform, secret, "signIn", afterGeneration),
    );
  });

/**
 * The end of a sign-in, once the platform answered: the token set goes to
 * the vault first, then the command is sent with the caller's own headers
 * (or a client that already acts for someone), so the session judges them
 * and the audit log records them.
 *
 * - Connecting again (`accountId`): the sign-in must have reached the
 *   platform account the account is (its claim, from `Access`), checked
 *   before the set is saved: the vault answers an account's newest set to
 *   the gate, so a set of another platform account is never kept, not
 *   even for a moment. Then the set is saved under that account, under
 *   its renewal lock (so no renewal of the older set saves over it), and
 *   `ReconnectAccount` sent; refused (the account gone), the set just
 *   saved is dropped.
 * - Connecting: under a new account id, `ConnectAccount`; an account the
 *   workspace has already keeps its id, and is connected again there with
 *   this set. The account counts as connected once billing found it a place.
 *
 * Answers the id of the account that holds the platform account now.
 */
export const connectReached = Effect.fn("Peal.connectReached")(function* (
  client: SocialAccountsClient,
  headers: Headers.Headers,
  destination: Destination,
  reached: Reached,
) {
  const vault = yield* TokenVault;
  const reconnect = (accountId: SocialAccountId) =>
    Effect.gen(function* () {
      let access = yield* client.Access.get(accountId, { atLeast: [] }).pipe(Effect.orDie);
      if (
        (access?._tag === "Connected" || access?._tag === "Pending") &&
        access.claim !==
          (yield* claimOf(access.workspaceId, access.platform, reached.platformAccountId))
      ) {
        return yield* ReconnectMismatch.make({ accountId });
      }
      const attempt = (afterGeneration: number) =>
        Effect.gen(function* () {
          const generation = yield* saveSignIn(
            accountId,
            destination.platform,
            secretOf(reached),
            afterGeneration,
          ).pipe(Effect.provideService(TokenVault, vault));
          const receipt = yield* client
            .ReconnectAccount(
              {
                accountId,
                platformAccountId: reached.platformAccountId,
                login: destination.login,
                ...profileOf(reached),
                scopes: [...reached.scopes],
                lifetime: reached.lifetime,
                generation: Generation.make(generation),
              },
              { headers, consistency: "strong" },
            )
            .pipe(Effect.tapError(() => vault.drop(accountId, generation)));

          return { generation, receipt };
        });
      const initialAfter =
        access?._tag === "Connected" || access?._tag === "Pending" ? access.generation : 0;
      const first = yield* attempt(initialAfter);
      // If `Access` lagged behind a recent Move (before `rebind` copied rows into `accountId`),
      // `first.generation` can be `<= account.generation` so `ReconnectAccount` no-oped. Wait for
      // `Access` to catch up to the command's stream version; if the true generation is higher,
      // drop that stale row and save above the true generation.
      access = yield* client.Access.get(accountId, {
        atLeast: first.receipt.commits.map(({ stream, version }) => ({ stream, version })),
      }).pipe(Effect.orDie);
      const trueAfter =
        access?._tag === "Connected" || access?._tag === "Pending" ? access.generation : 0;
      if (trueAfter > first.generation) {
        yield* vault.drop(accountId, first.generation);
        yield* attempt(trueAfter);
      }

      return accountId;
    });
  if (destination.accountId !== null) return yield* reconnect(destination.accountId);
  const accountId = yield* newSocialAccountId;
  const generation = yield* vault.save(
    accountId,
    destination.platform,
    secretOf(reached),
    "signIn",
  );
  return yield* client
    .ConnectAccount(
      {
        accountId,
        claim: yield* claimOf(
          destination.workspaceId,
          destination.platform,
          reached.platformAccountId,
        ),
        workspaceId: destination.workspaceId,
        platform: destination.platform,
        login: destination.login,
        platformAccountId: reached.platformAccountId,
        ...profileOf(reached),
        scopes: [...reached.scopes],
        lifetime: reached.lifetime,
        generation: Generation.make(generation),
      },
      { headers, consistency: "strong" },
    )
    .pipe(
      Effect.map((receipt) => receipt.reply.accountId),
      Effect.tapError(() => vault.discard(accountId)),
      Effect.catchTag("AlreadyConnected", ({ accountId: held }) => reconnect(held)),
    );
});
