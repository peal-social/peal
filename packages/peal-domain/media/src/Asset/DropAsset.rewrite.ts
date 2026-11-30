import * as Domain from "@alchemy.run/domain";
import { Asset } from "./Asset.aggregate.ts";

/** Removes an erased workspace's file: every event, with the name it came with and its description. */
export class DropAsset extends Domain.Rewrite("DropAsset", { of: Asset, delete: true }) {}
