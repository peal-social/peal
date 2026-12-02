import * as Domain from "@alchemy.run/domain";
import { Item } from "./Item.aggregate.ts";

/** Removes a deleted workspace's feed item: what became of it, and its digest with its key. */
export class DropItem extends Domain.Rewrite("DropItem", { of: Item, delete: true }) {}
