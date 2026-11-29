import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { LinkDay } from "./Clicks/LinkDay.aggregate.ts";
import { LinkLedger, LinkLedgerLive } from "./Clicks/LinkLedger.projection.ts";
import { Clicks, ClicksLive } from "./Clicks/Clicks.view.ts";
import { Report, ReportLive } from "./Clicks/Report.query.ts";
import { Issuance } from "./Link/Issuance.decision.ts";
import { PartLinks } from "./Link/PartLinks.aggregate.ts";
import { Redirect } from "./Link/Redirect.view.ts";
import { Link } from "./Link/Link.aggregate.ts";
import { Default, DefaultLive } from "./Settings/Default.view.ts";
import { Settings } from "./Settings/Settings.aggregate.ts";

/**
 * Peal's short links: issued when a post goes out, followed by anyone,
 * counted by day, turned off by staff, and read by the workspace.
 */
export class ShortLinks extends Domain.Model(
  "ShortLinks",
  {
    aggregates: [Link, PartLinks, LinkDay, Settings],
    decisions: [Issuance],
    views: [Redirect, Default, Clicks],
    projections: [LinkLedger],
    queries: [Report],
  },
  { description: "Peal's short links, their counted visits and each workspace's default." },
) {}

/** Who may read each guarded view, the projection and the query. They require the LinkIndex. */
export const ShortLinksHandlers = Layer.mergeAll(
  DefaultLive,
  ClicksLive,
  LinkLedgerLive,
  ReportLive,
);
