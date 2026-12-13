import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { defaultPageSize, maxPageSize } from "../Page.ts";
import { readAutomations } from "../Permissions.ts";
import { AutomationKind } from "../RuleSpec.ts";
import { AutomationIndex, AutomationRow } from "./AutomationIndex.ts";
import { AutomationLedger } from "./AutomationLedger.projection.ts";

/** Lists automations in the caller's workspace, filterable by `kind` and `status`. */
export class ListAutomations extends Domain.Query(
  "ListAutomations",
  {
    input: {
      kind: Schema.optionalKey(AutomationKind),
      status: Schema.optionalKey(Schema.Literals(["draft", "active", "paused"])),
    },
    success: AutomationRow,
    paged: true,
    waitsFor: [AutomationLedger],
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "Lists the caller's workspace's automations (events, schedules, sequences, workflows, and ad rules), newest first. Needs automations:read.",
  },
) {}

/** Member-scoped handler for `ListAutomations`. */
export const ListAutomationsLive = ListAutomations.toLayer(
  Effect.gen(function* () {
    const index = yield* AutomationIndex;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith(readAutomations);
      return yield* index.page({
        workspaceId: actor.workspaceId,
        kind: Option.fromUndefinedOr(input.kind),
        status: Option.fromUndefinedOr(input.status),
        after: Option.fromUndefinedOr(page.after),
        take: page.take,
      });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
