import * as Domain from "@alchemy.run/domain";
import { MissingPermission } from "peal-kernel/MissingPermission.rejection";
import { memberWith } from "peal-kernel/Permission";
import { Session } from "peal-kernel/Session.middleware";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ActivityIndex, ActivityRow, parseCursor } from "./ActivityIndex.ts";
import { ActivityLedger } from "./ActivityLedger.projection.ts";
import { activityRetentionDays } from "./ActivityRetention.ts";

/** How many entries a page holds, unless `take` says otherwise, and at most. */
export const defaultActivityPageSize = 30;
export const maxActivityPageSize = 100;

/** `after` is no cursor this list gave. */
export class InvalidCursor extends Domain.Rejection(
  "InvalidCursor",
  {},
  { httpApiStatus: 400, description: "The cursor is not one this list gave. Start again from the first page." },
) {}

/** The caller's workspace's activity, newest first. */
export class ActivityList extends Domain.Query(
  "ActivityList",
  {
    input: {
      /** Only what one member (a user id) or one API key (its id) asked for. */
      actor: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
      /** Only one operation (`links.setDefault`). */
      operation: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
    },
    success: ActivityRow,
    paged: true,
    waitsFor: [ActivityLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidCursor],
  },
  {
    description: `Lists the requests that asked to change something in the caller's workspace, newest first: who asked (a member or an API key), how they authenticated, the operation, the ids its path named, the status answered and, when it was refused or failed, the error's code. \`operation\` keeps one operation, \`actor\` what one member or one key asked for. Requests that only read are not kept, and neither is anything a request carried. An entry is kept ${activityRetentionDays} days. Needs activity:read, which owners hold.`,
  },
) {}

/** A member with activity:read reads their own workspace's log, and no other's. */
export const ActivityListLive = ActivityList.toLayer(
  Effect.gen(function* () {
    const index = yield* ActivityIndex;
    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith("activity:read");
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* new InvalidCursor();
      return yield* index.page(
        actor.workspaceId,
        { actorId: Option.fromUndefinedOr(input.actor), operation: Option.fromUndefinedOr(input.operation) },
        { after, take: page.take },
      );
    });
  }),
  { take: { default: defaultActivityPageSize, max: maxActivityPageSize } },
);
