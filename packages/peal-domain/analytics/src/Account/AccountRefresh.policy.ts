import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { tellsSomething } from "../Metrics.ts";
import { Reader } from "../Reader.external.ts";
import { same } from "../Schedule.ts";
import { Snapshots } from "../Snapshots.ts";
import { claimOf, isMetered, Usage } from "../Usage.external.ts";
import { Account } from "./Account.aggregate.ts";
import { type AccountResult, RecordAccountRefresh } from "./RecordAccountRefresh.command.ts";
import { AccountRefreshDue } from "./RefreshAccount.command.ts";

/**
 * Whenever an account's refresh is due, read it through its gate and
 * record how the turn ended, as `PostRefresh` does for a post: a billed
 * platform's read is claimed first and given back when nothing was read,
 * and the metrics are saved only once the turn is recorded as counted for
 * an account still in its workspace. An account the gate finds gone waits
 * a day as paused: the accounts model announces its departure.
 */
export class AccountRefresh extends Domain.Policy(
  "AccountRefresh",
  { from: Account, on: [AccountRefreshDue] },
  { description: "Reads an account whose refresh is due, records how it went and keeps its metrics." },
) {}

export const AccountRefreshLive = AccountRefresh.toLayer(
  Effect.gen(function* () {
    const accounts = yield* Account;
    const reader = yield* Reader;
    const usage = yield* Usage;
    const snapshots = yield* Snapshots;
    return Effect.fn(function* ({ source, event }) {
      const accountId = source.id;
      const { workspaceId, platform, due } = event;
      const record = (result: AccountResult) => accounts.send(new RecordAccountRefresh({ accountId, due, result }));

      const claim = isMetered(platform) ? claimOf(workspaceId, platform, "account", accountId, due) : null;
      let fresh = false;
      if (claim !== null) {
        const claimed = yield* usage.claim({ claim, workspaceId, kind: "account" }).pipe(
          Effect.map(({ fresh }) => ({ refused: null, fresh })),
          Effect.catchTag("ReadsOff", () => Effect.succeed({ refused: "paused" as const, fresh: false })),
          Effect.catchTag("NoRoom", () => Effect.succeed({ refused: "unpaid" as const, fresh: false })),
        );
        if (claimed.refused !== null) {
          yield* record(claimed.refused);
          return;
        }
        fresh = claimed.fresh;
      }

      const found = yield* reader.account({ accountId, workspaceId, platform }).pipe(
        Effect.map((metrics) =>
          tellsSomething(metrics) ? { result: "counted" as const, metrics } : { result: "empty" as const, metrics: null },
        ),
        Effect.catchTag("PutOff", () => Effect.succeed({ result: "putOff" as const, metrics: null })),
        Effect.catchTag("Unreadable", (e) =>
          Effect.succeed({ result: e.reason === "unsupported" ? ("unsupported" as const) : ("paused" as const), metrics: null }),
        ),
      );

      const { reply } = yield* record(found.result);
      if (found.metrics !== null && same(reply.refreshedAt, due) && reply.tracked) {
        yield* snapshots.saveAccount(accountId, due, found.metrics);
      }
      if (claim !== null && fresh && found.result !== "counted") {
        yield* usage.giveBack({ claim, workspaceId });
      }
    });
  }),
);
