import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Snapshots } from "../Snapshots.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";
import { SocialAccountTracked } from "./TrackSocialAccount.command.ts";
import { SocialAccountUntracked } from "./UntrackSocialAccount.command.ts";

/** Every tracked social account, one row each, in the store the reports read. */
export class SocialAccountLedger extends Domain.Projection(
  "SocialAccountLedger",
  { from: [SocialAccount], key: SocialAccount, on: [SocialAccountTracked, SocialAccountUntracked] },
  {
    description:
      "Every tracked social account, for the reports across a workspace's social accounts.",
  },
) {}

/**
 * Writes each social account once, and marks it as left, after which the reports
 * leave it out and nothing more is saved for it. Its removal
 * (`DropSocialAccount`) is the store's work already, done by the policy that
 * removed it (`SocialAccountRemoval`, `Return`, `Erasure`), so the rewrite
 * handler has nothing left to delete.
 */
export const SocialAccountLedgerLive = SocialAccountLedger.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;

    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event } of batch) {
          if (event._tag === "SocialAccountTracked") {
            yield* snapshots.putSocialAccount({
              socialAccountId: key.id,
              workspaceId: event.workspaceId,
              platform: event.platform,
            });
          } else {
            yield* snapshots.leaveSocialAccount(key.id);
          }
        }
      }),
      rewrite: () => Effect.void,
    };
  }),
  { batch: { size: 100, wait: "1 second" } },
);
