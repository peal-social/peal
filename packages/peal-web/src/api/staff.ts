import { Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { serverUrl } from "#api/server-url.ts";
import { StaffRefused } from "#api/staff-refused.ts";
import { StaffUnreachable } from "#api/staff-unreachable.ts";

// The staff's calls, each model's `StaffApi` as the server publishes it
// over plain HTTP (peal-server's `StaffServerApi`, `DomainHttp.toHttpApi`):
// `/staff/<model>/<call>`. A command is `POST /<Command>` with
// `{ commandId, input, consistency }`, answering `{ reply, … }`; a query
// is `QUERY /<Query>` with `{ input, after, take }`; a view's state is
// `GET /<View>/<key>`. A refusal answers its `_tag` and data at its
// status. The browser reaches them on the app's own origin under
// `/api/staff/`, which src/proxy.ts forwards to `/staff/` (`serverPathOf`),
// and sends only commands; the app's server reads them straight from
// PEAL_API_URL with the visitor's cookie. The session is the cookie:
// staff in their own session, naming no workspace. The published groups
// carry no types of their own (the Api's calls are named at run time), so
// each answer is decoded here with the model's own schemas.

/** The models whose `StaffApi` the server publishes, by their path. */
export type StaffModel =
  | "access"
  | "audit-logs"
  | "billing"
  | "legal"
  | "publishing"
  | "short-links"
  | "webhooks";

export { StaffRefused } from "#api/staff-refused.ts";

export { StaffUnreachable } from "#api/staff-unreachable.ts";

export type StaffFailure = StaffRefused | StaffUnreachable;

const decodeTag = Schema.decodeUnknownOption(Schema.Struct({ _tag: Schema.String }));

/** Where the calls go, and the cookie they carry when the app's server makes them. */
interface Target {
  readonly base: string;
  readonly cookie: string | null;
}

const call = <A>(
  target: Target,
  request: HttpClientRequest.HttpClientRequest,
  success: Schema.Decoder<A>,
): Effect.Effect<A, StaffFailure> =>
  Effect.gen(function* staffCall() {
    const client = yield* HttpClient.HttpClient;

    const sent =
      target.cookie === null
        ? request
        : request.pipe(HttpClientRequest.setHeader("cookie", target.cookie));

    const response = yield* client.execute(sent);

    const body: unknown = yield* response.json.pipe(Effect.orElseSucceed(() => null));

    if (response.status >= 300) {
      return yield* new StaffRefused({
        status: response.status,
        tag: decodeTag(body).pipe(
          Option.match({ onNone: () => "Unknown", onSome: ({ _tag }) => _tag }),
        ),
      });
    }

    // The wire's JSON, as the Domain protocol writes it (instants as ISO
    // strings), into the model's own types.
    return yield* Schema.decodeUnknownEffect(Schema.toCodecJson(success))(body);
  }).pipe(
    Effect.catchIf(
      (failure) => !(failure instanceof StaffRefused),
      (cause) => Effect.fail(new StaffUnreachable({ cause })),
    ),
    Effect.provide(FetchHttpClient.layer),
  );

const urlOf = (target: Target, model: StaffModel, path: string) =>
  `${target.base}/staff/${model}/${path}`;

/** A staff command, sent once under `commandId`: its reply. */
export const staffCommand = <A>(
  target: Target,
  options: {
    readonly commandId: string;
    readonly input: unknown;
    readonly model: StaffModel;
    readonly name: string;
    readonly reply: Schema.Decoder<A>;
  },
) =>
  call(
    target,
    HttpClientRequest.post(urlOf(target, options.model, options.name)).pipe(
      HttpClientRequest.bodyJsonUnsafe({
        commandId: options.commandId,
        consistency: "strong",
        input: options.input,
      }),
    ),
    Schema.Struct({ reply: options.reply }),
  ).pipe(Effect.map(({ reply }) => reply));

/** A query's body: its input, and where its page starts and how long it is. */
interface QueryBody {
  readonly after?: string;
  readonly input: unknown;
  readonly take?: number;
}

// A query's body, `after` and `take` only when given.
const queryBodyOf = (options: {
  readonly after?: string | undefined;
  readonly input: unknown;
  readonly take?: number;
}): QueryBody => {
  const paged: QueryBody =
    options.after === undefined
      ? { input: options.input }
      : { after: options.after, input: options.input };

  return options.take === undefined ? paged : { ...paged, take: options.take };
};

/** A staff query's answer; `after` and `take` for a paged one. */
export const staffQuery = <A>(
  target: Target,
  options: {
    readonly after?: string | undefined;
    readonly input: unknown;
    readonly model: StaffModel;
    readonly name: string;
    readonly success: Schema.Decoder<A>;
    readonly take?: number;
  },
) =>
  call(
    target,
    HttpClientRequest.query(urlOf(target, options.model, options.name)).pipe(
      HttpClientRequest.bodyJsonUnsafe(queryBodyOf(options)),
    ),
    options.success,
  );

/** A staff view's state at `key`, or null for a key it holds nothing for. */
export const staffView = <A>(
  target: Target,
  options: {
    readonly key: string;
    readonly model: StaffModel;
    readonly name: string;
    readonly state: Schema.Decoder<A>;
  },
) =>
  call(
    target,
    HttpClientRequest.get(
      urlOf(target, options.model, `${options.name}/${encodeURIComponent(options.key)}`),
    ),
    Schema.NullOr(options.state),
  );

/**
 * A read of the server's own staff routes beside the models' (`GET
 * /staff/users`, `/staff/users/<id>`: accounts are sign-in's, no model's),
 * its answer decoded with `success`.
 */
export const staffGet = <A>(
  target: Target,
  options: { readonly path: string; readonly success: Schema.Decoder<A> },
) => call(target, HttpClientRequest.get(`${target.base}/staff/${options.path}`), options.success);

/**
 * An action of the server's own staff routes beside the models' (`POST
 * /staff/users/<id>/ban`, `/staff/impersonation/stop`: accounts are
 * sign-in's, no model's), `body` sent as JSON, its answer decoded with
 * `success`.
 */
export const staffPost = <A>(
  target: Target,
  options: {
    readonly body: unknown;
    readonly path: string;
    readonly success: Schema.Decoder<A>;
  },
) =>
  call(
    target,
    HttpClientRequest.post(`${target.base}/staff/${options.path}`).pipe(
      HttpClientRequest.bodyJsonUnsafe(options.body),
    ),
    options.success,
  );

/**
 * An update on the server's own staff routes beside the models' (`PUT
 * /staff/rate-limits/<workspaceId>`), `body` sent as JSON, its answer decoded
 * with `success`.
 */
export const staffPut = <A>(
  target: Target,
  options: {
    readonly body: unknown;
    readonly path: string;
    readonly success: Schema.Decoder<A>;
  },
) =>
  call(
    target,
    HttpClientRequest.put(`${target.base}/staff/${options.path}`).pipe(
      HttpClientRequest.bodyJsonUnsafe(options.body),
    ),
    options.success,
  );

/** Where the browser sends staff commands: its own origin, under `/api`. */
export const browserStaff = (): Target => ({
  base: globalThis.location === undefined ? "/api" : `${globalThis.location.origin}/api`,
  cookie: null,
});

/** Where the app's server reads staff calls: PEAL_API_URL, as its visitor. */
export const serverStaff = (cookie: string) =>
  serverUrl.pipe(Effect.map((base): Target => ({ base: base.replace(/\/+$/u, ""), cookie })));
