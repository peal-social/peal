import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { ApprovalId } from "peal-domain-agent/Approval/Approval.id";
import type { Approval } from "peal-domain-agent/Approval/Change";
import { ConversationId } from "peal-domain-agent/Conversation/Conversation.id";
import type { DetailsState } from "peal-domain-agent/Conversation/Details.view";
import { MessageId } from "peal-domain-agent/Conversation/Message.id";
import { PostId } from "peal-domain-shared/Post.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { App } from "../src/App.ts";
import { OfflineAuthCommandsLayer, VerifySessionCommand } from "../src/auth/commands.ts";
import { AppRoute } from "../src/routes.ts";
import { OfflineConnectCommandsLayer } from "../src/sync/connect.ts";
import { makeWorkspaceRestCommandsLayer } from "../src/sync/rest.ts";
import { makeTestWorkspaceDomainsLayer } from "../src/sync/workspace-layers.ts";

const wsId = Schema.decodeSync(WorkspaceId)("ws-agent");
const userId = Schema.decodeSync(UserId)("user-agent");

const studio: Belonging = {
  workspaceId: wsId,
  name: "North Studio",
  slug: Schema.decodeSync(Slug)("studio"),
  role: "owner",
  twoStepRequired: false,
};

const requestUrlOf = (input: Parameters<typeof fetch>[0]): string => {
  if (Schema.is(Schema.String)(input)) return input;
  if (input instanceof URL) return input.href;
  return input.url;
};

const makeSignedInAuthLayer = () =>
  Layer.mergeAll(
    OfflineAuthCommandsLayer,
    OfflineConnectCommandsLayer,
    VerifySessionCommand.toLayer(() =>
      Effect.succeed({
        _tag: "Authenticated" as const,
        user: {
          id: userId,
          email: "alex@example.com",
          name: "Alex",
          image: null,
          impersonatedBy: null,
        },
      }),
    ),
  );

describe("AgentScreen live workflows", () => {
  it.effect(
    "retries SendMessage without duplicating StartConversation, polls across initial 404 NothingWritten and turn-2 follow-up, and supports Approve, Reject, Star, Rename, and Delete",
    () =>
      Effect.gen(function* () {
        const when = DateTime.makeUnsafe("2026-12-12T10:00:00Z");
        const approveId = ApprovalId.make("apr-1");
        const rejectId = ApprovalId.make("apr-2");
        let startCalls = 0;
        let sendCalls = 0;
        let transcriptCalls = 0;
        let approvedDigest: string | null = null;
        let rejectedApprovalId: string | null = null;
        let starredValue: boolean | null = null;
        let renamedTitle: string | null = null;
        let deletedConvId: string | null = null;
        let activeConvId: ConversationId | null = null;

        let listed: Array<{
          readonly conversationId: ConversationId;
          readonly title: string | null;
          readonly starred: boolean;
          readonly lastMessageAt: DateTime.Utc;
        }> = [];

        let detailsState: DetailsState = {
          workspaceId: wsId,
          userId,
          title: "Launch planning",
          starred: false,
          messages: [],
          approvals: {},
        };

        const transcriptUrls: Array<string> = [];
        const fetchImpl: typeof fetch = async (input) => {
          const url = requestUrlOf(input);
          transcriptUrls.push(url);
          transcriptCalls += 1;

          // 1st transcript read on newly started chat returns 404 NothingWritten -> must keep polling!
          if (transcriptCalls === 1) {
            return new Response(JSON.stringify({ _tag: "NothingWritten" }), {
              status: 404,
              headers: { "content-type": "application/json" },
            });
          }
          // 2nd poll delivers Turn 1 reply (no `next` on last page -> cursor advances via maxSeq=2)
          if (transcriptCalls === 2) {
            return new Response(
              JSON.stringify({
                status: "idle",
                messages: [
                  { role: "person", seq: 1 },
                  { role: "agent", text: "I prepared a schedule proposal for Friday.", seq: 2 },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          // 3rd fetch immediately after Turn 2 send returns idle/empty before agent starts -> must stay awaiting!
          if (transcriptCalls === 3) {
            return new Response(JSON.stringify({ status: "idle", messages: [] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          // 4th poll delivers Turn 2 agent reply (seq=4 > replyAfterSeq=2) -> settles awaitingReply!
          return new Response(
            JSON.stringify({
              status: "idle",
              messages: [
                { role: "person", seq: 3 },
                { role: "agent", text: "Updated copy for Monday too.", seq: 4 },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        };

        const domains = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
          },
          agentClient: {
            History: {
              snapshot: () => Effect.succeed({ state: { listed }, cursor: listed.length }),
              watch: () => Stream.never,
            },
            Details: {
              snapshot: () =>
                Effect.succeed({ state: detailsState, cursor: detailsState.messages.length }),
              watch: () => Stream.never,
            },
            StartConversation: (input: { readonly conversationId: ConversationId }) => {
              startCalls += 1;
              activeConvId = input.conversationId;
              return Effect.succeed({
                commandId: `cmd-start-${startCalls}`,
                reply: { conversationId: input.conversationId, title: null, starred: false },
                receipt: { stream: `Conversation/${input.conversationId}`, version: 1 },
                commits: [{ stream: `Conversation/${input.conversationId}`, version: 1 }],
              });
            },
            SendMessage: (input: {
              readonly conversationId: ConversationId;
              readonly messageId: MessageId;
              readonly text: string;
            }) => {
              sendCalls += 1;
              if (sendCalls === 1) {
                return Effect.fail({ _tag: "TemporaryOutage" as const });
              }
              const approveItem: Approval = {
                change: {
                  _tag: "SchedulePost",
                  postId: Schema.decodeSync(PostId)("post-friday-1"),
                  at: when,
                },
                status: "asked",
                summary: "Schedule Friday launch thread at 10:00 UTC",
                digest: "sha256-digest-friday",
                until: DateTime.makeUnsafe("2099-01-01T00:00:00Z"),
                outcome: null,
              };
              const rejectItem: Approval = {
                change: {
                  _tag: "UnschedulePost",
                  postId: Schema.decodeSync(PostId)("post-old-2"),
                },
                status: "asked",
                summary: "Unschedule teaser post",
                digest: "sha256-digest-old",
                until: DateTime.makeUnsafe("2099-01-01T00:00:00Z"),
                outcome: null,
              };
              listed = [
                {
                  conversationId: input.conversationId,
                  title: "Launch planning",
                  starred: false,
                  lastMessageAt: when,
                },
              ];
              detailsState = {
                ...detailsState,
                messages: [
                  ...detailsState.messages,
                  {
                    messageId: input.messageId,
                    text: input.text,
                    skills: [],
                    files: [],
                    at: when,
                  },
                ],
                approvals:
                  sendCalls === 2
                    ? { [approveId]: approveItem, [rejectId]: rejectItem }
                    : detailsState.approvals,
              };
              return Effect.succeed({
                commandId: `cmd-send-${sendCalls}`,
                reply: {
                  conversationId: input.conversationId,
                  title: "Launch planning",
                  starred: false,
                },
                receipt: { stream: `Conversation/${input.conversationId}`, version: sendCalls + 1 },
                commits: [
                  { stream: `Conversation/${input.conversationId}`, version: sendCalls + 1 },
                ],
              });
            },
            ApproveChange: (input: {
              readonly conversationId: ConversationId;
              readonly approvalId: ApprovalId;
              readonly digest: string;
            }) => {
              approvedDigest = input.digest;
              const existing = detailsState.approvals[input.approvalId];
              if (existing !== undefined) {
                detailsState = {
                  ...detailsState,
                  approvals: {
                    ...detailsState.approvals,
                    [input.approvalId]: { ...existing, status: "approved" },
                  },
                };
              }
              return Effect.succeed({
                commandId: "cmd-approve",
                reply: { status: "approved" },
                receipt: { stream: `Conversation/${input.conversationId}`, version: 10 },
                commits: [{ stream: `Conversation/${input.conversationId}`, version: 10 }],
              });
            },
            RejectChange: (input: {
              readonly conversationId: ConversationId;
              readonly approvalId: ApprovalId;
            }) => {
              rejectedApprovalId = input.approvalId;
              const existing = detailsState.approvals[input.approvalId];
              if (existing !== undefined) {
                detailsState = {
                  ...detailsState,
                  approvals: {
                    ...detailsState.approvals,
                    [input.approvalId]: { ...existing, status: "rejected" },
                  },
                };
              }
              return Effect.succeed({
                commandId: "cmd-reject",
                reply: { status: "rejected" },
                receipt: { stream: `Conversation/${input.conversationId}`, version: 11 },
                commits: [{ stream: `Conversation/${input.conversationId}`, version: 11 }],
              });
            },
            StarConversation: (input: {
              readonly conversationId: ConversationId;
              readonly starred: boolean;
            }) => {
              starredValue = input.starred;
              detailsState = { ...detailsState, starred: input.starred };
              return Effect.succeed({
                commandId: "cmd-star",
                reply: { starred: input.starred },
                receipt: { stream: `Conversation/${input.conversationId}`, version: 12 },
                commits: [{ stream: `Conversation/${input.conversationId}`, version: 12 }],
              });
            },
            RenameConversation: (input: {
              readonly conversationId: ConversationId;
              readonly title: string;
            }) => {
              renamedTitle = input.title;
              detailsState = { ...detailsState, title: input.title };
              return Effect.succeed({
                commandId: "cmd-rename",
                reply: { title: input.title },
                receipt: { stream: `Conversation/${input.conversationId}`, version: 13 },
                commits: [{ stream: `Conversation/${input.conversationId}`, version: 13 }],
              });
            },
            DeleteConversation: (input: { readonly conversationId: ConversationId }) => {
              deletedConvId = input.conversationId;
              listed = listed.filter((c) => c.conversationId !== input.conversationId);
              return Effect.succeed({
                commandId: "cmd-delete",
                reply: undefined,
                receipt: { stream: `Conversation/${input.conversationId}`, version: 14 },
                commits: [{ stream: `Conversation/${input.conversationId}`, version: 14 }],
              });
            },
          },
          restCommandsLayer: makeWorkspaceRestCommandsLayer({ fetchImpl }),
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play.expect(HtmlLocator.role("heading", { name: "Agent" })).toHaveCount(1);

          yield* play.type(
            HtmlLocator.label("Message the agent"),
            "Draft and schedule Friday's launch thread",
          );
          // 1st submit fails SendMessage -> keeps draft and does NOT duplicate StartConversation on retry
          yield* play.click(HtmlLocator.role("button", { name: "Send" }));
          yield* play.expect(HtmlLocator.role("alert")).toHaveCount(1);
          expect(startCalls).toBe(1);
          expect(sendCalls).toBe(1);

          // Retry reuses startedConversationId; initial 404 NothingWritten keeps "Agent is thinking…" active
          yield* play.click(HtmlLocator.role("button", { name: "Send" }));
          expect(startCalls).toBe(1);
          expect(sendCalls).toBe(2);
          expect(activeConvId).not.toBeNull();
          yield* play.expect(Locator.text("Agent is thinking…")).toHaveCount(1);

          // Next 1500ms poll tick fetches Turn 1 agent reply cleanly
          yield* TestClock.adjust("1500 millis");
          yield* play
            .expect(Locator.text("I prepared a schedule proposal for Friday."))
            .toHaveCount(1);
          yield* play.expect(Locator.text("Agent is thinking…")).toHaveCount(0);

          // Turn 2 follow-up: immediate fetch returns idle/empty, must STILL stay awaiting until seq > 2 arrives!
          yield* play.type(HtmlLocator.label("Message the agent"), "Also prepare Monday's update");
          yield* play.click(HtmlLocator.role("button", { name: "Send" }));
          expect(transcriptUrls[2]).toContain("?after=2");
          yield* play.expect(Locator.text("Agent is thinking…")).toHaveCount(1);

          yield* TestClock.adjust("1500 millis");
          yield* play.expect(Locator.text("Updated copy for Monday too.")).toHaveCount(1);
          yield* play.expect(Locator.text("Agent is thinking…")).toHaveCount(0);

          const firstOf = (locator: ReturnType<typeof HtmlLocator.role>) =>
            Locator.make("first match", (root) => Locator.all(root, locator).slice(0, 1));

          // Approve 1st proposal & Reject 2nd proposal
          yield* play.click(firstOf(HtmlLocator.role("button", { name: "Approve" })));
          expect(approvedDigest).toBe("sha256-digest-friday");
          yield* play.expect(Locator.text("Approved")).toHaveCount(1);

          yield* play.click(firstOf(HtmlLocator.role("button", { name: "Reject" })));
          expect(rejectedApprovalId).toBe(rejectId);
          yield* play.expect(Locator.text("Rejected")).toHaveCount(1);

          // Star, Rename, and 2-step Delete conversation
          yield* play.click(HtmlLocator.role("button", { name: "Star conversation" }));
          expect(starredValue).toBe(true);

          yield* play.click(HtmlLocator.role("button", { name: "Rename" }));
          yield* play.type(HtmlLocator.role("textbox", { name: "Rename" }), "Q4 Launch Plan");
          yield* play.click(HtmlLocator.role("button", { name: "Save" }));
          expect(renamedTitle).toBe("Q4 Launch Plan");

          yield* play.click(HtmlLocator.role("button", { name: "Delete conversation" }));
          yield* play.click(HtmlLocator.role("button", { name: "Confirm delete" }));
          expect(deletedConvId).toBe(activeConvId);
          yield* play.expect(Locator.text("Ask the workspace agent")).toHaveCount(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/agent" }),
            makeSignedInAuthLayer(),
            domains,
          ]),
        );
      }),
  );

  it.effect(
    "bounds transcript polling when the server keeps returning 200 idle/empty after a message",
    () =>
      Effect.gen(function* () {
        let pollCalls = 0;

        const fetchImpl: typeof fetch = async () => {
          pollCalls += 1;
          return new Response(JSON.stringify({ status: "idle", messages: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        };

        const domains = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
          },
          agentClient: {
            History: {
              snapshot: () => Effect.succeed({ state: { listed: [] }, cursor: 0 }),
              watch: () => Stream.never,
            },
            Details: {
              snapshot: () =>
                Effect.succeed({
                  state: {
                    workspaceId: wsId,
                    userId,
                    title: "Idle turn test",
                    starred: false,
                    messages: [],
                    approvals: {},
                  },
                  cursor: 1,
                }),
              watch: () => Stream.never,
            },
            StartConversation: (input: { readonly conversationId: ConversationId }) =>
              Effect.succeed({
                commandId: "cmd-start-idle",
                reply: { conversationId: input.conversationId, title: null, starred: false },
                receipt: { stream: `Conversation/${input.conversationId}`, version: 1 },
                commits: [{ stream: `Conversation/${input.conversationId}`, version: 1 }],
              }),
            SendMessage: (input: { readonly conversationId: ConversationId }) =>
              Effect.succeed({
                commandId: "cmd-send-idle",
                reply: {
                  conversationId: input.conversationId,
                  title: "Idle turn test",
                  starred: false,
                },
                receipt: { stream: `Conversation/${input.conversationId}`, version: 2 },
                commits: [{ stream: `Conversation/${input.conversationId}`, version: 2 }],
              }),
          },
          restCommandsLayer: makeWorkspaceRestCommandsLayer({ fetchImpl }),
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play.type(HtmlLocator.label("Message the agent"), "Run silently");
          yield* play.click(HtmlLocator.role("button", { name: "Send" }));
          yield* play.expect(Locator.text("Agent is thinking…")).toHaveCount(1);

          // Advance past the 10-retry cap; polling must settle and stop issuing requests
          for (let i = 0; i < 12; i += 1) {
            yield* TestClock.adjust("1500 millis");
          }
          yield* play.expect(Locator.text("Agent is thinking…")).toHaveCount(0);
          const callsAfterCap = pollCalls;
          expect(callsAfterCap).toBe(10);

          // Additional ticks emit zero extra polls
          yield* TestClock.adjust("4500 millis");
          expect(pollCalls).toBe(callsAfterCap);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/agent" }),
            makeSignedInAuthLayer(),
            domains,
          ]),
        );
      }),
  );
});
