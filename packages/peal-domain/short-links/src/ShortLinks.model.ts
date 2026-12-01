import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { ClickDay } from "./Clicks/ClickDay.aggregate.ts";
import { LinkLedger, LinkLedgerLive } from "./Clicks/LinkLedger.projection.ts";
import { Clicks, ClicksLive } from "./Clicks/Clicks.view.ts";
import { List, ListLive } from "./Clicks/List.query.ts";
import { Creation } from "./Link/Creation.decision.ts";
import { PartLinks } from "./Link/PartLinks.aggregate.ts";
import { Oversight, OversightLive } from "./Link/Oversight.view.ts";
import { Redirect } from "./Link/Redirect.view.ts";
import { Link } from "./Link/Link.aggregate.ts";
import { Default, DefaultLive } from "./Settings/Default.view.ts";
import { Settings } from "./Settings/Settings.aggregate.ts";
import { Setting } from "./Settings/Setting.view.ts";

/**
 * Peal's short links: created when a post goes out, followed by anyone,
 * counted by day, turned off by staff, and read by the workspace.
 */
export class ShortLinks extends Domain.Model(
  "ShortLinks",
  {
    aggregates: [Link, PartLinks, ClickDay, Settings],
    decisions: [Creation],
    views: [Redirect, Oversight, Default, Setting, Clicks],
    projections: [LinkLedger],
    queries: [List],
  },
  { description: "Peal's short links, their clicks and each workspace's default." },
) {}

/** Who may read each guarded view, the projection and the query. They require the LinkIndex. */
export const ShortLinksHandlers = Layer.mergeAll(
  DefaultLive,
  ClicksLive,
  OversightLive,
  LinkLedgerLive,
  ListLive,
);
