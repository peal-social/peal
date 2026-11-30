import { createHash, randomUUID } from "node:crypto";
import { ClaimKey } from "peal-domain-social-accounts/Account/Claim.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import { TokenVault, type Secret } from "./TokenVault.ts";

/** What a platform's sign-in answered: the account it reached and its token set. */
export interface SignedIn {
  readonly workspaceId: WorkspaceId;
  readonly platform: Platform;
  /** The platform's own id of the account. */
  readonly platformAccountId: string;
  readonly handle: string;
  readonly secret: Secret;
}

/**
 * What makes an account one of a kind in a workspace, as the model asks
 * (`Claim.id.ts`): the SHA-256 of the workspace, the platform and the
 * platform's id of the account, joined by newlines, so no stream names it.
 */
export const claimOf = (workspaceId: string, platform: string, platformAccountId: string): ClaimKey =>
  ClaimKey.make(createHash("sha256").update(`${workspaceId}\n${platform}\n${platformAccountId}`).digest("hex"));

/**
 * The end of a sign-in, once the platform answered: the token set goes to
 * the vault first, under a new account id, then `ConnectAccount` is sent
 * with the member's own headers, so the session judges them and the audit
 * log records them. An account the workspace has already keeps its id: the
 * set just stored is deleted, and that id answered. The account counts as
 * connected once billing found it a place (`Admission`). The real
 * platforms' sign-in routes are not built: the test routes call this with
 * the fake platform.
 */
export const completeSignIn = Effect.fn("Peal.completeSignIn")(function* (signedIn: SignedIn, headers: Headers.Headers) {
  const accounts = yield* SocialAccountsInternalApi.Client;
  const vault = yield* TokenVault;
  const accountId = SocialAccountId.make(`acc_${randomUUID().replaceAll("-", "")}`);
  const generation = yield* vault.save(accountId, signedIn.platform, signedIn.secret, "signIn");
  return yield* accounts
    .ConnectAccount(
      {
        accountId,
        claim: claimOf(signedIn.workspaceId, signedIn.platform, signedIn.platformAccountId),
        workspaceId: signedIn.workspaceId,
        platform: signedIn.platform,
        login: null,
        platformAccountId: signedIn.platformAccountId,
        handle: signedIn.handle,
        displayName: null,
        avatarUrl: null,
        scopes: [],
        lifetime: { _tag: "Lasting" },
        generation: Generation.make(generation),
      },
      { headers, consistency: "strong" },
    )
    .pipe(
      Effect.map((receipt) => receipt.reply.accountId),
      Effect.tapError(() => vault.discard(accountId)),
      Effect.catchTag("AlreadyConnected", ({ accountId: held }) => Effect.succeed(held)),
    );
});
