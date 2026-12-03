import * as Schema from "effect/Schema";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/** A post on one website: `<socialAccountId>/<platformPostId>`, the site's own id for it. */
export const SitePostId = Schema.String.pipe(Schema.brand("SitePostId"));
export type SitePostId = typeof SitePostId.Type;

export const sitePostIdOf = (
  socialAccountId: SocialAccountId,
  platformPostId: string,
): SitePostId => SitePostId.make(`${socialAccountId}/${platformPostId}`);
