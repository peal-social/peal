import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * Why a link can no longer connect what was asked: it was used up
 * (`completed`), taken back (`revoked`), ran out (`expired`), does not wait
 * on this platform (`notOffered`), was started too many times
 * (`exhausted`), or another browser started its sign-in since (`browser`).
 */
export const UnusableReason = Schema.Literals([
  "completed",
  "revoked",
  "expired",
  "notOffered",
  "exhausted",
  "browser",
]);
export type UnusableReason = typeof UnusableReason.Type;

/** The link cannot be used for this step, and says why. */
export class LinkUnusable extends Domain.Rejection(
  "LinkUnusable",
  { reason: UnusableReason },
  { httpApiStatus: 410, description: "This connect link cannot be used for this step." },
) {}
