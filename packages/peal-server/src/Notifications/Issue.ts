import type * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { InternalApi as NotificationsInternalApi } from "peal-domain-notifications/InternalApi.api";
import { type Audience, nobodyNamed } from "peal-domain-notifications/Notice/Audience";
import type { Kind } from "peal-domain-notifications/Notice/Kind";
import { NoticeId } from "peal-domain-notifications/Notice/Notice.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { emitProductEvents, eventForNotice } from "../ProductAnalytics/DomainEvents.ts";

/** A notice another model asks for: its id made from the fact, the kind, who besides the kind's own readers. */
export interface Asking {
  /** `<model>:<fact>:<ids>`: asked twice, the notice is told once. */
  readonly noticeId: string;
  readonly workspaceId: WorkspaceId;
  readonly kind: Kind;
  readonly audience?: Audience;
}

/**
 * The notifications model's `IssueNotice` for another model's fact, with
 * the notice id as the command id: asked twice, it is told once.
 */
export const issueNotice = Effect.fn("Notifications.issueNotice")(function* (asking: Asking) {
  const notifications = yield* NotificationsInternalApi.Client;
  const noticeId = NoticeId.make(asking.noticeId);
  yield* notifications
    .IssueNotice(
      {
        noticeId,
        workspaceId: asking.workspaceId,
        kind: asking.kind,
        audience: asking.audience ?? nobodyNamed,
      },
      { commandId: noticeId },
    )
    .pipe(Effect.orDie);
  const productEvent = eventForNotice({
    noticeId,
    workspaceId: asking.workspaceId,
    kind: asking.kind,
  });
  if (Option.isSome(productEvent)) {
    yield* emitProductEvents([productEvent.value]);
  }
});

/** What `issueNotice` needs: the notifications model's internal client. */
export type Issuing =
  | Domain.Api.ClientKey<"notifications-internal">
  | typeof NotificationsInternalApi.Client.Identifier;
