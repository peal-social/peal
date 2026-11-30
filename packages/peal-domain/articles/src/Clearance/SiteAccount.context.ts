import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SitePlatform } from "../Article/SiteRules.ts";

/**
 * The connected account an article is written for, as the accounts model
 * knows it: a website of a workspace, on its platform, or missing (gone,
 * never connected, or a social account, which never takes articles).
 */
export const SiteAnswer = Schema.Union([
  Schema.TaggedStruct("Found", { workspaceId: WorkspaceId, platform: SitePlatform }),
  Schema.TaggedStruct("Missing", {}),
]);
export type SiteAnswer = typeof SiteAnswer.Type;

/** The answer `Sites` provides; `decide` reads it as it reads the actor. */
export class SiteAccount extends Domain.RequestContext<SiteAccount>()("Peal/Articles/SiteAccount", SiteAnswer) {}
