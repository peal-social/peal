import * as Domain from "@alchemy.run/domain";
import { Import } from "./Import.aggregate.ts";

/** Removes a deleted workspace's import: every event, with the rows of its file. */
export class DropImport extends Domain.Rewrite("DropImport", { of: Import, delete: true }) {}
