import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { ApprovalId } from "../src/Approval/Approval.id.ts";
import { ApprovalExpired } from "../src/Approval/ApprovalExpired.event.ts";
import { ApprovalNotPending } from "../src/Approval/ApprovalNotPending.rejection.ts";
import {
  ApproveChange,
  ChangeApproved,
  DigestMismatch,
} from "../src/Approval/ApproveChange.command.ts";
import type { Change } from "../src/Approval/Change.ts";
import { ChangeRefused, Changes, Unshowable } from "../src/Approval/Changes.external.ts";
import { ChangeConfirmed } from "../src/Approval/ConfirmChange.command.ts";
import { ApprovalPresented } from "../src/Approval/PresentApproval.command.ts";
import { ChangeRejected, RejectChange } from "../src/Approval/RejectChange.command.ts";
import { ApprovalRequested, RequestApproval } from "../src/Approval/RequestApproval.command.ts";
import { ApprovalSettled } from "../src/Approval/SettleApproval.command.ts";
import { ApprovalWithdrawn } from "../src/Approval/WithdrawApproval.command.ts";
import { ConversationNamed } from "../src/Conversation/ConversationNamed.event.ts";
import { MessageId } from "../src/Conversation/Message.id.ts";
import { MessageSent, SendMessage } from "../src/Conversation/SendMessage.command.ts";
import { Sessions } from "../src/Sessions.external.ts";
import {
  alice,
  aliceAgent,
  aliceAs,
  alicePerson,
  as,
  c1,
  conversation,
  morning,
  redelivering,
  started,
  story,
  ws,
} from "./fixtures.ts";

const a1 = ApprovalId.make("call-1");
const post = PostId.make("0195f1a2-0000-7000-8000-0000000000aa");
const change: Change = {
  _tag: "SchedulePost",
  postId: post,
  at: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
};
const summary = "Schedule the post on 2026-12-01 at 10:00 UTC: Our new opening hours.";
const until = DateTime.makeUnsafe("2026-12-01T09:00:00Z");

const show = Story.call(Changes.show, { workspaceId: ws, userId: alice, change });
const told = (message: { readonly made: true } | { readonly made: false; readonly why: string }) =>
  [
    Story.call(Sessions.tell, {
      conversationId: c1,
      as: aliceAs,
      requestId: "approval:call-1",
      message: JSON.stringify({ approval: "call-1", ...message }),
    }),
    Story.succeed(Sessions.tell, {}),
  ] as const;

/** The agent asks, and the person is shown exactly what the change does. */
const asked = [
  Story.clock(morning),
  Story.given(conversation, started),
  as(aliceAgent),
  Story.when(RequestApproval.make({ conversationId: c1, change }), { commandId: "call-1" }),
  Story.then(conversation, ApprovalRequested.make({ approvalId: a1, change })),
  Story.replied({ approvalId: a1 }),
  show,
  Story.succeed(Changes.show, { summary, digest: "digest-1", version: 3 }),
  Story.then(
    conversation,
    ApprovalPresented.make({ approvalId: a1, summary, digest: "digest-1", until }),
  ),
] as const;

const approve = (digest = "digest-1") =>
  ApproveChange.make({ conversationId: c1, approvalId: a1, digest });

/** The approved change still reads as shown, at the post's revision 3: it is made next. */
const confirmed = Story.then(conversation, ChangeConfirmed.make({ approvalId: a1, version: 3 }));
const apply = Story.call(Changes.apply, {
  change,
  actor: alicePerson(),
  digest: "digest-1",
  version: 3,
  commandId: "approval:call-1",
});

describe("a change the agent asks for", () => {
  it.effect(
    "is made as the person who approved it, once it still reads as shown, and the session is told",
    () =>
      story(
        ...asked,
        as(),
        Story.when(approve()),
        Story.then(
          conversation,
          ChangeApproved.make({ approvalId: a1, digest: "digest-1", approvedBy: alicePerson() }),
        ),
        Story.replied({ status: "approved" } as const),
        show,
        Story.succeed(Changes.show, { summary, digest: "digest-1", version: 3 }),
        confirmed,
        apply,
        Story.succeed(Changes.apply, {}),
        Story.then(
          conversation,
          ApprovalSettled.make({ approvalId: a1, outcome: { _tag: "Applied" } }),
        ),
        ...told({ made: true }),
      ),
  );

  it.effect(
    "made, then its run stops before it is recorded: the run again makes it once and the session is told it was made",
    () =>
      redelivering(
        ...asked,
        as(),
        Story.when(approve()),
        Story.then(
          conversation,
          ChangeApproved.make({ approvalId: a1, digest: "digest-1", approvedBy: alicePerson() }),
        ),
        Story.replied({ status: "approved" } as const),
        show,
        Story.succeed(Changes.show, { summary, digest: "digest-1", version: 3 }),
        confirmed,
        apply,
        // The change was made, then the run stopped before it recorded so: it runs again. The post now
        // reads otherwise (it has its time), so the run must not read it again as if nothing was made.
        Story.die(Changes.apply, "the run stopped"),
        apply,
        Story.succeed(Changes.apply, {}),
        Story.then(
          conversation,
          ApprovalSettled.make({ approvalId: a1, outcome: { _tag: "Applied" } }),
        ),
        ...told({ made: true }),
      ),
  );

  it.effect(
    "the agent's session cannot approve what it asked for: only the person, in person",
    () => story(...asked, Story.when(approve()), Story.rejected(PersonRequired.make())),
  );

  it.effect("approving needs the digest of what was shown", () =>
    story(
      ...asked,
      as(),
      Story.when(approve("digest-other")),
      Story.rejected(DigestMismatch.make()),
    ),
  );

  it.effect("is not made when what it acts on changed since it was shown", () =>
    story(
      ...asked,
      as(),
      Story.when(approve()),
      Story.then(
        conversation,
        ChangeApproved.make({ approvalId: a1, digest: "digest-1", approvedBy: alicePerson() }),
      ),
      Story.replied({ status: "approved" } as const),
      show,
      Story.succeed(Changes.show, { summary: "Another text", digest: "digest-2", version: 3 }),
      Story.then(
        conversation,
        ApprovalSettled.make({ approvalId: a1, outcome: { _tag: "Changed" } }),
      ),
      ...told({ made: false, why: "changedSinceShown" }),
    ),
  );

  it.effect("a refusal of the model it reaches is told as it is", () =>
    story(
      ...asked,
      as(),
      Story.when(approve()),
      Story.then(
        conversation,
        ChangeApproved.make({ approvalId: a1, digest: "digest-1", approvedBy: alicePerson() }),
      ),
      Story.replied({ status: "approved" } as const),
      show,
      Story.succeed(Changes.show, { summary, digest: "digest-1", version: 3 }),
      confirmed,
      apply,
      Story.fail(Changes.apply, ChangeRefused.make({ reason: "PlanLimitReached" })),
      Story.then(
        conversation,
        ApprovalSettled.make({
          approvalId: a1,
          outcome: { _tag: "Refused", reason: "PlanLimitReached" },
        }),
      ),
      ...told({ made: false, why: "PlanLimitReached" }),
    ),
  );

  it.effect("the person may refuse it, and nothing is done", () =>
    story(
      ...asked,
      as(),
      Story.when(RejectChange.make({ conversationId: c1, approvalId: a1 })),
      Story.then(conversation, ChangeRejected.make({ approvalId: a1 })),
      Story.replied({ status: "rejected" } as const),
      ...told({ made: false, why: "rejectedByPerson" }),
      Story.when(approve()),
      Story.rejected(ApprovalNotPending.make()),
    ),
  );

  it.effect("expires a day after it was shown, and is then too late to approve", () =>
    story(
      ...asked,
      Story.clock("2026-12-01T09:00:00Z"),
      Story.then(conversation, ApprovalExpired.make({ approvalId: a1, why: "lapsed" })),
      ...told({ made: false, why: "notAnsweredInTime" }),
      as(),
      Story.when(approve()),
      Story.rejected(ApprovalNotPending.make()),
    ),
  );

  it.effect("a new message expires it, and the session is told it was not made", () =>
    story(
      ...asked,
      as(),
      Story.when(
        SendMessage.make({
          conversationId: c1,
          workspaceId: ws,
          userId: alice,
          messageId: MessageId.make("message-2"),
          text: "Actually, wait",
          skillIds: [],
          files: [],
        }),
      ),
      Story.then(
        conversation,
        MessageSent.make({
          messageId: MessageId.make("message-2"),
          text: "Actually, wait",
          skills: [],
          files: [],
        }),
        ConversationNamed.make({ title: "Actually, wait", named: false }),
        ApprovalExpired.make({ approvalId: a1, why: "newMessage" }),
      ),
      Story.replied({ title: "Actually, wait", starred: false, messages: 1 } as const),
      // The message and the report reach the session from two policies, in either order.
      Story.call("message", Sessions.tell, {
        conversationId: c1,
        as: aliceAs,
        requestId: "message-2",
        message: JSON.stringify({ text: "Actually, wait", skills: [], otherSkills: [], files: [] }),
      }),
      Story.call("report", Sessions.tell, {
        conversationId: c1,
        as: aliceAs,
        requestId: "approval:call-1",
        message: JSON.stringify({ approval: "call-1", made: false, why: "personWroteAgain" }),
      }),
      Story.succeed("message", Sessions.tell, {}),
      Story.succeed("report", Sessions.tell, {}),
    ),
  );

  it.effect("one that cannot be shown whole is never asked", () =>
    story(
      Story.clock(morning),
      Story.given(conversation, started),
      as(aliceAgent),
      Story.when(RequestApproval.make({ conversationId: c1, change }), { commandId: "call-1" }),
      Story.then(conversation, ApprovalRequested.make({ approvalId: a1, change })),
      Story.replied({ approvalId: a1 }),
      show,
      Story.fail(Changes.show, Unshowable.make({ reason: "postNotFound" })),
      Story.then(conversation, ApprovalWithdrawn.make({ approvalId: a1, reason: "postNotFound" })),
      ...told({ made: false, why: "postNotFound" }),
    ),
  );
});
