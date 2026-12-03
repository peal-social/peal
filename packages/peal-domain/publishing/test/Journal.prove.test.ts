import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Journal } from "./Journal.ledger.ts";
import { holdsFor, proofLimit } from "./proof.ts";

// The call journal's rules, proved by the solver on one target for every
// state and input the schemas allow, with the target's calls a list of up
// to two (the bound the prover gives a list whose length the schema leaves
// open). Longer journals and whole posts are checked by
// `CallJournal.prop.test.ts`.

it.effect(
  "a call that started is never started again, stays started with its time and dispatched once dispatched, and an unconfirmed target starts none",
  () =>
    Effect.gen(function* () {
      const report = yield* Prove.report(Journal, {
        source: new URL("./Journal.ledger.ts", import.meta.url),
      });
      expect(
        holdsFor(
          report,
          [
            "ACallStartsOnce",
            "AStartedCallStays",
            "AnUnconfirmedTargetStaysQuiet",
            "ADispatchedCallStays",
          ],
          ["Start", "Dispatch", "End", "Retry", "Settle"],
        ),
      ).toEqual([]);
      // Each path the prover read was run on the real functions, and did the same.
      expect(report.agreement.differs).toEqual([]);
      expect(report.agreement.compared).toBeGreaterThan(0);
    }).pipe(Effect.provide(NodeServices.layer)),
  proofLimit,
);
