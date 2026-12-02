import * as Domain from "@alchemy.run/domain";
import { Saved } from "./Saved.aggregate.ts";

/** Removes a deleted workspace's count of its saved things, and its defaults with a default signature's text. */
export class DropSaved extends Domain.Rewrite("DropSaved", { of: Saved, delete: true }) {}
