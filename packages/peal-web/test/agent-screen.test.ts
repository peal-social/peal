import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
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
    "starts a conversation without duplicating on SendMessage retry, interleaves transcript replies, and approves a proposed change",
    () =>
      Effect.gen(function* () {
        const when = DateTime.makeUnsafe("2026-12-12T10:00:00Z");
        const approvalId = ApprovalId.make("apr-1");
        let startCalls = 0;
        let sendCalls = 0;
        let approvedDigest: string | null = null;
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
          const url =
            typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
          transcriptUrls.push(url);
          return new Response(
            JSON.stringify({
              status: "idle",
              messages: [
                { role: "person", seq: 1 },
                { role: "agent", text: "I prepared a schedule proposal for Friday.", seq: 2 },
              ],
              next: 2,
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
              const approval: Approval = {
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
                approvals: { [approvalId]: approval },
              };
              return Effect.succeed({
                commandId: `cmd-send-${sendCalls}`,
                reply: {
                  conversationId: input.conversationId,
                  title: "Launch planning",
                  starred: false,
                },
                receipt: { stream: `Conversation/${input.conversationId}`, version: 2 },
                commits: [{ stream: `Conversation/${input.conversationId}`, version: 2 }],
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
                receipt: { stream: `Conversation/${input.conversationId}`, version: 3 },
                commits: [{ stream: `Conversation/${input.conversationId}`, version: 3 }],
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
          // First submit fails SendMessage -> keeps draft and does NOT duplicate StartConversation on retry
          yield* play.click(HtmlLocator.role("button", { name: "Send" }));
          yield* play.expect(HtmlLocator.role("alert")).toHaveCount(1);
          expect(startCalls).toBe(1);
          expect(sendCalls).toBe(1);

          // Retry reuses startedConversationId
          yield* play.click(HtmlLocator.role("button", { name: "Send" }));
          expect(startCalls).toBe(1);
          expect(sendCalls).toBe(2);
          expect(activeConvId).not.toBeNull();

          // Interleaved user prompt + agent reply + approval card render
          yield* play
            .expect(Locator.text("Draft and schedule Friday's launch thread"))
            .toHaveCount(1);
          yield* play
            .expect(Locator.text("I prepared a schedule proposal for Friday."))
            .toHaveCount(1);
          yield* play
            .expect(Locator.text("Schedule Friday launch thread at 10:00 UTC"))
            .toHaveCount(1);
          expect(transcriptUrls.some((url) => url.includes("/api/agent/conversations/"))).toBe(
            true,
          );

          // Approving sends exact digest
          yield* play.click(HtmlLocator.role("button", { name: "Approve" }));
          expect(approvedDigest).toBe("sha256-digest-friday");
          yield* play.expect(Locator.text("Approved")).toHaveCount(1);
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
