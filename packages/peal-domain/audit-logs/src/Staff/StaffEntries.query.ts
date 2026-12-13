import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { staffOnly } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { InvalidCursor } from "../List.query.ts";
import { banRetentionYears, staffRetentionDays } from "../Retention.ts";
import { parseStaffCursor, StaffIndex, StaffRow } from "./StaffIndex.ts";
import { StaffLedger } from "./StaffLedger.projection.ts";

/** How many entries a page holds, unless `take` says otherwise, and at most. */
export const defaultStaffPageSize = 30;
export const maxStaffPageSize = 100;

/** The longest filter. */
export const maxStaffFilterLength = 128;

/** The staff's audit log, newest first. */
export class StaffEntries extends Domain.Query(
  "StaffEntries",
  {
    input: {
      /** Only what one staff member did, by their user id. */
      staffId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxStaffFilterLength))),
      /** Only what was done to one thing: a workspace's id, a link's code, a person's user id. */
      targetId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxStaffFilterLength))),
    },
    success: StaffRow,
    paged: true,
    waitsFor: [StaffLedger],
    middleware: [Session],
    rejects: [StaffOnly, InvalidCursor],
  },
  {
    description: `Lists the staff's audit log, newest first: every command the server's staff sent (turning a short link off or on, taking a free tier away or giving it back, settling a credit problem, banning an account or lifting its ban, acting as an account and stopping), who sent it, the reason they gave, what it acted on and how it ended. \`staffId\` keeps what one staff member did, \`targetId\` what was done to one thing. An entry is kept ${staffRetentionDays} days, a ban and its lifting ${banRetentionYears} years. Staff only.`,
  },
) {}

/** The server's staff only. */
export const StaffEntriesLive = StaffEntries.toLayer(
  Effect.gen(function* () {
    const index = yield* StaffIndex;

    return Effect.fn(function* (input, page) {
      yield* staffOnly();
      const after = page.after === undefined ? Option.none() : parseStaffCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* InvalidCursor.make();
      return yield* index.page(
        {
          staffId: Option.fromUndefinedOr(input.staffId),
          targetId: Option.fromUndefinedOr(input.targetId),
        },
        { after, take: page.take },
      );
    });
  }),
  { take: { default: defaultStaffPageSize, max: maxStaffPageSize } },
);
