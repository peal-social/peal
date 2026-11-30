import * as Schema from "effect/Schema";
import type { ChannelId } from "peal-domain-shared/Channel.id";

/** A post on one website: `<accountId>/<platformPostId>`, the site's own id for it. */
export const SitePostId = Schema.String.pipe(Schema.brand("SitePostId"));
export type SitePostId = typeof SitePostId.Type;

export const sitePostIdOf = (accountId: ChannelId, platformPostId: string): SitePostId =>
  SitePostId.make(`${accountId}/${platformPostId}`);
