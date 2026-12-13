import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Announcements } from "../Announcements.ts";
import { tellsSomething } from "../Metrics.ts";
import { Reader } from "../Reader.external.ts";
import { same } from "../Schedule.ts";
import { Snapshots } from "../Snapshots.ts";
import { claimOf, isMetered, Usage } from "../Usage.external.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { DropSocialAccount } from "./DropSocialAccount.rewrite.ts";
import {
  type SocialAccountResult,
  RecordSocialAccountRefresh,
} from "./RecordSocialAccountRefresh.command.ts";
import { SocialAccountRefreshDue } from "./RefreshSocialAccount.command.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";

/**
 * Whenever a social account's refresh is due, read it through its gate and
 * record how the turn ended, as `PostRefresh` does for a post: a billed
 * platform's read is claimed first and given back when nothing was read,
 * and the metrics are saved only once the turn is recorded as counted for
 * a social account still in its workspace. A social account the gate finds gone waits
 * a day as paused: the social accounts model announces its departure.
 */
export class SocialAccountRefresh extends Domain.Policy(
  "SocialAccountRefresh",
  { from: SocialAccount, on: [SocialAccountRefreshDue] },
  {
    description:
      "Reads a social account whose refresh is due, records how it went and keeps its metrics.",
  },
) {}

export const SocialAccountRefreshLive = SocialAccountRefresh.toLayer(
  Effect.gen(function* () {
    const socialAccounts = yield* SocialAccount;
    const workspaces = yield* Workspace;
    const reader = yield* Reader;
    const usage = yield* Usage;
    const snapshots = yield* Snapshots;
    const announcements = yield* Effect.serviceOption(Announcements);

    return Effect.fn(function* ({ source, event }) {
      const socialAccountId = source.id;
      const { workspaceId, platform, due } = event;
      const record = (result: SocialAccountResult) =>
        socialAccounts.send(RecordSocialAccountRefresh.make({ socialAccountId, due, result }));

      const workspace = yield* workspaces.get(workspaceId);
      if (workspace._tag === "Erased") {
        yield* snapshots.forgetSocialAccount(socialAccountId);
        yield* socialAccounts
          .rewrite(source, DropSocialAccount.make(), { rewriteId: `drop:${socialAccountId}` })
          .pipe(Effect.orDie);
        return;
      }

      const claim = isMetered(platform)
        ? claimOf(workspaceId, platform, "socialAccount", socialAccountId, due)
        : null;
      let fresh = false;
      if (claim !== null) {
        const claimed = yield* usage.claim({ claim, workspaceId, kind: "socialAccount" }).pipe(
          Effect.map(({ fresh }) => ({ refused: null, fresh })),
          Effect.catchTags({
            ReadsOff: () => Effect.succeed({ refused: "paused" as const, fresh: false }),
            NoRoom: () => Effect.succeed({ refused: "unpaid" as const, fresh: false }),
          }),
        );
        if (claimed.refused !== null) {
          yield* record(claimed.refused);
          return;
        }
        fresh = claimed.fresh;
      }

      const found = yield* reader.socialAccount({ socialAccountId, workspaceId, platform }).pipe(
        Effect.map((metrics) =>
          tellsSomething(metrics)
            ? { result: "counted" as const, metrics }
            : { result: "empty" as const, metrics: null },
        ),
        Effect.catchTags({
          PutOff: () => Effect.succeed({ result: "putOff" as const, metrics: null }),
          Unreadable: (e) =>
            Effect.succeed({
              result: e.reason === "unsupported" ? ("unsupported" as const) : ("paused" as const),
              metrics: null,
            }),
        }),
      );

      const { reply } = yield* record(found.result);
      if (found.metrics !== null && same(reply.refreshedAt, due) && reply.tracked) {
        yield* snapshots.saveSocialAccount(socialAccountId, due, found.metrics);
        if (Option.isSome(announcements)) {
          yield* announcements.value.synced({
            eventId: `analytics-synced:socialAccount:${socialAccountId}:${DateTime.toEpochMillis(due)}`,
            workspaceId,
            kind: "socialAccount",
            socialAccountId,
            platform,
            targetId: null,
            syncedAt: due,
          });
        }
      }
      if (claim !== null && fresh && found.result !== "counted") {
        yield* usage.giveBack({ claim, workspaceId });
      }
    });
  }),
);
