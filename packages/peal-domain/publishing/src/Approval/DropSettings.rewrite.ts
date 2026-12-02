import * as Domain from "@alchemy.run/domain";
import { Settings } from "./Settings.aggregate.ts";

/** Removes a deleted workspace's publishing settings. */
export class DropSettings extends Domain.Rewrite("DropSettings", { of: Settings, delete: true }) {}
