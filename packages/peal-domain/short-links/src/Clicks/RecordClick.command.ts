import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ShortCode } from "../Link/Link.id.ts";
import { CalendarDay } from "peal-domain-shared/CalendarDay";

/** The link was clicked on its day; `dayClicks` is the day's count with this click. */
export class LinkClicked extends Domain.Event("LinkClicked", { dayClicks: Schema.Int }) {}

/** Record one click of a short link on a UTC day. Never refused. */
export class RecordClick extends Domain.Command(
  "RecordClick",
  {
    input: { code: ShortCode, day: CalendarDay },
    events: [LinkClicked],
  },
  {
    description:
      "Records one click of a short link on a UTC day. The redirect sends it only for a visit that counts as a click; it is never refused.",
  },
) {}
