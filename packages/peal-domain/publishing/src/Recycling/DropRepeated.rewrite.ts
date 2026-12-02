import * as Domain from "@alchemy.run/domain";
import { Repeated } from "./Repeated.aggregate.ts";

/** Removes a deleted workspace's post as a recycling rule's source. */
export class DropRepeated extends Domain.Rewrite("DropRepeated", { of: Repeated, delete: true }) {}
