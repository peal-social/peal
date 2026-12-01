import * as Domain from "@alchemy.run/domain";
import { Catalogue } from "./Catalogue.aggregate.ts";

/** Removes an erased workspace's skills, and the views' copies. */
export class DropCatalogue extends Domain.Rewrite(
  "DropCatalogue",
  { of: Catalogue, delete: true },
  { description: "Removes the workspace's skills, once the workspace is erased." },
) {}
