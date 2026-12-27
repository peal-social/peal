import type { Actor } from "@peal/domain";
import {
  CreateConnectLink,
  CreateReviewBatch,
  CurrentActor,
  IssuedShareLink,
  requireHumanOwner,
  requireWorkspaceAccess,
  ShareLinkIssuer,
} from "@peal/domain";
import type { WorkspaceId } from "@peal/shared/Ids";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { sha256Hex } from "../db/OperationalStore.ts";
import { stripTrailingSlashes } from "../shared/ServerHelpers.ts";

export interface ShareLinkRequest {
  readonly expiresAt: DateTime.Utc;
  readonly kind: "connect" | "review";
  readonly resourceId: string;
  readonly workspaceId: string;
}

export interface IssuedShareLinkUrl {
  readonly digest: string;
  readonly token: string;
  readonly url: string;
}

const utf8Encoder = new TextEncoder();
const MacLayer = Mac.layerWebCrypto.pipe(Layer.provideMerge(SecureRandom.layerWebCrypto));

const ShareLinkMessageJson = Schema.fromJsonString(
  Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.String, Schema.Finite]),
);

/**
 * Makes the link of a review batch or connect link. The token is keyed with the server's secret,
 * so no caller can choose or guess it, and the same request always gives the same link.
 */
export const issueShareLink = (
  config: Pick<ServerConfigValues, "appUrl" | "authSecret">,
  request: ShareLinkRequest,
): Effect.Effect<IssuedShareLinkUrl> =>
  Effect.gen(function* () {
    const mac = yield* Mac.Mac;
    const key = yield* Mac.key(
      Mac.hmacSha256,
      utf8Encoder.encode(Redacted.value(config.authSecret)),
    );
    const message = yield* Schema.encodeEffect(ShareLinkMessageJson)([
      "peal/share-link/v1",
      request.kind,
      request.workspaceId,
      request.resourceId,
      DateTime.toEpochMillis(request.expiresAt),
    ]);
    const tag = yield* mac.sign(key, utf8Encoder.encode(message));
    const prefix = request.kind === "review" ? "rev" : "con";
    const token = `${prefix}_${Buffer.from(tag).toString("hex").slice(0, 40)}`;
    const digest = yield* sha256Hex(token);

    return {
      digest,
      token,
      url: `${stripTrailingSlashes(config.appUrl)}/${request.kind}/${token}`,
    };
  }).pipe(Effect.provide(MacLayer), Effect.orDie);

const ReviewRequest = Schema.Struct({
  input: Schema.toType(
    Schema.Struct({
      expiresAt: CreateReviewBatch.fields.expiresAt,
      reviewBatchId: CreateReviewBatch.fields.reviewBatchId,
      workspaceId: CreateReviewBatch.fields.workspaceId,
    }),
  ),
});

const ConnectRequest = Schema.Struct({
  input: Schema.toType(
    Schema.Struct({
      connectLinkId: CreateConnectLink.fields.connectLinkId,
      expiresAt: CreateConnectLink.fields.expiresAt,
      workspaceId: CreateConnectLink.fields.workspaceId,
    }),
  ),
});

const decodeReviewRequest = Schema.decodeUnknownOption(ReviewRequest);
const decodeConnectRequest = Schema.decodeUnknownOption(ConnectRequest);
const hasReply = Schema.is(Schema.Struct({ reply: Schema.Record(Schema.String, Schema.Unknown) }));

const readShareLinkRequest = (
  payload: Schema.Top["Type"],
): Option.Option<ShareLinkRequest & { readonly workspaceId: WorkspaceId }> =>
  Option.orElse(
    Option.map(decodeReviewRequest(payload), ({ input }) => ({
      expiresAt: input.expiresAt,
      kind: "review" as const,
      resourceId: input.reviewBatchId,
      workspaceId: input.workspaceId,
    })),
    () =>
      Option.map(decodeConnectRequest(payload), ({ input }) => ({
        expiresAt: input.expiresAt,
        kind: "connect" as const,
        resourceId: input.connectLinkId,
        workspaceId: input.workspaceId,
      })),
  );

/** Checks who may see the link itself: whoever may create it. */
const maySeeLink = (
  actor: Actor,
  kind: ShareLinkRequest["kind"],
  workspaceId: WorkspaceId,
): Effect.Effect<boolean> =>
  (kind === "review"
    ? requireWorkspaceAccess(workspaceId, "workspace:write", "workspace:write")
    : requireHumanOwner(workspaceId, "create a client connect link")
  ).pipe(Effect.provideService(CurrentActor, actor), Effect.option, Effect.map(Option.isSome));

/** `ShareLinkIssuer` middleware keyed with the server's secret. */
export const ShareLinkIssuerLive: Layer.Layer<ShareLinkIssuer> = Layer.effect(
  ShareLinkIssuer,
  Effect.gen(function* () {
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    const config = Option.getOrElse(maybeConfig, () => ({
      appUrl: "https://app.peal.social",
      // Only partial test layers run without a configuration: their links open nowhere.
      authSecret: Redacted.make(
        Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("hex"),
      ),
    }));

    return (effect, options) =>
      Effect.gen(function* () {
        const request = readShareLinkRequest(options.payload);
        if (Option.isNone(request)) {
          return yield* Effect.die("ShareLinkIssuer guards a command that creates no link");
        }

        const actor = yield* CurrentActor;
        const link = yield* issueShareLink(config, request.value);
        const result = yield* Effect.provideService(effect, IssuedShareLink, {
          digest: link.digest,
        });

        if (
          !hasReply(result) ||
          !(yield* maySeeLink(actor, request.value.kind, request.value.workspaceId))
        ) {
          return result;
        }

        return {
          ...result,
          reply: {
            ...result.reply,
            [request.value.kind === "review" ? "reviewUrl" : "connectUrl"]: link.url,
          },
        };
      });
  }),
);
