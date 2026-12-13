import { Memory } from "@alchemy.run/better-auth/Memory";
// The agent end to end, through its Api and the server's own routes: a
// person writes, the agent's session (the real `Agent` process on the Pi
// harness, its model scripted) drafts a post and asks to schedule it, the
// person approves in person, and the post is scheduled as them. The same
// with the person's permission removed before they answer, and a session
// asked for what its prose does not mention. Synthetic ids and text only.
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { AiError, LanguageModel, type Prompt } from "effect/ai";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { MemoryHarness } from "peal-ai/Harness";
import { Writer, writerOptions } from "peal-ai/Models";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { ApprovalId } from "peal-domain-agent/Approval/Approval.id";
import { ConversationId } from "peal-domain-agent/Conversation/Conversation.id";
import { MessageId } from "peal-domain-agent/Conversation/Message.id";
import { MemberApi as AgentApi } from "peal-domain-agent/MemberApi.api";
import { InternalApi as AssistantInternalApi } from "peal-domain-assistant/InternalApi.api";
import { dayId } from "peal-domain-assistant/Request/Day.id";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { member } from "peal-domain-shared/Actor";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { RoundsLive, ServerWriter } from "../src/Assistant/Rounds.ts";
import { ServerModels } from "../src/Assistant/ServerModels.ts";
import { suggestAs } from "../src/Assistant/Suggestions.ts";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { MemoryStores, hostPeal } from "../src/PealLive.ts";
import { browser, join, openWorkspace, secretOf } from "./accounts.ts";
import { ports } from "./support.ts";

/** Every tool name the scripted model was offered, round by round: what a session may call. */
const Offered = Ref.makeUnsafe<ReadonlyArray<ReadonlyArray<string>>>([]);

/** What the model read last, round by round: the tools' answers. */
const Read = Ref.makeUnsafe<ReadonlyArray<string>>([]);

/** The social account the scripted model writes its drafts for, set once the test connected one. */
const Target = Ref.makeUnsafe<string>("");

/** Where the post in a letter goes: the time the agent asks for. */
const at = "2030-01-15T09:00:00.000Z";

const Letter = Schema.fromJsonString(
  Schema.Struct({
    conversationId: Schema.optionalKey(Schema.String),
    requestId: Schema.optionalKey(Schema.String),
    workspaceId: Schema.optionalKey(Schema.String),
    text: Schema.optionalKey(Schema.String),
    draft: Schema.optionalKey(Schema.String),
    tone: Schema.optionalKey(Schema.String),
  }),
);

const textOf = (message: Prompt.Message): string =>
  message.role === "user" || message.role === "assistant"
    ? message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("")
    : "";

/**
 * A model that plays the agent: from the conversation it reads, it writes a
 * draft, then asks to schedule it, then says so; asked for "forbidden", it
 * calls a tool its prose does not mention. It keeps the tools it is offered.
 */
const ScriptedWriter = Layer.effect(
  ServerWriter,
  Effect.asSome(
    LanguageModel.make({
      generateText: () =>
        Effect.fail(
          AiError.make({
            module: "Test",
            method: "generateText",
            reason: AiError.UnknownError.make({}),
          }),
        ),
      streamText: (options) =>
        Stream.unwrap(
          Effect.gen(function* () {
            yield* Ref.update(Offered, (all) => [...all, options.tools.map((tool) => tool.name)]);
            const messages = options.prompt.content;
            const first = messages.find((message) => message.role === "user");
            const letter = Option.getOrThrow(
              Schema.decodeOption(Letter)(first === undefined ? "" : textOf(first)),
            );
            const last = JSON.stringify(messages.at(-1) ?? {});
            yield* Ref.update(Read, (all) => [...all, last]);
            const id = `call-${messages.length}`;
            const finish = {
              type: "finish",
              reason: "tool-calls",
              usage: { inputTokens: {}, outputTokens: {} },
            };
            const say = (text: string) => [
              { type: "text-start", id },
              { type: "text-delta", id, delta: text },
              { type: "text-end", id },
              { ...finish, reason: "stop" },
            ];
            const call = <T>(name: string, input: T) => [
              { type: "tool-call", id, name, params: { input } },
              finish,
            ];
            const postId = `post-of-${letter.conversationId}`;
            let parts: ReadonlyArray<unknown>;
            if (letter.requestId !== undefined) {
              parts = say(JSON.stringify({ text: `${letter.draft} (${letter.tone})` }));
            } else if (
              letter.text === "forbidden" &&
              !last.includes("Publishing_SchedulePost_send")
            ) {
              parts = call("Publishing_SchedulePost_send", {
                postId,
                workspaceId: letter.workspaceId,
                when: { _tag: "Instant", at, timeZone: "UTC" },
                queueId: null,
              });
            } else if (letter.text === "forbidden") {
              parts = say("I may not do that.");
            } else if (last.includes("Publishing_CreatePost_send")) {
              parts = call("Agent_RequestApproval_send", {
                conversationId: letter.conversationId,
                change: { _tag: "SchedulePost", postId, at },
              });
            } else if (last.includes("Agent_RequestApproval_send") || last.includes("approval")) {
              parts = say("Asked.");
            } else {
              parts = call("Publishing_CreatePost_send", {
                postId,
                workspaceId: letter.workspaceId,
                content: {
                  parts: [{ text: "A synthetic draft from the agent", media: [], delaySeconds: 0 }],
                },
                targets: [
                  {
                    targetId: `target-of-${letter.conversationId}`,
                    socialAccountId: yield* Ref.get(Target),
                  },
                ],
              });
            }

            return Stream.fromIterable(parts as ReadonlyArray<never>);
          }),
        ),
    }),
  ),
);

/** The server's text model is named, so requests fall to it; the scripted one answers. */
const SyntheticModels = Layer.succeed(ServerModels, {
  text: Option.some({
    provider: "openai" as const,
    address: "https://synthetic.invalid/v1",
    model: "synthetic",
    key: Redacted.make("synthetic-key"),
  }),
  image: Option.none(),
  dailyRequests: 100,
  imageCost: 5,
});

const settings = ConfigProvider.layer(
  ConfigProvider.fromUnknown({ PEAL_TEST_ROUTES: "on", AUTH_REQUIRE_EMAIL_VERIFICATION: "false" }),
);

/**
 * The server, its assistant and agent hosted by it as on the server, on a
 * harness whose language model is scripted, and the server's text model
 * named (synthetic) so requests fall to it.
 */
const served = () => {
  const harness = MemoryHarness.pipe(
    Layer.provide(Writer.layer(RoundsLive, writerOptions).pipe(Layer.provide(ScriptedWriter))),
  );
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    Layer.merge(outsideInMemory(), SyntheticModels),
    harness,
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    // The agent's processes, which a suggestion runs in, as the server hosts them.
    Layer.provideMerge(host.agent),
    Layer.provideMerge(ports([])),
    Layer.provideMerge(host.clients),
    Layer.provide(settings),
  );
};

/** Reads until `done` holds, for up to ten seconds: a session works in the background. */
const eventually = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(Effect.repeat({ schedule: Schedule.spaced("20 millis"), until: done, times: 500 }));

const Connected = Schema.Struct({ socialAccountId: SocialAccountId });

/** A workspace with its owner and one social account on the fake platform. */
const opened = (name: string) =>
  Effect.gen(function* () {
    const workspaceId = WorkspaceId.make(`ws-${name}`);
    const owner = yield* openWorkspace(workspaceId, name);
    const key = yield* secretOf(owner, workspaceId, ["social-accounts:connect"]);
    const response = yield* HttpClient.execute(
      HttpClientRequest.post("/test/connect").pipe(
        HttpClientRequest.setHeaders({
          authorization: `Bearer ${key}`,
          "peal-workspace": workspaceId,
        }),
        HttpClientRequest.bodyJsonUnsafe({
          workspaceId,
          platform: "mastodon",
          platformAccountId: `fake-${name}`,
          handle: `@${name}@fake.invalid`,
        }),
      ),
    ).pipe(Effect.orDie);
    const body = yield* response.json;
    const { socialAccountId } = yield* Schema.decodeUnknownEffect(Connected)(body).pipe(
      Effect.orDie,
    );
    yield* Ref.set(Target, socialAccountId);

    return { workspaceId, owner };
  });

/** A person writes `text` in a new conversation, and waits until the agent asked for an approval (or answered). */
const write = (
  person: Parameters<typeof browser>[0],
  workspaceId: WorkspaceId,
  name: string,
  text: string,
) =>
  Effect.gen(function* () {
    const agent = yield* AgentApi.Client;
    const headers = browser(person, workspaceId);
    const conversationId = ConversationId.make(`conversation-${name}`);
    yield* agent
      .StartConversation({ conversationId, workspaceId }, { headers, consistency: "strong" })
      .pipe(Effect.orDie);
    yield* agent
      .SendMessage(
        {
          conversationId,
          workspaceId,
          userId: person.userId,
          messageId: MessageId.make(`message-${name}`),
          text,
          skillIds: [],
          files: [],
        },
        { headers, consistency: "strong" },
      )
      .pipe(Effect.orDie);

    return { conversationId, headers };
  });

const detailsOf = (conversationId: ConversationId, headers: Record<string, string>) =>
  Effect.gen(function* () {
    const agent = yield* AgentApi.Client;
    return yield* agent.Details.get(conversationId, { headers }).pipe(Effect.orDie);
  });

const askedOf = (
  details: {
    readonly approvals: Readonly<
      Record<string, { readonly status: string; readonly digest: string | null }>
    >;
  } | null,
) => Object.entries(details?.approvals ?? {}).find(([, approval]) => approval.status === "asked");

describe("the agent", () => {
  it.live(
    "drafts a post and asks to schedule it; the person approves in person and the post is scheduled as them",
    () =>
      Effect.gen(function* () {
        const { workspaceId, owner } = yield* opened("agent-approve");
        const { conversationId, headers } = yield* write(
          owner,
          workspaceId,
          "approve",
          "Schedule a post about our launch",
        );
        const details = yield* eventually(
          detailsOf(conversationId, headers),
          (d) => askedOf(d) !== undefined,
        );
        if (askedOf(details) === undefined) {
          assert.fail(
            `no approval asked: ${JSON.stringify({ details, read: yield* Ref.get(Read) })}`,
          );
        }
        const [approvalId, approval] = askedOf(details)!;
        assert.include(approval.digest ?? "", "");
        // Nothing is scheduled before the person answers: the post is a draft.
        const publishing = yield* PublishingApi.Client;
        const postId = PostId.make(`post-of-${conversationId}`);
        const draft = yield* publishing.Details.get(postId, { headers }).pipe(Effect.orDie);
        assert.strictEqual(draft?._tag === "Created" ? draft.status._tag : undefined, "Draft");

        const agent = yield* AgentApi.Client;
        yield* agent
          .ApproveChange(
            { conversationId, approvalId: ApprovalId.make(approvalId), digest: approval.digest! },
            { headers, consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const settled = yield* eventually(
          detailsOf(conversationId, headers),
          (d) => d?.approvals[approvalId]?.status === "settled",
        );
        assert.deepStrictEqual(settled?.approvals[approvalId]?.outcome, { _tag: "Applied" });
        const post = yield* publishing.Details.get(postId, { headers }).pipe(Effect.orDie);
        assert.strictEqual(post?._tag === "Created" ? post.status._tag : undefined, "Scheduled");
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "a person whose permission was removed before they answered cannot approve",
    () =>
      Effect.gen(function* () {
        const { workspaceId, owner } = yield* opened("agent-demoted");
        const bob = yield* join(workspaceId, "editor", "agent-demoted-bob");
        const { conversationId, headers } = yield* write(
          bob,
          workspaceId,
          "demoted",
          "Schedule a post about our launch",
        );
        const details = yield* eventually(
          detailsOf(conversationId, headers),
          (d) => askedOf(d) !== undefined,
        );
        const [approvalId, approval] = askedOf(details)!;
        const access = yield* AccessApi.Client;
        yield* access
          .ChangeRole(
            { workspaceId, userId: bob.userId, role: "viewer" },
            { headers: browser(owner, workspaceId), consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const agent = yield* AgentApi.Client;
        const refused = yield* agent
          .ApproveChange(
            { conversationId, approvalId: ApprovalId.make(approvalId), digest: approval.digest! },
            { headers, consistency: "strong" },
          )
          .pipe(Effect.flip);
        assert.strictEqual((refused as { readonly _tag: string })._tag, "MissingPermission");
        const publishing = yield* PublishingApi.Client;
        const post = yield* publishing.Details.get(PostId.make(`post-of-${conversationId}`), {
          headers: browser(owner, workspaceId),
        }).pipe(Effect.orDie);
        assert.strictEqual(post?._tag === "Created" ? post.status._tag : undefined, "Draft");
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "a session is offered only what its prose mentions, and a call to anything else does nothing",
    () =>
      Effect.gen(function* () {
        const { workspaceId, owner } = yield* opened("agent-forbidden");
        yield* Ref.set(Offered, []);
        const { conversationId, headers } = yield* write(
          owner,
          workspaceId,
          "forbidden",
          "forbidden",
        );
        yield* eventually(Ref.get(Offered), (rounds) => rounds.length >= 2);
        const offered = new Set((yield* Ref.get(Offered)).flat());
        assert.deepStrictEqual([...offered].sort(), [
          "Agent_PersonalSkills_get",
          "Agent_RenameConversation_send",
          "Agent_RequestApproval_send",
          "Agent_WorkspaceSkills_get",
          "Publishing_CreatePost_send",
          "Publishing_Details_get",
          "Publishing_EditPost_send",
          "Publishing_List_ask",
        ]);
        // The call to scheduling found no such tool: no post exists, no approval was asked.
        const details = yield* detailsOf(conversationId, headers);
        assert.deepStrictEqual(details?.approvals, {});
        const publishing = yield* PublishingApi.Client;
        const post = yield* publishing.Details.get(PostId.make(`post-of-${conversationId}`), {
          headers,
        }).pipe(Effect.option);
        assert.isTrue(Option.isNone(post) || post.value === null || post.value._tag === "Absent");
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "a writing suggestion is one request counted to its member, on the server's model",
    () =>
      Effect.gen(function* () {
        const { workspaceId, owner } = yield* opened("agent-suggest");
        const actor = member(workspaceId, ["assistant:use"], owner.userId, {
          _tag: "Session",
          secondFactor: false,
        });
        const suggestion = yield* suggestAs(
          actor,
          "suggest-1",
          { _tag: "rewrite", tone: "friendly" },
          "Our launch",
        );
        assert.deepStrictEqual(suggestion, { _tag: "text", text: "Our launch (friendly)" });
        const assistant = yield* AssistantInternalApi.Client;
        const now = yield* DateTime.now;
        const usage = yield* assistant.Usage.get(dayId(workspaceId, calendarDayOf(now))).pipe(
          Effect.orDie,
        );
        assert.include(JSON.stringify(usage), workspaceId);
        // Without the permission, the round is refused, and the route says why.
        const refused = yield* suggestAs(
          member(workspaceId, [], owner.userId),
          "suggest-2",
          { _tag: "hashtags" },
          "Our launch",
        ).pipe(Effect.flip);
        assert.strictEqual(refused._tag, "SuggestionRefused");
        assert.strictEqual(
          refused._tag === "SuggestionRefused" ? refused.refusal._tag : undefined,
          "MissingPermission",
        );
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "the web app's routes: a suggestion, a provider's key sealed before it is connected, a conversation's transcript to its person only",
    () =>
      Effect.gen(function* () {
        const { workspaceId, owner } = yield* opened("agent-routes");
        const headers = { ...browser(owner, workspaceId), "content-type": "application/json" };
        const post = <T>(path: string, body: T, as: Record<string, string> = headers) =>
          HttpClient.execute(
            HttpClientRequest.post(path).pipe(
              HttpClientRequest.setHeaders(as),
              HttpClientRequest.bodyJsonUnsafe(body),
            ),
          ).pipe(
            Effect.flatMap((response) =>
              Effect.map(response.text, (text) => ({ status: response.status, text })),
            ),
            Effect.orDie,
          );
        const suggested = yield* post("/api/assistant/suggestions", {
          requestId: "route-suggest-1",
          text: "Our launch",
          task: { _tag: "rewrite", tone: "friendly" },
        });
        assert.strictEqual(suggested.status, 200);
        assert.deepStrictEqual(JSON.parse(suggested.text), {
          _tag: "text",
          text: "Our launch (friendly)",
        });
        assert.strictEqual(
          (yield* post("/api/assistant/suggestions", { requestId: "x", text: "", task: {} }))
            .status,
          400,
        );
        // Not signed in: refused before any round.
        const anonymous = yield* post(
          "/api/assistant/suggestions",
          { requestId: "route-suggest-2", text: "Our launch", task: { _tag: "hashtags" } },
          { "content-type": "application/json", "peal-workspace": workspaceId },
        );
        assert.strictEqual(anonymous.status, 401);

        // The workspace's own key: sealed, never answered.
        const sealed = yield* post("/api/assistant/provider-keys", {
          provider: "openai",
          address: "https://api.synthetic.example/v1",
          key: "sk-synthetic-provider-key",
        });
        assert.strictEqual(sealed.status, 200);
        assert.deepStrictEqual(JSON.parse(sealed.text), { keyGeneration: 1 });
        const private_ = yield* post("/api/assistant/provider-keys", {
          provider: "openai",
          address: "http://10.0.0.1/v1",
          key: "sk-synthetic-provider-key",
        });
        assert.deepStrictEqual(JSON.parse(private_.text), {
          _tag: "AddressRefused",
          reason: "notPublic",
        });
        const editor = yield* join(workspaceId, "editor", "agent-routes-editor");
        const refused = yield* post(
          "/api/assistant/provider-keys",
          {
            provider: "openai",
            address: "https://api.synthetic.example/v1",
            key: "sk-synthetic-provider-key",
          },
          { ...browser(editor, workspaceId), "content-type": "application/json" },
        );
        assert.strictEqual(refused.status, 403);

        // The transcript of the person's conversation, and not another's.
        const { conversationId } = yield* write(
          owner,
          workspaceId,
          "routes",
          "Schedule a post about our launch",
        );
        const read = (as: Record<string, string>) =>
          HttpClient.execute(
            HttpClientRequest.get(`/api/agent/conversations/${conversationId}/transcript`).pipe(
              HttpClientRequest.setHeaders(as),
            ),
          ).pipe(
            Effect.flatMap((response) =>
              Effect.map(response.text, (text) => ({ status: response.status, text })),
            ),
            Effect.orDie,
          );
        const transcript = yield* eventually(read(browser(owner, workspaceId)), (answer) =>
          answer.text.includes("Asked."),
        );
        assert.strictEqual(transcript.status, 200);
        const body = JSON.parse(transcript.text);
        assert.include(["idle", "working"], body.status);
        assert.deepInclude(body.messages, {
          role: "agent",
          text: "Asked.",
          seq: body.messages.at(-1)?.seq,
        });
        // The person's message is a mark before the answer, without the letter the session got.
        const marks = body.messages.filter(
          (message: { role: string }) => message.role === "person",
        );
        assert.strictEqual(marks.length, 1);
        assert.deepStrictEqual(Object.keys(marks[0]).toSorted(), ["role", "seq"]);
        assert.isBelow(marks[0].seq, body.messages.at(-1)?.seq);
        assert.strictEqual((yield* read(browser(editor, workspaceId))).status, 404);
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
