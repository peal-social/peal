import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { LinkDay } from "./Clicks/LinkDay.aggregate.ts";
import { LinkLedger, LinkLedgerLive } from "./Clicks/LinkLedger.projection.ts";
import { ShortLinkClicks, ShortLinkClicksLive } from "./Clicks/ShortLinkClicks.view.ts";
import { ShortLinkReport, ShortLinkReportLive } from "./Clicks/ShortLinkReport.query.ts";
import { Issuance } from "./ShortLink/Issuance.decision.ts";
import { PartLinks } from "./ShortLink/PartLinks.aggregate.ts";
import { Redirect } from "./ShortLink/Redirect.view.ts";
import { ShortLink } from "./ShortLink/ShortLink.aggregate.ts";
import { ShortLinkDefault, ShortLinkDefaultLive } from "./Workspace/ShortLinkDefault.view.ts";
import { WorkspaceShortLinks } from "./Workspace/WorkspaceShortLinks.aggregate.ts";

/**
 * Peal's short links: issued when a post goes out, followed by anyone,
 * counted by day, turned off by staff, and read by the workspace.
 */
export class ShortLinks extends Domain.Model(
  "ShortLinks",
  {
    aggregates: [ShortLink, PartLinks, LinkDay, WorkspaceShortLinks],
    decisions: [Issuance],
    views: [Redirect, ShortLinkDefault, ShortLinkClicks],
    projections: [LinkLedger],
    queries: [ShortLinkReport],
  },
  { description: "Peal's short links, their counted visits and each workspace's default." },
) {}

/** Who may read each guarded view, the projection and the query. They require the LinkIndex. */
export const ShortLinksHandlers = Layer.mergeAll(
  ShortLinkDefaultLive,
  ShortLinkClicksLive,
  LinkLedgerLive,
  ShortLinkReportLive,
);
