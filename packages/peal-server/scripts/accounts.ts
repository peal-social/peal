/**
 * Made-up accounts on a served server, over its public routes only: sign a
 * person up as the web app's form does, open their workspace over the
 * access model's Domain protocol, and issue an API key. For the scripts
 * that drive a deployed stack (`drive.ts`, `key.ts`).
 */
import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Cookies from "effect/http/Cookies";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ScriptFailed } from "./ScriptFailed.ts";

/** The origin a browser on `url` sends, which the server trusts when `url` is its `PUBLIC_URL`. */
export const originOf = (url: string): string => new URL(url).origin;

/** Someone signed up: their id, and the headers their browser sends in their workspace. */
export interface Owner {
  readonly userId: string;
  readonly headers: globalThis.Record<string, string>;
}

const Json = Schema.fromJsonString(Schema.Json);

/** An answer's body as JSON, or as its text when it is not JSON. */
const bodyOf = (text: string) =>
  Schema.decodeEffect(Json)(text).pipe(Effect.orElseSucceed((): Schema.Json => text));

/** A JSON value as text, for a message. */
const shown = (value: Schema.Json) => Schema.encodeEffect(Json)(value).pipe(Effect.orDie);

const SignedUp = Schema.Struct({
  user: Schema.optional(Schema.Struct({ id: Schema.optional(Schema.String) })),
});

const Issued = Schema.Struct({ key: Schema.optional(Schema.String) });

/** Signs `name` up and keeps the session cookie. */
const signUp = (url: string, name: string) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.execute(
      HttpClientRequest.post(`${url}/api/auth/sign-up/email`, {
        headers: { origin: originOf(url) },
      }).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          name,
          email: `${name}@example.test`,
          password: "synthetic-password-for-scripts",
        }),
      ),
    );
    const text = yield* response.text;
    const body = yield* bodyOf(text);
    const id = Option.flatMap(Schema.decodeUnknownOption(SignedUp)(body), (answer) =>
      Option.fromUndefinedOr(answer.user?.id),
    );
    if (response.status !== 200 || Option.isNone(id)) {
      return yield* ScriptFailed.make({
        message: `sign-up answered ${response.status}: ${yield* shown(body)}`,
      });
    }

    return { userId: id.value, cookie: Cookies.toCookieHeader(response.cookies) };
  });

/**
 * An HTTP client that sends `headers` (the session cookie and the origin)
 * with every request, as a browser does. A session cookie given per call
 * to a Domain client travels inside the RPC message instead, where the
 * server does not take it as the browser's: it answers Unauthorized.
 */
export const asBrowser = (headers: globalThis.Record<string, string>) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.map(HttpClient.HttpClient, (client) =>
      client.pipe(HttpClient.mapRequest(HttpClientRequest.setHeaders(headers))),
    ),
  ).pipe(Layer.provide(FetchHttpClient.layer));

/** A workspace's slug from its id: lower case, other characters as hyphens, 48 at most. */
const slugOf = (id: string) =>
  Slug.make(
    id
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/gu, "-")
      .replaceAll(/^-+|-+$/gu, "")
      .slice(-48)
      .replace(/^-+/u, ""),
  );

/** A new person, owner of the new workspace `id`, acting in it from their browser. */
export const openWorkspace = (url: string, name: string, id: string) =>
  Effect.gen(function* () {
    const person = yield* signUp(url, name);
    const headers = { cookie: person.cookie, origin: originOf(url) };
    yield* Effect.gen(function* () {
      const access = yield* AccessApi.Client;
      yield* access.CreateWorkspace(
        { workspaceId: WorkspaceId.make(id), name: `Workspace ${id}`, slug: slugOf(id) },
        { consistency: "strong" },
      );
    }).pipe(
      Effect.provide(
        AccessApi.layerClient.pipe(
          Layer.provide(Domain.protocolHttp(`${url}/rpc/access`)),
          Layer.provide(asBrowser(headers)),
        ),
      ),
    );

    const owner: Owner = { userId: person.userId, headers: { ...headers, "peal-workspace": id } };
    return owner;
  });

const isJsonObject = (value: Schema.Json): value is Schema.JsonObject => Predicate.isObject(value);

/** An API key `owner` issues in their workspace, holding `permissions`: its secret. */
export const issueKey = (
  url: string,
  owner: Owner,
  name: string,
  permissions: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.execute(
      HttpClientRequest.post(`${url}/api/keys`, { headers: owner.headers }).pipe(
        HttpClientRequest.bodyJsonUnsafe({ name, permissions }),
      ),
    );
    const text = yield* response.text;
    const body = yield* bodyOf(text);
    const key = Option.flatMap(Schema.decodeUnknownOption(Issued)(body), (answer) =>
      Option.fromUndefinedOr(answer.key),
    );
    if (response.status !== 201 || Option.isNone(key)) {
      // Never the key itself, should one come with a refusal.
      const withoutKey: Schema.Json = isJsonObject(body)
        ? Record.filter(body, (_, field) => field !== "key")
        : body;
      return yield* ScriptFailed.make({
        message: `issuing a key answered ${response.status}: ${yield* shown(withoutKey)}`,
      });
    }

    return key.value;
  });
