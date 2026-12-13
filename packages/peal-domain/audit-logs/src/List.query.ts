import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { EntryIndex, EntryRow, parseCursor } from "./EntryIndex.ts";
import { EntryLedger } from "./EntryLedger.projection.ts";
import { retentionDays } from "./Retention.ts";

/** How many audit logs a page holds, unless `take` says otherwise, and at most. */
export const defaultPageSize = 30;
export const maxPageSize = 100;

/** The longest `actor` and `action` filters. */
export const maxActorFilterLength = 128;
export const maxActionFilterLength = 200;

/** `after` is no cursor this list gave. */
export class InvalidCursor extends Domain.Rejection(
  "InvalidCursor",
  {},
  {
    httpApiStatus: 400,
    description: "The cursor is not one this list gave. Start again from the first page.",
  },
) {}

/** The caller's workspace's audit logs, newest first. */
export class List extends Domain.Query(
  "List",
  {
    input: {
      /** Only what one member (a user id) or one API key (its id) asked for. */
      actor: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxActorFilterLength))),
      /** Only one action (`shortLinks.chooseDefault`). */
      action: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxActionFilterLength))),
    },
    success: EntryRow,
    paged: true,
    waitsFor: [EntryLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidCursor],
  },
  {
    description: `Lists the caller's workspace's audit logs, newest first: every command a member sent through the public API, the command line or MCP, who sent it, through which surface, the action (\`<domain>.<command>\`, \`shortLinks.chooseDefault\`), what it acted on, and how it ended (\`success\`, or \`failure\` with the rejection's tag as its \`reason\`). \`action\` keeps one action, \`actor\` what one member or one key did. Reads are not kept, and neither is anything a command carried. An audit log is kept ${retentionDays} days. Needs audit-logs:read, which owners hold.`,
  },
) {}

/** A member with audit-logs:read reads their own workspace's log, and no other's. */
export const ListLive = List.toLayer(
  Effect.gen(function* () {
    const index = yield* EntryIndex;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith("audit-logs:read");
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* InvalidCursor.make();
      return yield* index.page(
        actor.workspaceId,
        {
          actorId: Option.fromUndefinedOr(input.actor),
          action: Option.fromUndefinedOr(input.action),
        },
        { after, take: page.take },
      );
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
