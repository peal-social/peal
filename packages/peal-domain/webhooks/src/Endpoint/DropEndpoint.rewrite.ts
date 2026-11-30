import * as Domain from "@alchemy.run/domain";
import { Endpoint } from "./Endpoint.aggregate.ts";

/** Removes an endpoint of an erased workspace, and everything built from it. */
export class DropEndpoint extends Domain.Rewrite(
  "DropEndpoint",
  { of: Endpoint, delete: true },
  { description: "Removes an endpoint whose workspace was erased." },
) {}
