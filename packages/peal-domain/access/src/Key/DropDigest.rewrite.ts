import * as Domain from "@alchemy.run/domain";
import { Digest } from "./Digest.aggregate.ts";

/** Removes a deleted workspace's key digest, so no secret leads anywhere. */
export class DropDigest extends Domain.Rewrite("DropDigest", { of: Digest, delete: true }) {}
