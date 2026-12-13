import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Members } from "../Systems/Members.external.ts";
import { Addressing } from "./Addressing.decision.ts";
import { AddressNotice } from "./AddressNotice.command.ts";
import {
  actorPermissionOf,
  awaitsReconnect,
  readerPermissionOf,
  reconnectPermission,
} from "./Audience.ts";
import { NoticeIssued } from "./IssueNotice.command.ts";
import { Notice } from "./Notice.aggregate.ts";

/**
 * Whenever a notice is asked for, ask the members' directory who may read
 * what it is about, who may act on it, and, for a post that awaits a
 * reconnection, who may reconnect its social account; then address the notice.
 * The command id names the notice, so a policy run twice addresses once.
 */
export class Recipients extends Domain.Policy(
  "Recipients",
  { from: Notice, on: [NoticeIssued] },
  { description: "Asks who may read and act on a notice, then settles who it is for." },
) {}

export const RecipientsLive = Recipients.toLayer(
  Effect.gen(function* () {
    const members = yield* Members;
    const addressing = yield* Addressing;

    return Effect.fn(function* ({ source, event }) {
      const read = readerPermissionOf(event.kind);
      const act = actorPermissionOf(event.kind);
      const reconnect = awaitsReconnect(event.kind) ? [reconnectPermission] : [];
      const { members: found } = yield* members.list({
        workspaceId: event.workspaceId,
        permissions: [...new Set([read, act, ...reconnect])],
      });
      yield* addressing.send(
        AddressNotice.make({
          noticeId: source.id,
          members: found
            .filter((member) => member.permissions.includes(read))
            .map((member) => ({
              userId: member.userId,
              mayAct: member.permissions.includes(act),
              mayReconnect: member.permissions.includes(reconnectPermission),
            })),
        }),
        { commandId: `address:${source.id}` },
      );
    });
  }),
);
