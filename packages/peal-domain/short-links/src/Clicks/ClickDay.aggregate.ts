import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ClickDayId, clickDayId } from "./ClickDay.id.ts";
import { RecordClick, LinkClicked } from "./RecordClick.command.ts";

/**
 * How many clicks one short link had on one UTC day: a book per
 * period, so no instance grows past a day, and a day past retention can go
 * whole.
 */
export class ClickDay extends Domain.Aggregate(
  "ClickDay",
  {
    id: ClickDayId,
    state: Schema.Struct({ clicks: Schema.Int }),
    initial: { clicks: 0 },
    commands: [RecordClick],
    keyOf: (command) => clickDayId(command.code, command.day),
    decide: {
      RecordClick: (s) => [LinkClicked.make({ dayClicks: s.clicks + 1 })],
    },
    evolve: {
      LinkClicked: (_, e) => ({ clicks: e.dayClicks }),
    },
    invariants: {
      NeverNegative: (s) => s.clicks >= 0,
    },
  },
  { description: "How many clicks one short link had on one UTC day." },
) {}
