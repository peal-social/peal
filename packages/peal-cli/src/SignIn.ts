import * as Command from "effect/cli/Command";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

/** The command line's OAuth client, which every Peal server registers under this id. */
export const cliClientId = "peal-cli";

/** The device authorization grant (RFC 8628). */
const deviceGrant = "urn:ietf:params:oauth:grant-type:device_code";

/** What the command line asks for: renewing its sign-in, and every workspace scope. */
const scope = "offline_access workspace:read workspace:write workspace:publish workspace:ads";

/** Where Peal Cloud answers. A self-hosted server, or a local one, is named with `PEAL_URL`. */
export const defaultServerUrl = "https://app.peal.social";

/** The server's address, from `PEAL_URL`, Peal Cloud by default. */
export const serverUrl = Config.String("PEAL_URL").pipe(
  Config.withDefault(defaultServerUrl),
  Config.map((url) => new URL(url).origin),
);

/** One saved sign-in to one server: its OAuth tokens. */
const Saved = Schema.Struct({
  accessToken: Schema.String,
  refreshToken: Schema.optionalKey(Schema.String),
  expiresAt: Schema.DateTimeUtcFromString,
  scope: Schema.String,
  resource: Schema.String,
});
type Saved = typeof Saved.Type;

/** The file of sign-ins: one per server, by its address. */
const CredentialsFile = Schema.fromJsonString(
  Schema.Struct({ version: Schema.Literal(1), servers: Schema.Record(Schema.String, Saved) }),
);
type CredentialsFile = typeof CredentialsFile.Type;

const empty: CredentialsFile = { version: 1, servers: {} };

/** Only the person may read the tokens, or list the folder that holds them. */
const fileMode = 0o600;
const directoryMode = 0o700;

/**
 * Where the sign-ins are saved: `PEAL_CONFIG_DIR`, else a `peal` folder in
 * `XDG_CONFIG_HOME`, else in `~/.config`.
 */
const credentialsPath = Effect.gen(function* () {
  const path = yield* Path.Path;
  const directory = yield* Config.String("PEAL_CONFIG_DIR").pipe(
    Config.orElse(() => Config.map(Config.String("XDG_CONFIG_HOME"), (home) => path.join(home, "peal"))),
    Config.orElse(() => Config.map(Config.String("HOME"), (home) => path.join(home, ".config", "peal"))),
  );
  return { directory, file: path.join(directory, "credentials.json") };
});

const readFile = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { file } = yield* credentialsPath;
  if (!(yield* fs.exists(file))) return empty;
  return yield* fs.readFileString(file).pipe(Effect.flatMap(Schema.decodeEffect(CredentialsFile)));
});

const writeFile = (contents: CredentialsFile) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { directory, file } = yield* credentialsPath;
    yield* fs.makeDirectory(directory, { recursive: true, mode: directoryMode });
    yield* fs.writeFileString(file, yield* Schema.encodeEffect(CredentialsFile)(contents), { mode: fileMode });
    // A file written before keeps its mode: set it again.
    yield* fs.chmod(file, fileMode);
  });

const TokenAnswer = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.optional(Schema.String),
  expires_in: Schema.Number,
  scope: Schema.optional(Schema.String),
});

const ErrorAnswer = Schema.Struct({ error: Schema.String });

const DeviceAnswer = Schema.Struct({
  device_code: Schema.String,
  user_code: Schema.String,
  verification_uri: Schema.String,
  verification_uri_complete: Schema.optional(Schema.String),
  interval: Schema.optional(Schema.Number),
  expires_in: Schema.Number,
});

const ResourceAnswer = Schema.Struct({ resource: Schema.String });

/** A form posted to the server, its answer's status and JSON. */
const post = (url: string, form: Record<string, string>) =>
  HttpClient.execute(HttpClientRequest.post(url).pipe(HttpClientRequest.bodyUrlParams(form))).pipe(
    Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))),
  );

const savedFrom = (answer: typeof TokenAnswer.Type, resource: string, previous?: Saved) =>
  Effect.map(DateTime.now, (now) => ({
    accessToken: answer.access_token,
    ...(answer.refresh_token !== undefined
      ? { refreshToken: answer.refresh_token }
      : previous?.refreshToken !== undefined
        ? { refreshToken: previous.refreshToken }
        : {}),
    expiresAt: DateTime.add(now, { seconds: answer.expires_in }),
    scope: answer.scope ?? previous?.scope ?? scope,
    resource,
  }));

/** Signed in at a terminal and refused or abandoned. */
export class SignInFailed extends Schema.TaggedError<SignInFailed>()("SignInFailed", { reason: Schema.String }) {}

/**
 * `peal login`: signs this terminal in with the device authorization
 * grant. It shows a code, which the person enters on the web app's page
 * (`/device`) while signed in there, then waits for their approval and
 * saves the tokens, for this server, in a file only they may read.
 */
export const login = Command.make("login", {}, () =>
  Effect.gen(function* () {
    const base = yield* serverUrl;
    // The HTTP API's own address as the server names it, for the token's audience.
    const metadata = yield* HttpClient.get(`${base}/.well-known/oauth-protected-resource/api`).pipe(
      Effect.flatMap((response) => response.json),
      Effect.flatMap(Schema.decodeUnknownEffect(ResourceAnswer)),
    );
    const resource = metadata.resource;
    const started = yield* post(`${base}/api/auth/device/code`, { client_id: cliClientId, scope, resource });
    const device = yield* Schema.decodeUnknownEffect(DeviceAnswer)(started.body).pipe(
      Effect.mapError(() => new SignInFailed({ reason: `the server refused to start a sign-in (${started.status})` })),
    );
    yield* Console.log(
      `Open ${device.verification_uri_complete ?? device.verification_uri} and enter the code ${device.user_code}.`,
    );
    const interval = Math.max(device.interval ?? 5, 1);
    const asked = { grant_type: deviceGrant, device_code: device.device_code, client_id: cliClientId, resource };
    const answer = yield* post(`${base}/api/auth/oauth2/token`, asked).pipe(
      Effect.flatMap(({ body }) => {
        const tokens = Schema.decodeUnknownOption(TokenAnswer)(body);
        if (Option.isSome(tokens)) return Effect.succeed(tokens.value);
        const error = Option.getOrElse(
          Option.map(Schema.decodeUnknownOption(ErrorAnswer)(body), (e) => e.error),
          () => "unknown",
        );
        return Effect.fail(new SignInFailed({ reason: error }));
      }),
      Effect.retry({
        while: (e) => e._tag === "SignInFailed" && (e.reason === "authorization_pending" || e.reason === "slow_down"),
        schedule: Schedule.spaced(`${interval} seconds`),
        times: Math.ceil(device.expires_in / interval),
      }),
    );
    const file = yield* readFile.pipe(Effect.orElseSucceed(() => empty));
    yield* writeFile({ ...file, servers: { ...file.servers, [base]: yield* savedFrom(answer, resource) } });
    yield* Console.log(`Signed in to ${base}.`);
  }).pipe(Effect.provide(FetchHttpClient.layer)),
).pipe(Command.withDescription("Signs this terminal in to the server PEAL_URL names: it shows a code to enter in the web app."));

/** `peal logout`: forgets this server's saved sign-in, and asks the server to revoke its refresh token. */
export const logout = Command.make("logout", {}, () =>
  Effect.gen(function* () {
    const base = yield* serverUrl;
    const file = yield* readFile.pipe(Effect.orElseSucceed(() => empty));
    const saved = file.servers[base];
    if (saved === undefined) return yield* Console.log(`Not signed in to ${base}.`);
    if (saved.refreshToken !== undefined) {
      yield* post(`${base}/api/auth/oauth2/revoke`, {
        token: saved.refreshToken,
        token_type_hint: "refresh_token",
        client_id: cliClientId,
      }).pipe(Effect.ignore);
    }
    const { [base]: _, ...others } = file.servers;
    yield* writeFile({ ...file, servers: others });
    yield* Console.log(`Signed out of ${base}.`);
  }).pipe(Effect.provide(FetchHttpClient.layer)),
).pipe(Command.withDescription("Forgets this terminal's sign-in to the server PEAL_URL names."));

/**
 * The saved access token for the server, renewed with its refresh token
 * when it ends within a minute, and saved again. None when this terminal
 * is not signed in, or its sign-in can no longer be renewed.
 */
export const savedAccessToken = Effect.gen(function* () {
  const base = yield* serverUrl;
  const file = yield* readFile;
  const saved = file.servers[base];
  if (saved === undefined) return Option.none<Redacted.Redacted<string>>();
  const now = yield* DateTime.now;
  if (DateTime.isGreaterThan(saved.expiresAt, DateTime.add(now, { minutes: 1 }))) {
    return Option.some(Redacted.make(saved.accessToken));
  }
  if (saved.refreshToken === undefined) return Option.none<Redacted.Redacted<string>>();
  const renewed = yield* post(`${base}/api/auth/oauth2/token`, {
    grant_type: "refresh_token",
    refresh_token: saved.refreshToken,
    client_id: cliClientId,
    resource: saved.resource,
  }).pipe(Effect.flatMap(({ body }) => Schema.decodeUnknownEffect(TokenAnswer)(body)));
  const next = yield* savedFrom(renewed, saved.resource, saved);
  yield* writeFile({ ...file, servers: { ...file.servers, [base]: next } });
  return Option.some(Redacted.make(next.accessToken));
}).pipe(
  Effect.provide(FetchHttpClient.layer),
  Effect.orElseSucceed(() => Option.none<Redacted.Redacted<string>>()),
);

/**
 * The credential each call carries, as a bearer token: `PEAL_API_KEY` when
 * set, which a script uses, else this terminal's saved sign-in. Neither
 * sends none, and the server answers Unauthorized.
 */
export const credential = Effect.gen(function* () {
  const key = yield* Config.option(Config.Redacted("PEAL_API_KEY"));
  if (Option.isSome(key)) return key;
  return yield* savedAccessToken;
});
