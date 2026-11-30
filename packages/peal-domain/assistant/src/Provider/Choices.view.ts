import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Use } from "./Catalogue.ts";
import { Setup } from "./Setup.aggregate.ts";

/**
 * The uses a workspace answers with its own provider: what the server's
 * `Terms` middleware reads before a request, to claim nothing of Peal's
 * quota for them. Internal: no middleware, so only the in-process
 * InternalApi serves it.
 */
export class Choices extends Domain.View(
  "Choices",
  {
    from: [Setup],
    key: Setup,
    state: Schema.Struct({ own: Schema.Array(Use) }),
    initial: { own: [] },
    evolve: {
      ModelChosen: (s, e) => ({ own: s.own.includes(e.use) ? s.own : [...s.own, e.use] }),
      ModelCleared: (s, e) => ({ own: s.own.filter((use) => use !== e.use) }),
      ProviderDisconnected: (s, e) => ({ own: s.own.filter((use) => !e.unset.includes(use)) }),
    },
  },
  { description: "The uses a workspace answers with its own provider." },
) {}
