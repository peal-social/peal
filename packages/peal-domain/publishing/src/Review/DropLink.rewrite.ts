import * as Domain from "@alchemy.run/domain";
import { Link } from "./Link.aggregate.ts";

/** Removes a deleted workspace's review link: its record, the names visitors decided under, and its end. */
export class DropLink extends Domain.Rewrite("DropLink", { of: Link, delete: true }) {}
