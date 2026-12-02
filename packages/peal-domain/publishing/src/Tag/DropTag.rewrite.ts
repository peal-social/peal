import * as Domain from "@alchemy.run/domain";
import { Tag } from "./Tag.aggregate.ts";

/** Removes a deleted workspace's tag: every event, with its name and colour. */
export class DropTag extends Domain.Rewrite("DropTag", { of: Tag, delete: true }) {}
