import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { defaultPageSize, maxPageSize } from "../Page.ts";
import { readAutomations } from "../Permissions.ts";
import { EnrollmentStatus } from "./Enrollment.commands.ts";
import { SequenceId } from "./Sequence.id.ts";
import { EnrollmentLedger } from "./SequenceLedger.projection.ts";
import { EnrollmentRow, SequenceStore } from "./SequenceStore.ts";

/** Lists contact enrollments for one drip sequence, newest first. */
export class ListEnrollments extends Domain.Query(
  "ListEnrollments",
  {
    input: {
      sequenceId: SequenceId,
      status: Schema.optionalKey(EnrollmentStatus),
    },
    success: EnrollmentRow,
    paged: true,
    waitsFor: [EnrollmentLedger],
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "Lists contact enrollments for one drip sequence, newest first. Needs automations:read.",
  },
) {}

export const ListEnrollmentsLive = ListEnrollments.toLayer(
  Effect.gen(function* () {
    const store = yield* SequenceStore;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith(readAutomations);
      return yield* store.pageEnrollments({
        workspaceId: actor.workspaceId,
        sequenceId: input.sequenceId,
        status: Option.fromUndefinedOr(input.status),
        after: Option.fromUndefinedOr(page.after),
        take: page.take,
      });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
