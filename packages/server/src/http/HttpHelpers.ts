import type { Actor } from "@peal/domain";
import { SAFE_ID_PATTERN } from "@peal/shared/Ids";
import type { ApiScope } from "@peal/shared/Roles";
import { roleHasCapability } from "@peal/shared/Roles";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { AuthFailure } from "../auth/AuthService.ts";
import { AuthService } from "../auth/AuthService.ts";
import type { OperationalStore } from "../db/OperationalStore.ts";
import { stripTrailingSlashes } from "../shared/ServerHelpers.ts";

export const randomTokenHex = (byteLength: number): string => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(byteLength));

  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
};

export const randomBase64Url = (byteLength: number): string => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(byteLength));
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return globalThis.btoa(binary).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
};

export const sha256Base64Url = (value: string): Effect.Effect<string> =>
  Effect.promise(async () => {
    const digest = await globalThis.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(value),
    );
    const bytes = new Uint8Array(digest);
    let binary = "";
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }

    return globalThis.btoa(binary).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
  });

/** Something Peal depends on didn't answer. The same request can work a moment later. */
export const unavailableResponse = (error: string): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe({ error }, { status: 503 });

/**
 * Answers a read or write that failed with a 503 and `error`, so it is never taken for one that
 * found nothing or was refused. The real reason can hold SQL, so it is only logged.
 */
export const orUnavailableResponse =
  (error: string) =>
  <A, E extends { readonly reason: string }, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, HttpServerResponse.HttpServerResponse, R> =>
    effect.pipe(
      Effect.tapError(({ reason }) =>
        Effect.logError("A read or write failed").pipe(
          Effect.annotateLogs({ answer: error, reason }),
        ),
      ),
      Effect.mapError(() => unavailableResponse(error)),
    );

/** What a domain call can fail with besides what it rejects. The same request can work later. */
export const INFRASTRUCTURE_FAILURES = [
  // These calls get a new command id each time, so asking again doesn't reuse this one.
  "CommandIdReused",
  "ConsistencyTimeout",
  "RpcClientError",
] as const;

export const isSafeIdentifier = (value: string): boolean => SAFE_ID_PATTERN.test(value);

/**
 * Streams an incoming HTTP request body with a strict hard byte cap, rejecting
 * oversized requests with HTTP `413 Payload Too Large` BEFORE unbounded RAM buffering.
 * `count` learns the size of each part as it arrives, and can refuse the rest.
 */
export const readBoundedRequestBytes = (
  request: HttpServerRequest.HttpServerRequest,
  maxBytes: number,
  count: (byteLength: number) => Effect.Effect<void, HttpServerResponse.HttpServerResponse> = () =>
    Effect.void,
): Effect.Effect<Uint8Array<ArrayBuffer>, HttpServerResponse.HttpServerResponse> =>
  Effect.gen(function* () {
    const contentLengthHeader = request.headers["content-length"];
    if (contentLengthHeader !== undefined) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > maxBytes) {
        return yield* Effect.fail(
          HttpServerResponse.jsonUnsafe(
            { error: `Request payload exceeds ${String(maxBytes)} byte limit` },
            { status: 413 },
          ),
        );
      }
    }

    // One buffer that grows: a body can arrive as millions of parts of one byte.
    const state = yield* Stream.runFoldEffect(
      request.stream,
      () => ({ bytes: new Uint8Array(0), total: 0 }),
      ({ bytes, total }, chunk) => {
        const nextTotal = total + chunk.byteLength;
        if (nextTotal > maxBytes) {
          return Effect.fail(
            HttpServerResponse.jsonUnsafe(
              { error: `Request payload exceeds ${String(maxBytes)} byte limit` },
              { status: 413 },
            ),
          );
        }

        return Effect.map(count(chunk.byteLength), () => {
          let room = bytes;
          if (nextTotal > bytes.byteLength) {
            room = new Uint8Array(Math.max(nextTotal, bytes.byteLength * 2));
            room.set(bytes.subarray(0, total));
          }
          room.set(chunk, total);

          return { bytes: room, total: nextTotal };
        });
      },
    ).pipe(
      Effect.catchIf(
        (error): error is Exclude<typeof error, HttpServerResponse.HttpServerResponse> =>
          !HttpServerResponse.isHttpServerResponse(error),
        () =>
          Effect.fail(
            HttpServerResponse.jsonUnsafe(
              { error: "Failed to read request body" },
              { status: 400 },
            ),
          ),
      ),
    );

    return state.bytes.slice(0, state.total);
  });

export const readBoundedRequestText = (
  request: HttpServerRequest.HttpServerRequest,
  maxBytes: number,
): Effect.Effect<string, HttpServerResponse.HttpServerResponse> =>
  readBoundedRequestBytes(request, maxBytes).pipe(
    Effect.map((bytes) => new TextDecoder().decode(bytes)),
  );

export const readBoundedJsonBody = <S extends Schema.Decoder<unknown, never>>(
  request: HttpServerRequest.HttpServerRequest,
  schema: S,
  maxBytes = 256 * 1024,
): Effect.Effect<S["Type"], HttpServerResponse.HttpServerResponse> =>
  Effect.gen(function* () {
    const rawText = yield* readBoundedRequestText(request, maxBytes);

    return yield* Schema.decodeEffect(Schema.fromJsonString(schema))(rawText).pipe(
      Effect.mapError((error) =>
        HttpServerResponse.jsonUnsafe(
          { error: `Invalid JSON payload: ${String(error)}` },
          { status: 400 },
        ),
      ),
    );
  });

export interface WorkspaceActorOptions {
  readonly requiredApiScope?: ApiScope;
  readonly requiredCapability?: string;
}

/** A caller Peal couldn't look up is asked to try again. Only one it doesn't know has to sign in. */
const authFailureResponse = (failure: AuthFailure): HttpServerResponse.HttpServerResponse =>
  Match.value(failure).pipe(
    Match.tag("NotSignedIn", () =>
      HttpServerResponse.jsonUnsafe({ error: "Authentication required" }, { status: 401 }),
    ),
    Match.tag("SignInCheckUnavailable", ({ reason }) => unavailableResponse(reason)),
    Match.exhaustive,
  );

export const requireWorkspaceMemberActor = (
  headers: Headers.Headers,
  workspaceId: string,
  options?: WorkspaceActorOptions,
): Effect.Effect<
  { readonly actor: Actor; readonly isOwner: boolean; readonly userId: string },
  HttpServerResponse.HttpServerResponse,
  AuthService
> =>
  Effect.gen(function* () {
    if (!isSafeIdentifier(workspaceId)) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe({ error: "Invalid workspace identifier" }, { status: 400 }),
      );
    }

    const auth = yield* AuthService;
    const mergedHeaders = Headers.set(headers, "x-peal-workspace-id", workspaceId);
    const actor = yield* auth
      .resolveHeaders(mergedHeaders)
      .pipe(Effect.mapError(authFailureResponse));

    if (actor._tag !== "Member" || actor.workspaceId !== workspaceId) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe({ error: "Workspace membership required" }, { status: 403 }),
      );
    }

    if (
      options?.requiredCapability !== undefined &&
      !roleHasCapability(actor.role, options.requiredCapability)
    ) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: `Missing required workspace capability "${options.requiredCapability}"` },
          { status: 403 },
        ),
      );
    }

    if (
      options?.requiredApiScope !== undefined &&
      (actor.via._tag === "ApiKey" || actor.via._tag === "OAuthMcp") &&
      !actor.via.scopes.includes(options.requiredApiScope)
    ) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: `Missing required API scope "${options.requiredApiScope}"` },
          { status: 403 },
        ),
      );
    }

    return {
      actor,
      isOwner: actor.via._tag === "Session" && actor.role === "owner",
      userId: actor.userId,
    };
  });

export const requireHumanOwnerActor = (
  headers: Headers.Headers,
  workspaceId: string,
): Effect.Effect<
  { readonly actor: Actor; readonly userId: string },
  HttpServerResponse.HttpServerResponse,
  AuthService
> =>
  Effect.gen(function* () {
    const resolved = yield* requireWorkspaceMemberActor(headers, workspaceId);

    if (!resolved.isOwner) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "Workspace owner privileges required" },
          { status: 403 },
        ),
      );
    }

    return { actor: resolved.actor, userId: resolved.userId };
  });

export const requireSignedInHumanActor = (
  headers: Headers.Headers,
): Effect.Effect<
  { readonly actor: Actor; readonly email?: string; readonly userId: string },
  HttpServerResponse.HttpServerResponse,
  AuthService
> =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const actor = yield* auth.resolveHeaders(headers).pipe(Effect.mapError(authFailureResponse));

    if (actor._tag === "Person") {
      return {
        actor,
        ...(actor.email !== undefined ? { email: actor.email } : {}),
        userId: actor.userId,
      };
    }

    if (actor._tag === "Member" && actor.via._tag === "Session") {
      return {
        actor,
        ...(actor.email !== undefined ? { email: actor.email } : {}),
        userId: actor.userId,
      };
    }

    return yield* Effect.fail(
      HttpServerResponse.jsonUnsafe(
        { error: "Interactive human session required" },
        { status: 403 },
      ),
    );
  });

/**
 * Ensures client-supplied redirect URLs stay strictly on `allowedOriginUrl`'s origin (blocks open redirects).
 */
export const resolveSafeAppRedirectUrl = (
  candidate: string | undefined,
  { fallbackPath, appUrl }: { readonly fallbackPath: string; readonly appUrl: string },
): string | null => {
  const base = stripTrailingSlashes(appUrl);
  let allowedOrigin: string;
  try {
    allowedOrigin = new URL(base).origin;
  } catch {
    return null;
  }

  if (candidate === undefined || candidate.trim().length === 0) {
    return `${base}${fallbackPath.startsWith("/") ? fallbackPath : `/${fallbackPath}`}`;
  }

  try {
    const resolved = new URL(candidate.trim(), base);
    if (resolved.origin !== allowedOrigin) {
      return null;
    }

    return resolved.toString();
  } catch {
    return null;
  }
};

const AuditMetadataValueSchema = Schema.Union([
  Schema.String,
  Schema.Boolean,
  Schema.Finite,
  Schema.Array(Schema.String),
]);

const AuditMetadataJsonSchema = Schema.fromJsonString(
  Schema.Record(Schema.String, AuditMetadataValueSchema),
);

export type AuditMetadataValue = typeof AuditMetadataValueSchema.Type;

export const recordOwnerAudit = (input: {
  readonly action: string;
  readonly category: "auth" | "keys" | "workspace";
  readonly metadata: Readonly<Record<string, AuditMetadataValue>>;
  readonly store: OperationalStore["Service"];
  readonly targetId: string;
  readonly userId: string;
  readonly workspaceId: string;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const metadataJson = yield* Schema.encodeEffect(AuditMetadataJsonSchema)(input.metadata).pipe(
      Effect.orElseSucceed(() => "{}"),
    );

    yield* input.store
      .recordAuditEvent({
        action: input.action,
        actorId: input.userId,
        actorKind: "human",
        actorLabel: input.userId,
        category: input.category,
        createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
        id: `aud_${randomTokenHex(8)}`,
        ipAddress: "workspace-session",
        metadataJson,
        targetId: input.targetId,
        workspaceId: input.workspaceId,
      })
      .pipe(Effect.ignore);
  });
