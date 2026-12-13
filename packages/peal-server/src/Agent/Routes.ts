import type * as Domain from "@alchemy.run/domain";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Agent } from "peal-ai/Agent.process";
import { Drafting } from "peal-ai/Drafting.process";
import { Hashtagging } from "peal-ai/Hashtagging.process";
import { Rewriting } from "peal-ai/Rewriting.process";
import { Shortening } from "peal-ai/Shortening.process";
import { maxDraftLength, Task } from "peal-ai/Suggestion";
import { Translating } from "peal-ai/Translating.process";
import { ConversationId } from "peal-domain-agent/Conversation/Conversation.id";
import { MemberApi as AgentApi } from "peal-domain-agent/MemberApi.api";
import { addressOf } from "peal-domain-assistant/Provider/Address";
import { ProviderId } from "peal-domain-assistant/Provider/Catalogue";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ProviderKeys } from "../Assistant/ProviderKeys.ts";
import { Owners } from "../Assistant/Rounds.ts";
import { suggestAs } from "../Assistant/Suggestions.ts";
import { Authenticator } from "../Auth/Authenticator.ts";
import { atSurface } from "../Public/Domain.ts";

// The writing assistant's and the agent's routes beside the Domain
// protocol, for the web app: a suggestion on a draft, a provider's key
// sealed before the workspace connects it, and the transcript of a
// conversation's session. Nothing of a draft, a key or an answer reaches a
// log or a span.

const answer = <T>(status: number, body: T) => HttpServerResponse.jsonUnsafe(body, { status });

/** A request id of the caller's: one suggestion per id, so a retry is answered once. */
const RequestId = Schema.String.check(Schema.isPattern(/^[\w.:-]{8,128}$/u));

/**
 * A suggestion asked, as the web app sends it: peal-ai's `Task`, its
 * limits (for `shorten` and `write`) worked out in the browser from
 * publishing's rules, which only ever bound the answer.
 */
const SuggestionBody = Schema.Struct({
  requestId: RequestId,
  text: Schema.String.check(Schema.isMaxLength(maxDraftLength)),
  task: Task,
});
const decodeSuggestion = Schema.decodeUnknownOption(Schema.fromJsonString(SuggestionBody));

const ProviderBody = Schema.Struct({
  provider: ProviderId,
  address: Schema.String.check(Schema.isMaxLength(2048)).pipe(Schema.NullOr, Schema.optionalKey),
  /** The provider's key, sealed at once; never kept in clear, logged or echoed. */
  key: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
});
const decodeProvider = Schema.decodeUnknownOption(Schema.fromJsonString(ProviderBody));

/** What the routes run with, read when they are built, as the redirect's are. */
const services = Effect.context<
  | Authenticator
  | Owners
  | ProviderKeys
  | Agent
  | Rewriting
  | Shortening
  | Translating
  | Hashtagging
  | Drafting
  | Domain.Api.ClientKey<"agent">
>();

const refusalStatus = new Map<string, number>([
  ["Unauthorized", 401],
  ["WorkspaceNotFound", 404],
  ["SecondStepRequired", 403],
  ["MissingPermission", 403],
  ["ImpersonationRefused", 403],
]);

/**
 * `POST /api/assistant/suggestions` with `Peal-Workspace`: a suggestion on
 * a draft for the member signed in (`assistant:use`, which the round
 * checks), counted to their workspace. 200 with the suggestion; a refusal
 * of the assistant (quota, no model, permission) as `{ _tag }` with 403,
 * 429 or 503; 400 for a body that is not one.
 */
const suggestion = Effect.gen(function* () {
  const request = yield* HttpServerRequest;
  const rawBody = yield* request.text.pipe(Effect.orElseSucceed(() => ""));
  const body = decodeSuggestion(rawBody);
  if (Option.isNone(body)) return answer(400, { _tag: "BadRequest" });
  const authenticator = yield* Authenticator;
  const actor = yield* authenticator
    .authenticate(request.headers, { write: true })
    .pipe(Effect.result);
  if (actor._tag === "Failure")
    return answer(refusalStatus.get(actor.failure._tag) ?? 403, { _tag: actor.failure._tag });
  return yield* suggestAs(
    actor.success,
    body.value.requestId,
    body.value.task,
    body.value.text,
  ).pipe(
    Effect.map((suggested) => answer(200, suggested)),
    Effect.catchTag("SuggestionRefused", ({ refusal }) => {
      let status = 503;
      if (refusal._tag === "MissingPermission" || refusal._tag === "ImpersonationRefused") {
        status = 403;
      } else if (refusal._tag.includes("Quota") || refusal._tag.includes("Limit")) {
        status = 429;
      }
      return Effect.succeed(answer(status, { _tag: refusal._tag }));
    }),
    // An answer that broke the task's rules, or a model that could not be reached: nothing to offer.
    Effect.orElseSucceed(() => answer(502, { _tag: "NoSuggestion" })),
  );
});

/**
 * Whether a provider's address is one the server would reach: HTTPS (or a
 * loopback host while the server itself answers on one), with a host that
 * is no address of a private network. The model checks it again when the
 * workspace connects the provider (`AddressRejected`).
 */
const addressRefusal = (address: string | null): "notPublic" | "unknownHost" | null => {
  if (address === null) return null;
  const url = URL.canParse(address) ? new URL(address) : undefined;
  if (url === undefined || url.hostname === "") return "unknownHost";
  const host = url.hostname.replace(/^\[|\]$/gu, "");
  const privateHost =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal") ||
    /^(?:127|10)\./u.test(host) ||
    host.startsWith("192.168.") ||
    /^172\.(?:1[6-9]|2\d|3[01])\./u.test(host) ||
    host.startsWith("169.254.") ||
    host === "::1" ||
    /^f[cd]/iu.test(host);
  return url.protocol !== "https:" || privateHost ? "notPublic" : null;
};

/**
 * `POST /api/assistant/provider-keys` with `Peal-Workspace`, `{ provider,
 * address, key }`: normalizes the address with the assistant model's
 * {@link addressOf} (resolving a missing/null address to the provider's
 * home URL and stripping trailing slashes), seals the workspace's key for
 * that provider and normalized address under its next generation, and
 * answers `{ keyGeneration }`, which the web app's `ConnectProvider` then
 * names. Only a member holding `assistant:configure`, in their own name,
 * seals one (`MissingPermission` otherwise); an address the server would
 * not reach is `AddressRefused` and one the model's rules refuse is
 * `AddressRejected`. The key is never answered, logged or traced.
 */
const sealProviderKey = Effect.gen(function* () {
  const request = yield* HttpServerRequest;
  const rawBody = yield* request.text.pipe(Effect.orElseSucceed(() => ""));
  const body = decodeProvider(rawBody);
  const named = request.headers["peal-workspace"];
  if (Option.isNone(body) || named === undefined) return answer(400, { _tag: "BadRequest" });
  const authenticator = yield* Authenticator;
  const actor = yield* authenticator
    .authenticate(request.headers, { write: true })
    .pipe(Effect.result);
  if (actor._tag === "Failure")
    return answer(refusalStatus.get(actor.failure._tag) ?? 403, { _tag: actor.failure._tag });
  const caller = actor.success;
  const impersonated =
    caller._tag === "Member" &&
    caller.via?._tag === "Session" &&
    caller.via.impersonatedBy !== undefined;
  if (
    caller._tag !== "Member" ||
    !caller.permissions.includes("assistant:configure") ||
    impersonated
  ) {
    return answer(403, { _tag: "MissingPermission", permission: "assistant:configure" });
  }
  const rawAddress = body.value.address ?? null;
  const refused = addressRefusal(rawAddress);
  if (refused !== null) return answer(400, { _tag: "AddressRefused", reason: refused });
  const checked = addressOf(body.value.provider, rawAddress);
  if (checked._tag === "Problem")
    return answer(400, { _tag: "AddressRejected", problem: checked.problem });
  const normalizedRefused = addressRefusal(checked.address);
  if (normalizedRefused !== null)
    return answer(400, { _tag: "AddressRefused", reason: normalizedRefused });
  const keys = yield* ProviderKeys;
  const keyGeneration = yield* keys.seal(
    WorkspaceId.make(named),
    body.value.provider,
    checked.address,
    Redacted.make(body.value.key),
  );

  return answer(200, { keyGeneration });
});

/**
 * `GET /api/agent/conversations/{id}/transcript?after=<seq>` with
 * `Peal-Workspace`: what the agent wrote in the conversation, in order
 * (`{ status: "idle" | "working", messages: [{ role: "agent", text, seq } |
 * { role: "person", seq }], next }`, `next` the `after` of the next page,
 * absent on the last), beside the person's messages that the `Details`
 * view holds. Only the conversation's own person reads it: the model's
 * `Details` view judges, and another person's reads as not found; so does
 * one the agent has written nothing in yet. The harness keeps no time per
 * item: `seq` orders them, and each person's message the session received
 * is a mark without its text (the letter the session got carries ids),
 * so the page places each answer after the message it followed.
 */
const transcript = Effect.gen(function* () {
  const request = yield* HttpServerRequest;
  const params = yield* HttpRouter.params;
  const id = Schema.decodeUnknownOption(ConversationId)(params["id"]);
  if (Option.isNone(id)) return answer(404, { _tag: "ConversationNotFound" });
  const agentApi = yield* AgentApi.Client;
  const judged = yield* agentApi.Details.get(id.value, {
    headers: atSurface("rpc", request.headers),
  }).pipe(Effect.result);
  if (judged._tag === "Failure") {
    const tag = "_tag" in judged.failure ? String(judged.failure._tag) : "ConversationNotFound";
    return answer(refusalStatus.get(tag) ?? 404, { _tag: tag });
  }
  if (judged.success === null || judged.success.userId === null)
    return answer(404, { _tag: "ConversationNotFound" });
  const after = Number(
    new URL(request.url, "http://peal.invalid").searchParams.get("after") ?? "0",
  );
  const agent = yield* Agent;
  const session = agent.get(id.value);
  const read = Effect.all(
    {
      state: session.status,
      page: session.history(Number.isFinite(after) && after > 0 ? { after } : {}),
    },
    { concurrency: 1 },
  ).pipe(Effect.provide(RuntimeContext.phantom));
  return yield* read.pipe(
    Effect.map(({ state, page }) => {
      const messages = page.items.flatMap(
        ({
          seq,
          item,
        }): ReadonlyArray<
          { role: "person"; seq: number } | { role: "agent"; text: string; seq: number }
        > => {
          if (item.type === "user") return [{ role: "person" as const, seq }];
          if (item.type === "assistant" && item.text.trim() !== "") {
            return [{ role: "agent" as const, text: item.text, seq }];
          }
          return [];
        },
      );
      if (messages.length === 0 && page.items.length === 0 && after <= 0)
        return answer(404, { _tag: "NothingWritten" });
      return answer(200, {
        status: state.status,
        messages,
        ...(page.next === undefined ? {} : { next: page.next }),
      });
    }),
    Effect.orElseSucceed(() => answer(404, { _tag: "NothingWritten" })),
  );
});

/**
 * The routes, over the agent's host (its processes) and the long-lived
 * clients, read once when they are built and given to each handler.
 */
export const AiRoutes = Layer.unwrap(
  Effect.map(services, (context) =>
    HttpRouter.addAll([
      HttpRouter.route(
        "POST",
        "/api/assistant/suggestions",
        suggestion.pipe(Effect.provide(context)),
      ),
      HttpRouter.route(
        "POST",
        "/api/assistant/provider-keys",
        sealProviderKey.pipe(Effect.provide(context)),
      ),
      HttpRouter.route(
        "GET",
        "/api/agent/conversations/:id/transcript",
        transcript.pipe(Effect.provide(context)),
      ),
    ]),
  ),
);
