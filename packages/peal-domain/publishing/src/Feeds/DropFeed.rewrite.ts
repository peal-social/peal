import * as Domain from "@alchemy.run/domain";
import { Feed } from "./Feed.aggregate.ts";

/** Removes a deleted workspace's feed: every event, with its address, title, template and who added it. */
export class DropFeed extends Domain.Rewrite("DropFeed", { of: Feed, delete: true }) {}
