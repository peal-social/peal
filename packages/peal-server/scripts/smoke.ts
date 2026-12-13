/**
 * A stage's smoke test, safe on any stage: it uses no test route and no
 * fake, only what a person and a script do, and leaves nothing behind but
 * one made-up account and its empty workspace.
 *
 * 1. A person signs up. Where the stage requires a confirmed address, a
 *    sign-in is refused until then, the confirmation mail is read from the
 *    stage's mail catcher (Mailpit's API), and its link's token is posted
 *    back as the web app's page does.
 * 2. They sign in, open a workspace and issue an API key.
 *
 * A stage without a mail catcher (production, which sends through Resend)
 * is checked without one: the made-up person signs up at
 * `delivered+<run>@resend.dev`, Resend's own address that accepts every
 * mail and reaches no one (`PEAL_SMOKE_EMAIL` names another), the sign-up
 * must answer 200 and the sign-in be refused until the address is
 * confirmed, which only the mail's link does. The steps after it run with
 * `PEAL_SMOKE_KEY`, a key of a workspace kept for this (`member:read`,
 * `media:read`, `media:upload`, `media:delete`: `smokeKeyPermissions`),
 * from the environment, never printed; without it they are skipped, and
 * said so. Production's is kept in Proton Pass:
 * `sh packages/peal-stacks/stages/app/scripts/production.sh smoke` runs it.
 * 3. With the key, a PNG is uploaded through the public API to its signed
 *    address (the bucket's), completed and probed until ready, then
 *    deleted; the file then reads as not found. With `PEAL_S3_*` in the
 *    environment (a server's bucket), the object is also checked in the
 *    bucket under the stage's prefix, there before and gone after.
 * 4. The server's own answers: `/api/ready`, the sign-in settings, an
 *    unknown short link's `{"code":"not_found"}`, under `SHORT_LINK_BASE`
 *    where the stage serves its short links on a name of their own
 *    (production's `https://peal.link`), else under the Api's `/l/`.
 *
 *     bun scripts/smoke.ts <api url> [mail catcher url] [public origin]
 *
 * Through the operators' door: `bun scripts/smoke.ts
 * http://127.0.0.1:13000 http://127.0.0.1:13002 https://sandbox.peal.social`
 * (the door answers as at the public name, so the origin is the stage's
 * `PUBLIC_URL`). On a developer's stage, its Api's URL is enough. On
 * production: `PEAL_SMOKE_KEY=… SHORT_LINK_BASE=https://peal.link bun
 * scripts/smoke.ts https://app.peal.social`. Exits 1 if a check failed. Prints no secret,
 * cookie or token.
 */
import * as Domain from "@alchemy.run/domain";
import * as S3 from "@distilled.cloud/s3";
import { Credentials } from "@distilled.cloud/s3/Credentials";
import { Endpoint } from "@distilled.cloud/s3/Endpoint";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as Cookies from "effect/http/Cookies";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { smokeKeyPermissions, smokeSettings } from "./smoke-settings.ts";

// Bun runs it; the package carries no Node or Bun types.
declare const process: {
  readonly argv: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string | undefined>>;
  exitCode: number | undefined;
};

const givenKey = process.env["PEAL_SMOKE_KEY"];
const password = "synthetic-password-for-scripts";

let failures = 0;
const check = <T>(name: string, ok: boolean, detail?: T) =>
  Effect.suspend(() => {
    if (!ok) failures += 1;
    return Console.log(
      `${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${Formatter.formatJson(detail)}`}`,
    );
  });
const cookieOf = (response: HttpClientResponse.HttpClientResponse) =>
  Cookies.toCookieHeader(response.cookies);
const isOk = (response: HttpClientResponse.HttpClientResponse) =>
  response.status >= 200 && response.status < 300;

const JsonText = Schema.fromJsonString(Schema.Json);

/** An answer's body as JSON, as its text when it is no JSON, `null` when empty. */
const json = (response: HttpClientResponse.HttpClientResponse) =>
  Effect.gen(function* () {
    const text = yield* response.text;
    // Read as anything: the checks look into it as they please.
    const read: any =
      text === ""
        ? null
        : yield* Schema.decodeEffect(JsonText)(text).pipe(Effect.orElseSucceed(() => text));

    return read;
  });

/** The 1×1 PNG uploaded, made up. */
const png = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);

const smoke = Effect.gen(function* () {
  // Without a mail catcher the mail goes out for real: to Resend's address that accepts it and reaches no one.
  const startedAt = yield* Clock.currentTimeMillis;
  const { url, mail, origin, run, email, unknownShortLink } = smokeSettings(
    process.argv.slice(2),
    process.env,
    startedAt,
  );
  const get = (address: string, headers: Record<string, string> = {}) =>
    HttpClient.execute(HttpClientRequest.get(address, { headers }));
  const post = <T>(path: string, body: T, headers: Record<string, string> = {}) =>
    HttpClient.execute(
      HttpClientRequest.post(`${url}${path}`, {
        headers: { origin, "content-type": "application/json", ...headers },
      }).pipe(HttpClientRequest.bodyJsonUnsafe(body)),
    );

  // 4, first: the server answers.
  yield* check("the server is ready", (yield* get(`${url}/api/ready`)).status === 204);
  const settings = yield* get(`${url}/api/sign-in-settings`);
  const told = yield* json(settings);
  yield* check(
    "the sign-in settings are told",
    settings.status === 200 && (told?.signUp === "open" || told?.signUp === "invitation"),
    told,
  );
  const unknown = yield* get(unknownShortLink);
  const unknownBody = yield* json(unknown);
  yield* check(
    "an unknown short link answers 404 not_found",
    unknown.status === 404 && unknownBody?.code === "not_found",
    unknown.status,
  );

  // 1. Sign up, and confirm the address where the stage requires it.
  const signUp = yield* post("/api/auth/sign-up/email", { name: `owner-${run}`, email, password });
  yield* check("sign-up answers 200", signUp.status === 200, signUp.status);
  let signIn = yield* post("/api/auth/sign-in/email", { email, password });
  if (signIn.status === 403)
    yield* check("sign-in is refused before the address is confirmed", true);
  if (signIn.status === 403 && mail !== undefined) {
    let token: string | undefined;
    for (let attempt = 0; attempt < 30 && token === undefined; attempt++) {
      const searchResponse = yield* get(
        `${mail}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
      );
      const found = yield* json(searchResponse);
      const message = found?.messages?.[0];
      if (message === undefined) {
        yield* Effect.sleep("1 second");
        continue;
      }
      yield* check(
        "one mail went to the address",
        found.messages.length === 1,
        found.messages.length,
      );
      const messageResponse = yield* get(`${mail}/api/v1/message/${message.ID}`);
      const body = yield* json(messageResponse);
      token = /confirm-email\?token=([^\s"&>]+)/u.exec(String(body?.Text ?? ""))?.[1];
    }
    yield* check("the mail holds a confirmation link", token !== undefined);
    const confirmed = yield* post("/api/auth/confirm-email", {
      token: decodeURIComponent(token ?? ""),
    });
    yield* check("the confirmation answers 200", confirmed.status === 200, confirmed.status);
    signIn = yield* post("/api/auth/sign-in/email", { email, password });
  }
  const signedIn = signIn.status === 200;
  if (mail !== undefined || signedIn) {
    yield* check("sign-in answers 200", signedIn, signIn.status);
    yield* check(
      "sign-in sets the last sign-in cookie",
      cookieOf(signIn).includes("peal.last-sign-in=email"),
    );
  } else if (signIn.status !== 403) {
    yield* check("sign-in is refused before the address is confirmed", false, signIn.status);
  }
  if (!signedIn && givenKey === undefined) {
    yield* Console.log(
      "skipped: the workspace, the key and the file (no mail catcher to confirm the address, and no PEAL_SMOKE_KEY)",
    );
    yield* Console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
    return;
  }
  const cookie = cookieOf(signIn);

  // 2. A workspace, and a key in it: the given one, else made by the person who signed in.
  let workspaceId = `ws-${run}`;

  const openWorkspace = Effect.gen(function* () {
    // Over the Domain protocol, as the web app sends it: the cookie on the HTTP request.
    const asBrowser = Layer.effect(
      HttpClient.HttpClient,
      Effect.map(HttpClient.HttpClient, (client) =>
        client.pipe(HttpClient.mapRequest(HttpClientRequest.setHeaders({ cookie, origin }))),
      ),
    ).pipe(Layer.provide(FetchHttpClient.layer));
    return yield* Effect.gen(function* () {
      const access = yield* AccessApi.Client;
      yield* access.CreateWorkspace(
        {
          workspaceId: WorkspaceId.make(workspaceId),
          name: `Workspace ${run}`,
          slug: Slug.make(`ws-${run}`),
        },
        { consistency: "strong" },
      );
    }).pipe(
      Effect.provide(
        AccessApi.layerClient.pipe(
          Layer.provide(Domain.protocolHttp(`${url}/rpc/access`)),
          Layer.provide(asBrowser),
        ),
      ),
      Effect.match({ onFailure: (error) => String(error), onSuccess: () => "opened" }),
    );
  });

  const issueKey = Effect.gen(function* () {
    const keyResponse = yield* post(
      "/api/keys",
      { name: "Smoke", permissions: smokeKeyPermissions },
      { cookie, "peal-workspace": workspaceId },
    );
    const issued: string | undefined = (yield* json(keyResponse))?.key;
    yield* check(
      "a key is issued",
      keyResponse.status === 201 && issued !== undefined,
      keyResponse.status,
    );

    return issued;
  });

  const opened = signedIn ? yield* openWorkspace : "given";
  if (signedIn) yield* check("a workspace is opened", opened === "opened", opened);
  const key = signedIn ? yield* issueKey : givenKey;
  if (!signedIn) {
    const workspaceResponse = yield* get(`${url}/api/v1/workspace`, {
      authorization: `Bearer ${givenKey}`,
    });
    const workspace = yield* json(workspaceResponse);
    yield* check(
      "the given key reads its workspace",
      Predicate.isString(workspace?.id),
      workspace?.code,
    );
    workspaceId = String(workspace?.id ?? "");
  }
  const bearer = { authorization: `Bearer ${key}` };

  // 3. An image through the public API, into the stage's bucket, then deleted.
  const made = yield* post(
    "/api/v1/media",
    { contentType: "image/png", byteSize: png.byteLength, fileName: "synthetic.png" },
    bearer,
  );
  const media = yield* json(made);
  yield* check("a file is created", made.status === 200 || made.status === 201, made.status);
  const mediaId: string = media?.media?.id ?? "";
  const request = media?.upload?.requests?.[0]?.request;
  const sent = yield* HttpClient.execute(
    HttpClientRequest.put(request?.url ?? `${url}/missing`).pipe(
      HttpClientRequest.bodyUint8Array(png),
      // The signed headers last: their content type, where they sign one, is the one sent.
      HttpClientRequest.setHeaders(request?.headers ?? {}),
    ),
  );
  yield* check("the image is sent to its signed address", isOk(sent), sent.status);
  const completed = yield* post(`/api/v1/media/${mediaId}/complete`, {}, bearer);
  yield* check("the upload is completed", isOk(completed), completed.status);
  let status = "";
  for (let attempt = 0; attempt < 60 && status !== "ready"; attempt++) {
    const mediaResponse = yield* get(`${url}/api/v1/media/${mediaId}`, bearer);
    const mediaStatus = yield* json(mediaResponse);
    status = mediaStatus?.status ?? "";
    if (status !== "ready") yield* Effect.sleep("500 millis");
  }
  yield* check("the file is probed from the bucket and ready", status === "ready", status);

  // Where the stage's bucket is given, the object itself, under its prefix.
  const env = process.env;
  const bucket = env["PEAL_S3_BUCKET"];
  const inBucket =
    bucket === undefined || env["PEAL_S3_ENDPOINT"] === undefined
      ? undefined
      : (present: boolean) =>
          S3.listObjectsV2({
            Bucket: bucket,
            Prefix: `${env["PEAL_S3_KEY_PREFIX"] ?? ""}media/${workspaceId}/`,
          }).pipe(
            Effect.map((listed) => (listed.KeyCount ?? 0) > 0 === present),
            Effect.provide([
              FetchHttpClient.layer,
              Layer.succeed(Endpoint, Effect.succeed(env["PEAL_S3_ENDPOINT"] ?? "")),
              Layer.succeed(
                Credentials,
                Effect.succeed({
                  accessKeyId: Redacted.make(env["PEAL_S3_ACCESS_KEY_ID"] ?? ""),
                  secretAccessKey: Redacted.make(env["PEAL_S3_SECRET_ACCESS_KEY"] ?? ""),
                  sessionToken: undefined,
                  region: env["PEAL_S3_REGION"] ?? "auto",
                }),
              ),
            ]),
          );
  if (inBucket !== undefined) {
    const objectPresent = yield* inBucket(true);
    yield* check("the object is in the bucket under the stage's prefix", objectPresent);
  }

  const deleted = yield* HttpClient.execute(
    HttpClientRequest.delete(`${url}/api/v1/media/${mediaId}`, { headers: bearer }),
  );
  yield* check("the file is deleted", deleted.status === 204, deleted.status);
  const gone = yield* get(`${url}/api/v1/media/${mediaId}`, bearer);
  yield* check("the file then reads as not found", gone.status === 404, gone.status);
  if (inBucket !== undefined) {
    let away = false;
    for (let attempt = 0; attempt < 60 && !away; attempt++) {
      away = yield* inBucket(false);
      if (!away) yield* Effect.sleep("1 second");
    }
    yield* check("the server deletes the object from the bucket", away);
  }

  yield* Console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
  yield* Console.log(`workspace ${workspaceId}`);
});

smoke.pipe(
  Effect.tap(() =>
    Effect.sync(() => {
      if (failures !== 0) process.exitCode = 1;
    }),
  ),
  Effect.provide(FetchHttpClient.layer),
  NodeRuntime.runMain,
);
