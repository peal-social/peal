import * as Domain from "@alchemy.run/domain";
import { Signature } from "./Signature.aggregate.ts";

/** Removes a deleted workspace's signature: every event, with its name and text. */
export class DropSignature extends Domain.Rewrite("DropSignature", {
  of: Signature,
  delete: true,
}) {}
