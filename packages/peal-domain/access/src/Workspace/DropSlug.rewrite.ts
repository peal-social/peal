import * as Domain from "@alchemy.run/domain";
import { SlugClaim } from "./SlugClaim.aggregate.ts";

/** Frees a deleted workspace's slug, so it leads nowhere and another may take it. */
export class DropSlug extends Domain.Rewrite("DropSlug", { of: SlugClaim, delete: true }) {}
