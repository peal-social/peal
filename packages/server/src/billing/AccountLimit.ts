import { socialAccountLimit } from "@peal/shared/Pricing";
import * as Effect from "effect/Effect";
import type {
  OperationalStoreError,
  OperationalStoreShape,
  WorkspaceBillingSnapshot,
} from "../db/OperationalStoreTypes.ts";

/**
 * How many social accounts a workspace can use, or `null` for no limit. Every check on the server
 * reads it here: a workspace without a stored plan is Free where Peal bills, and unlimited where
 * it doesn't.
 */
export const workspaceAccountLimit = (
  billing: Pick<WorkspaceBillingSnapshot, "billingEnabled" | "freeAllowanceTaken" | "tier"> | null,
  billingEnabledByDefault: boolean,
): number | null =>
  socialAccountLimit({
    billingEnabled: billing?.billingEnabled ?? billingEnabledByDefault,
    freeAllowanceTaken: billing?.freeAllowanceTaken,
    tier: billing?.tier ?? "free",
  });

/** The record of one social account, as the domain sync marks name it. */
export const socialAccountMarkKey = (socialAccountId: string): string =>
  `SocialAccount/${socialAccountId}`;

/**
 * Copies a pause or a resume the domain committed at `version` to the login that publishing reads.
 * Does nothing when the login already follows a later commit, so a slow pause can't undo a resume.
 */
export const followAccountPause = (
  store: Pick<OperationalStoreShape, "applyAtVersion" | "setTokenPaused">,
  input: {
    readonly paused: boolean;
    readonly socialAccountId: string;
    readonly version: number;
    readonly workspaceId: string;
  },
): Effect.Effect<void, OperationalStoreError> =>
  store
    .applyAtVersion(
      {
        // The committed state at one version never changes, so writing it twice is safe.
        allowSameVersion: true,
        key: socialAccountMarkKey(input.socialAccountId),
        version: input.version,
        workspaceId: input.workspaceId,
      },
      store.setTokenPaused({
        workspaceId: input.workspaceId,
        accountRefId: input.socialAccountId,
        paused: input.paused,
      }),
    )
    .pipe(Effect.asVoid);
