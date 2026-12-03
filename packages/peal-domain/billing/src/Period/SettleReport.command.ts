import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CalendarMonth } from "./Period.id.ts";

/** The payment provider took the report. */
export class UsageReported extends Domain.Event("UsageReported", {
  identifier: Schema.NonEmptyString,
}) {}

/** The payment provider refused the report for good, with its code: kept for the operator, never sent again. */
export class ReportRefused extends Domain.Event("ReportRefused", {
  identifier: Schema.NonEmptyString,
  code: Schema.String,
}) {}

/** How a report to the payment provider ended. Sent by `UsageReporting`. Never refused. */
export class SettleReport extends Domain.Command(
  "SettleReport",
  {
    input: {
      customerId: WorkspaceId,
      month: CalendarMonth,
      identifier: Schema.NonEmptyString,
      /** Null when the provider took it, else the code it refused it with. */
      refusal: Schema.NullOr(Schema.String),
    },
    events: [UsageReported, ReportRefused],
  },
  { description: "Records how a usage report to the payment provider ended." },
) {}
