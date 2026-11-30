import * as Domain from "@alchemy.run/domain";
import { Notice } from "../Notice/Notice.aggregate.ts";

/** Removes a notice of an erased workspace, and every row built from it. */
export class DropNotice extends Domain.Rewrite(
  "DropNotice",
  { of: Notice, delete: true },
  { description: "Removes a notice of an erased workspace." },
) {}
