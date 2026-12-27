import { PealApi, SyncAdAccountMonthSpend } from "@peal/domain";
import type { AdAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AuthService } from "../../src/auth/AuthService.ts";

/** The first metrics sync of an ad account, which finds no campaign running. */
export const syncIdleAdAccount = (workspaceId: WorkspaceId, adAccountId: AdAccountId) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    yield* peal.SyncAdAccountMonthSpend(
      new SyncAdAccountMonthSpend({
        adAccountId,
        currentMonthSpendCents: 0,
        running: { budgets: [], readAtMs: yield* Clock.currentTimeMillis },
        workspaceId,
      }),
      { headers: yield* auth.internalSystemHeaders("metrics-sync-worker") },
    );
  });

const CurrentBudgetEnvelope = Schema.Struct({
  data: Schema.Struct({ currentDailyBudgetMinorUnits: Schema.NullOr(Schema.Finite) }),
});

/** Waits until the server has read the campaign's live budget, as a person opening the page does. */
export const waitForCurrentBudget = async (
  handler: (request: Request) => Promise<Response>,
  { changeSheetUrl, token }: { readonly changeSheetUrl: string; readonly token: string },
): Promise<number> => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const response = await handler(
      new Request(changeSheetUrl, { headers: { authorization: `Bearer ${token}` } }),
    );
    // A proposal is not readable yet for a moment after it was accepted.
    const budget =
      response.status === 200
        ? Schema.decodeUnknownSync(CurrentBudgetEnvelope)(await response.json()).data
            .currentDailyBudgetMinorUnits
        : null;
    if (budget !== null) {
      return budget;
    }
    await Bun.sleep(10);
  }

  throw new Error("The current budget was never read");
};
