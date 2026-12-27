import { CreateWorkspace, PealApi, StoredMedia } from "@peal/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { ApiScope } from "@peal/shared/Roles";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import type { HttpClientError } from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import { AdAdapterRegistryLive } from "../src/adapters/Registry.ts";
import type { PublishPostInput } from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import type { SocialAdapterError } from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { makeMemoryPlatformStore, PlatformStore } from "../src/db/PlatformStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageLive } from "../src/media/MediaStorage.ts";
import type { FakeHttpReply } from "../src/outbound/PublicHttp.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";

/** For posts written before their files were checked: publishing and reviews still guard those. */
export const SessionWithoutMediaCheck = Layer.merge(
  SessionLive,
  Layer.succeed(StoredMedia, (effect) => effect),
);

export const S3_ORIGIN = "https://s3.peal.example";
export const S3_BUCKET = "peal-test-media";
export const CDN_ORIGIN = "https://cdn.peal.example";

export const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);

export const JPEG_BYTES = new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1]);

interface FakeS3Object {
  readonly contentType: string | undefined;
  readonly size: number;
}

interface FakeS3 {
  readonly completedUploads: string[];
  readonly handle: (request: HttpClientRequest.HttpClientRequest) => FakeHttpReply | null;
  readonly objects: Map<string, FakeS3Object>;
  /** Multipart uploads whose parts can still be joined. */
  readonly openUploads: Set<string>;
  /** Size the next completed multipart object really has. */
  readonly nextMultipartSize: { value: number };
}

const utf8 = new TextDecoder();

const NO_SUCH_UPLOAD: FakeHttpReply = {
  body: `<?xml version="1.0"?><Error><Code>NoSuchUpload</Code><Message>The upload does not exist.</Message></Error>`,
  headers: { "content-type": "application/xml" },
  status: 404,
};

/** Answers the S3 calls the server makes itself, one object at a time, by prefix, or in parts. */
export const makeFakeS3 = (): FakeS3 => {
  const objects = new Map<string, FakeS3Object>();
  const completedUploads: string[] = [];
  const openUploads = new Set<string>();
  const nextMultipartSize = { value: 0 };
  const prefix = `/${S3_BUCKET}/`;

  return {
    completedUploads,
    handle: (request) => {
      const url = new URL(request.url);
      if (url.origin !== S3_ORIGIN || !`${url.pathname}/`.startsWith(prefix)) {
        return null;
      }

      // Effect keeps query parameters beside the URL for some requests.
      const query = new Map([
        ...url.searchParams,
        ...request.urlParams.params.map(
          ([name, value]) => [name, Redacted.isRedacted(value) ? "" : value] as const,
        ),
      ]);
      const key = decodeURIComponent(url.pathname.slice(prefix.length));
      const xml = { "content-type": "application/xml" };
      if (request.method === "GET" && key === "") {
        const found = [...objects.keys()].filter((name) =>
          name.startsWith(query.get("prefix") ?? ""),
        );
        return {
          body: `<?xml version="1.0"?><ListBucketResult><Name>${S3_BUCKET}</Name><IsTruncated>false</IsTruncated>${found.map((name) => `<Contents><Key>${name}</Key></Contents>`).join("")}</ListBucketResult>`,
          headers: xml,
          status: 200,
        };
      }
      if (request.method === "POST" && query.has("delete")) {
        const body = request.body._tag === "Uint8Array" ? utf8.decode(request.body.body) : "";
        for (const [, name = ""] of body.matchAll(/<Key>([^<]*)<\/Key>/gu)) {
          objects.delete(name);
        }
        return {
          body: `<?xml version="1.0"?><DeleteResult></DeleteResult>`,
          headers: xml,
          status: 200,
        };
      }
      if (request.method === "POST" && query.has("uploads")) {
        openUploads.add(key);
        return {
          body: `<?xml version="1.0"?><InitiateMultipartUploadResult><Bucket>${S3_BUCKET}</Bucket><Key>${key}</Key><UploadId>mpu-1</UploadId></InitiateMultipartUploadResult>`,
          headers: xml,
          status: 200,
        };
      }
      if (request.method === "POST" && query.has("uploadId")) {
        if (!openUploads.delete(key)) {
          return NO_SUCH_UPLOAD;
        }
        completedUploads.push(key);
        objects.set(key, { contentType: undefined, size: nextMultipartSize.value });
        return {
          body: `<?xml version="1.0"?><CompleteMultipartUploadResult><Bucket>${S3_BUCKET}</Bucket><Key>${key}</Key><ETag>"done"</ETag></CompleteMultipartUploadResult>`,
          headers: xml,
          status: 200,
        };
      }
      if (request.method === "HEAD") {
        const found = objects.get(key);
        return found === undefined
          ? { status: 404 }
          : { headers: { "content-length": String(found.size) }, status: 200 };
      }
      if (request.method === "PUT") {
        if (request.headers["if-none-match"] === "*" && objects.has(key)) {
          return { status: 412 };
        }
        objects.set(key, {
          contentType: request.headers["content-type"],
          size: request.body._tag === "Uint8Array" ? request.body.body.byteLength : -1,
        });
        return { headers: { etag: '"put"' }, status: 200 };
      }
      if (request.method === "DELETE" && query.has("uploadId")) {
        return openUploads.delete(key) ? { status: 204 } : NO_SUCH_UPLOAD;
      }
      if (request.method === "DELETE") {
        objects.delete(key);
        return { status: 204 };
      }

      return { status: 400 };
    },
    nextMultipartSize,
    objects,
    openUploads,
  };
};

export const withS3 = {
  s3AccessKeyId: Option.some(Redacted.make("AKIA_TEST_ACCESS_KEY")),
  s3Bucket: S3_BUCKET,
  s3Endpoint: Option.some(S3_ORIGIN),
  s3PublicBaseUrl: Option.some(CDN_ORIGIN),
  s3Region: "auto",
  s3SecretAccessKey: Option.some(Redacted.make("SECRET_TEST_KEY_0123456789abcdef")),
} as const;

export const withoutS3 = {
  s3AccessKeyId: Option.none(),
  s3Endpoint: Option.none(),
  s3PublicBaseUrl: Option.none(),
  s3SecretAccessKey: Option.none(),
} as const;

/** The whole HTTP surface, worker and in-memory stores, with outbound HTTP answered by `outbound`. */
export const makeMediaServer = (input: {
  readonly checkPostMedia?: boolean;
  readonly config: Parameters<typeof ServerConfigTest>[0];
  readonly onPublish?: (post: PublishPostInput) => Effect.Effect<void, SocialAdapterError>;
  readonly outbound?: (
    request: HttpClientRequest.HttpClientRequest,
  ) => FakeHttpReply | Effect.Effect<FakeHttpReply, HttpClientError>;
}) =>
  Effect.gen(function* () {
    const published: PublishPostInput[] = [];
    const configLayer = ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
      strictDomainSync: true,
      ...input.config,
    });
    const fakeHttp = PublicHttpFake(input.outbound ?? (() => ({ body: "{}", status: 200 })));
    const adapters = Layer.succeed(SocialAdapterRegistry, {
      all: [],
      get: (platform) => ({
        fetchNativePosts: () => Effect.succeed([]),
        platform,
        publish: (post) =>
          Effect.gen(function* () {
            if (input.onPublish !== undefined) {
              yield* input.onPublish(post);
            }
            published.push(post);

            return {
              externalPostId: `ext_${String(published.length)}`,
              liveVerified: true,
              mode: "direct" as const,
              permalink: `https://social.example/${String(published.length)}`,
              platform,
              threadIds: [],
              warnings: [],
            };
          }),
        verifyLive: (_credentials, externalPostId) =>
          Effect.succeed({ externalPostId, platform, publiclyVisible: true, verified: true }),
      }),
    });
    const base = Layer.mergeAll(
      configLayer,
      fakeHttp,
      OperationalStoreMemory,
      Layer.effect(PlatformStore, makeMemoryPlatformStore),
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageLive.pipe(Layer.provide(configLayer)),
      adapters,
      AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, configLayer))),
    );
    const authAndVault = Layer.mergeAll(
      PealBetterAuthLive.pipe(Layer.provide(base)),
      TokenVaultLive.pipe(Layer.provide(base)),
    );
    const infra = Layer.mergeAll(
      base,
      authAndVault,
      AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(base, authAndVault))),
      AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
    );
    const externals = Layer.mergeAll(
      input.checkPostMedia === false ? SessionWithoutMediaCheck : SessionLive,
      ErasureCascadeLive,
      ReconnectAlertsLive,
      makePaymentProviderMemory().layer,
      PublishDispatcherLive,
      makeAdExecutorMemory().layer,
    ).pipe(Layer.provide(infra));
    const runtime = makePealRuntimeInMemory({ manual: true });
    const context = yield* Layer.build(
      Layer.mergeAll(infra, externals, runtime.layer.pipe(Layer.provide(externals))),
    );
    const services = Layer.succeedContext(context);
    const { dispose, handler } = HttpRouter.toWebHandler(
      PealFullServerRoutes.pipe(Layer.provide(services)),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    const request = (
      path: string,
      {
        body,
        key,
        method,
      }: { readonly body?: Schema.Json; readonly key: string; readonly method: string },
    ) =>
      Effect.promise(() =>
        handler(
          new Request(`https://api.peal.example${path}`, {
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
            headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
            method,
          }),
        ),
      );

    return { handler, published, request, runtime, services };
  });

/** A workspace with one owner session and one API key holding exactly `scopes`. */
export const seedWorkspaceWithKey = (input: {
  /** The owner's id, for a person with several workspaces. */
  readonly owner?: string;
  readonly scopes: readonly ApiScope[];
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const wsId = WorkspaceId.make(input.workspaceId);
    const ownerId = UserId.make(input.owner ?? `usr_${input.workspaceId}`);
    const email = "owner@peal.example";
    const personToken = `tok_person_${input.workspaceId}`;
    const ownerToken = `tok_owner_${input.workspaceId}`;
    const apiKey = `peal_sk_${input.workspaceId}`;
    yield* auth.registerSession({ email, secondFactor: true, token: personToken, userId: ownerId });
    yield* auth.registerSession({
      email,
      role: "owner",
      secondFactor: true,
      token: ownerToken,
      userId: ownerId,
      workspaceId: wsId,
    });
    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make(`key_${input.workspaceId}`),
      revoked: false,
      role: "owner",
      scopes: [...input.scopes],
      secret: apiKey,
      userId: ownerId,
      workspaceId: wsId,
    });
    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Media workspace",
        ownerId,
        slug: input.workspaceId.replaceAll("_", "-"),
        timeZone: TimeZone.make("UTC"),
        workspaceId: wsId,
      }),
      { headers: Headers.fromInput({ authorization: `Bearer ${personToken}` }) },
    );

    return {
      apiKey,
      ownerHeaders: Headers.fromInput({ authorization: `Bearer ${ownerToken}` }),
      ownerId,
      wsId,
    };
  });
