import type * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import { Access, maxLifetimeHours, minLifetimeHours } from "peal-domain-publishing/Review/Access";
import { linkIdOf } from "peal-domain-publishing/Review/Link.id";
import { PostId } from "peal-domain-shared/Post.id";
import { atSurface } from "../Public/Domain.ts";
import { randomBase64Url } from "../RandomIds.ts";

// A review link's token, drawn here and nowhere else: 256 random bits,
// answered once to the member who made the link and never kept. The
// publishing model knows the link by the token's SHA-256 (`linkIdOf`),
// which `MakeLink` names; neither the token nor anything that rebuilds it
// reaches an event, a log or a span.

/** Where the web app asks for a review link. */
export const reviewLinkPath = "/api/review-links";

/** How many random bytes a token holds: 256 bits. */
export const tokenBytes = 32;

/** A new token: 32 random bytes in base64url without padding, which an address's fragment carries as it is. */
export const drawToken: Effect.Effect<string> = randomBase64Url(tokenBytes);

const LinkBody = Schema.Struct({
  postId: PostId,
  access: Access,
  // Hours the link works: 14 days when null, between an hour and 90 days.
  lifetimeHours: Schema.NullOr(
    Schema.Int.check(Schema.isBetween({ minimum: minLifetimeHours, maximum: maxLifetimeHours })),
  ),
});
const decodeBody = Schema.decodeUnknownOption(Schema.fromJsonString(LinkBody));

const answer = <T>(status: number, body: T) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });

// The refusals of the session and of `MakeLink`, by their status; any other is the model's own (409).
const refusalStatus = new Map<string, number>([
  ["Unauthorized", 401],
  ["WorkspaceNotFound", 404],
  ["SecondStepRequired", 403],
  ["ImpersonationRefused", 403],
  ["MissingPermission", 403],
  ["ApprovalNeedsPerson", 403],
  ["PostNotFound", 404],
  ["PostNotReviewable", 409],
  ["TooManyLinks", 409],
  ["LinkExists", 409],
]);

interface ReviewLinkRefusal {
  readonly _tag?: string;
  readonly maximum?: unknown;
  readonly permission?: unknown;
  readonly status?: unknown;
}

// What a refusal says of itself that a client may show: its kind, and the
// limit or status it names. Never the request's own values.
const refusalBody = (failure: ReviewLinkRefusal) => {
  const tag = failure._tag ?? "Unavailable";
  return {
    _tag: tag,
    ...(Predicate.isNumber(failure.maximum) ? { maximum: failure.maximum } : {}),
    ...(tag === "PostNotReviewable" && Predicate.isString(failure.status)
      ? { status: failure.status }
      : {}),
    ...(Predicate.isString(failure.permission) ? { permission: failure.permission } : {}),
  };
};

/**
 * `POST /api/review-links` with `Peal-Workspace`, `{ postId, access,
 * lifetimeHours }`: draws a token, makes the link its digest names as the
 * caller (`MakeLink`, which checks post:approve, a member in person for an
 * approving link, and the post's limit), and answers `201 { token, linkId,
 * expiresAt }` once. Nothing keeps the token: a lost answer is a link
 * nobody holds, which the member revokes from the list or lets expire. A
 * refusal answers `{ _tag }` with its status; 400 for a body that is not
 * one.
 */
const makeLink = Effect.gen(function* () {
  const request = yield* HttpServerRequest;
  const rawBody = yield* request.text.pipe(Effect.orElseSucceed(() => ""));
  const body = decodeBody(rawBody);
  if (Option.isNone(body)) return answer(400, { _tag: "BadRequest" });
  const token = yield* drawToken;
  const linkId = linkIdOf(token);
  // Only here: `MakeLink` is on publishing's internal Api, so no member names a link by a digest they chose.
  const publishing = yield* PublishingInternalApi.Client;
  const made = yield* publishing
    .MakeLink(
      {
        linkId,
        postId: body.value.postId,
        access: body.value.access,
        lifetimeHours: body.value.lifetimeHours,
      },
      { headers: atSurface("rpc", request.headers), consistency: "strong" },
    )
    .pipe(Effect.result);

  if (made._tag === "Failure") {
    const refusal = refusalBody(made.failure);
    return answer(
      refusalStatus.get(refusal._tag) ?? (refusal._tag === "RpcClientError" ? 503 : 409),
      refusal,
    );
  }
  return answer(201, {
    token,
    linkId,
    expiresAt: DateTime.formatIso(made.success.reply.expiresAt),
  });
});

/** The route, over the long-lived publishing client, read once when it is built. */
export const ReviewLinkRoutes = Layer.unwrap(
  Effect.map(Effect.context<Domain.Api.ClientKey<"publishing-internal">>(), (context) =>
    HttpRouter.add("POST", reviewLinkPath, makeLink.pipe(Effect.provide(context))),
  ),
);
