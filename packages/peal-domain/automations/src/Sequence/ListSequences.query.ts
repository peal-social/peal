import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { defaultPageSize, maxPageSize } from "../Page.ts";
import { readAutomations } from "../Permissions.ts";
import { SequenceLedger } from "./SequenceLedger.projection.ts";
import { SequenceRow, SequenceStore } from "./SequenceStore.ts";

/** Lists drip sequences in the caller's workspace, newest first. */
export class ListSequences extends Domain.Query(
  "ListSequences",
  {
    input: {
      status: Schema.optionalKey(Schema.Literals(["draft", "active", "paused"])),
    },
    success: SequenceRow,
    paged: true,
    waitsFor: [SequenceLedger],
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "Lists drip sequences in the caller's workspace, newest first. Needs automations:read.",
  },
) {}

export const ListSequencesLive = ListSequences.toLayer(
  Effect.gen(function* () {
    const store = yield* SequenceStore;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith(readAutomations);
      return yield* store.pageSequences({
        workspaceId: actor.workspaceId,
        status: Option.fromUndefinedOr(input.status),
        after: Option.fromUndefinedOr(page.after),
        take: page.take,
      });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
