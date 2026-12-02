import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Erasure, ErasureState } from "./Erasure.aggregate.ts";

/** Where a workspace's erasure of its publishing stands, for the access model's erasure to read. Internal. */
export class ErasureStatus extends Domain.View(
  "ErasureStatus",
  {
    from: [Erasure],
    key: Erasure,
    state: Schema.Struct({ status: ErasureState }),
    initial: { status: "none" },
    evolve: {
      WorkspaceErasing: () => ({ status: "erasing" as const }),
      WorkspaceErased: () => ({ status: "erased" as const }),
    },
  },
  { description: "Whether a deleted workspace's publishing is erased yet." },
) {}
