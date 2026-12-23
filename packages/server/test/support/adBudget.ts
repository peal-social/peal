import * as Schema from "effect/Schema";

const CurrentBudgetEnvelope = Schema.Struct({
  data: Schema.Struct({ currentDailyBudgetMinorUnits: Schema.NullOr(Schema.Finite) }),
});

/** Waits until the server has read the campaign's live budget, as a person opening the page does. */
export const waitForCurrentBudget = async (
  handler: (request: Request) => Promise<Response>,
  changeSheetUrl: string,
  token: string,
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
