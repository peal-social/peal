import * as Domain from "@alchemy.run/domain";
import { Name } from "./Name.aggregate.ts";

/** Removes a name a deleted workspace gave a saved thing, which its key holds. */
export class DropName extends Domain.Rewrite("DropName", { of: Name, delete: true }) {}
