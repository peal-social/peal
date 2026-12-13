import * as Command from "effect/cli/Command";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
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

/**
 * One saved sign-in to one server: its OAuth tokens, and the id `peal
 * login` gave it, which its renewals keep (absent from a file written
 * before it), so a renewal tells a newer token of the same sign-in from
 * another sign-in.
 */
const Saved = Schema.Struct({
  accessToken: Schema.String,
  refreshToken: Schema.optionalKey(Schema.String),
  expiresAt: Schema.DateTimeUtcFromString,
  scope: Schema.String,
  resource: Schema.String,
  signIn: Schema.optionalKey(Schema.String),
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
    Config.orElse(() =>
      Config.map(Config.String("XDG_CONFIG_HOME"), (home) => path.join(home, "peal")),
    ),
    Config.orElse(() =>
      Config.map(Config.String("HOME"), (home) => path.join(home, ".config", "peal")),
    ),
  );

  return { directory, file: path.join(directory, "credentials.json") };
});

const readFile = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { file } = yield* credentialsPath;
  const raw = yield* fs.readFileString(file).pipe(
    Effect.asSome,
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeedNone),
  );
  if (Option.isNone(raw)) return empty;
  return yield* Schema.decodeEffect(CredentialsFile)(raw.value);
});

/**
 * Effect's secure randomness over `globalThis.crypto`, the source
 * `crypto.randomUUID` drew from, without asking callers for a service.
 */
const randomUuid = SecureRandom.make(SecureRandom.randomBytesUnsafe).uuidV4();

/**
 * Writes the whole file: to a copy beside it, then renamed over it, so a
 * command reading it meanwhile reads the old file or the new one, never
 * half of one.
 */
const writeFile = (contents: CredentialsFile) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { directory, file } = yield* credentialsPath;
    yield* fs.makeDirectory(directory, { recursive: true, mode: directoryMode });
    const copy = `${file}.${yield* randomUuid}`;
    const encoded = yield* Schema.encodeEffect(CredentialsFile)(contents);
    yield* fs.writeFileString(copy, encoded, {
      mode: fileMode,
    });
    // A umask may have narrowed the mode, never widened it: set it again.
    yield* fs.chmod(copy, fileMode);
    yield* fs.rename(copy, file);
  });

/** A lock left by a command that ended without giving it back is taken after this long. */
const staleLock = Duration.seconds(10);

/** Internal signal that another command raced into the same lock directory. */
class LockContended extends Schema.TaggedError<LockContended, { readonly brand: unique symbol }>()(
  "LockContended",
  {},
) {}

/**
 * Runs `effect` holding the file's lock, a folder beside it that only one
 * command can create: two `peal` commands, at once in two terminals or
 * scripts, change the file one after the other, and neither writes back a
 * copy it read before the other's change.
 *
 * Ownership is recorded in a per-attempt `owner-<uuid>` file inside the lock
 * folder, and folder removals are non-recursive (`rmdir`) after unlinking only
 * an owned or observed stale token file, so a delayed stale-break or delayed
 * release never deletes an active owner's lock.
 */
export const withFileLock = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { directory, file } = yield* credentialsPath;
    yield* fs.makeDirectory(directory, { recursive: true, mode: directoryMode });
    const lock = `${file}.lock`;
    const isStale = (target: string, now: DateTime.Utc) =>
      fs
        .stat(target)
        .pipe(
          Effect.map(
            (info) =>
              Option.isSome(info.mtime) &&
              Duration.isGreaterThan(
                DateTime.distance(DateTime.fromDateUnsafe(info.mtime.value), now),
                staleLock,
              ),
          ),
        );
    const release = (ownerFile: string) =>
      fs
        .remove(ownerFile)
        .pipe(Effect.andThen(fs.remove(lock, { recursive: false })), Effect.ignore);
    const breakIfStale = Effect.gen(function* () {
      const entries = yield* fs.readDirectory(lock);
      const now = yield* DateTime.now;
      if (entries.length === 0) {
        if (yield* isStale(lock, now)) {
          yield* fs.remove(lock, { recursive: false });
        }
        return;
      }
      const staleEntries: Array<string> = [];
      for (const entry of entries) {
        const entryPath = path.join(lock, entry);
        if (!(yield* isStale(entryPath, now))) return;
        staleEntries.push(entryPath);
      }
      let removedAny = false;
      for (const entryPath of staleEntries) {
        const removed = yield* fs.remove(entryPath).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
        if (removed) removedAny = true;
      }
      if (removedAny) {
        yield* fs.remove(lock, { recursive: false });
      }
    }).pipe(Effect.ignore);
    const tryTake = Effect.gen(function* () {
      yield* fs.makeDirectory(lock, { mode: directoryMode });
      const ownerName = `owner-${yield* randomUuid}`;
      const ownerFile = path.join(lock, ownerName);
      yield* fs.writeFileString(ownerFile, "", { mode: fileMode });
      const entries = yield* fs.readDirectory(lock).pipe(Effect.tapError(() => release(ownerFile)));
      if (entries.length !== 1 || entries[0] !== ownerName) {
        yield* release(ownerFile);
        return yield* LockContended.make();
      }

      return ownerFile;
    });
    // Every 20 ms for up to 10 s, past which a lock left behind is stale.
    const take = tryTake.pipe(
      Effect.tapError(() => breakIfStale),
      Effect.retry({ schedule: Schedule.spaced("20 millis"), times: 600 }),
    );
    return yield* Effect.acquireUseRelease(take, () => effect, release);
  });

/**
 * Changes the file under its lock, from what it holds now: `change` gives
 * the file to write, or undefined to leave it, and what to return.
 */
export const changeFile = <A>(
  change: (file: CredentialsFile) => readonly [CredentialsFile | undefined, A],
) =>
  withFileLock(
    Effect.gen(function* () {
      const current = yield* readFile;
      const [next, result] = change(current);
      if (next !== undefined) yield* writeFile(next);

      return result;
    }),
  );

const TokenAnswer = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.optional(Schema.String),
  expires_in: Schema.Finite,
  scope: Schema.optional(Schema.String),
});

const ErrorAnswer = Schema.Struct({ error: Schema.String });

const DeviceAnswer = Schema.Struct({
  device_code: Schema.String,
  user_code: Schema.String,
  verification_uri: Schema.String,
  verification_uri_complete: Schema.optional(Schema.String),
  interval: Schema.optional(Schema.Finite),
  expires_in: Schema.Finite,
});

const ResourceAnswer = Schema.Struct({ resource: Schema.String });

/** A form posted to the server, its answer's status and JSON. */
const post = (url: string, form: Record<string, string>) =>
  HttpClient.execute(HttpClientRequest.post(url).pipe(HttpClientRequest.bodyUrlParams(form))).pipe(
    Effect.flatMap((response) =>
      Effect.map(response.json, (body) => ({ status: response.status, body })),
    ),
  );

const savedFrom = (answer: typeof TokenAnswer.Type, resource: string, previous?: Saved) =>
  Effect.all([DateTime.now, randomUuid], { concurrency: 1 }).pipe(
    Effect.map(([now, signIn]) => {
      const refreshToken = answer.refresh_token ?? previous?.refreshToken;
      const savedSignIn = previous === undefined ? signIn : previous.signIn;
      return {
        accessToken: answer.access_token,
        ...(refreshToken !== undefined ? { refreshToken } : {}),
        expiresAt: DateTime.add(now, { seconds: answer.expires_in }),
        scope: answer.scope ?? previous?.scope ?? scope,
        resource,
        ...(savedSignIn !== undefined ? { signIn: savedSignIn } : {}),
      };
    }),
  );

/** Signed in at a terminal and refused or abandoned. */
export class SignInFailed extends Schema.TaggedError<
  SignInFailed,
  { readonly brand: unique symbol }
>()("SignInFailed", {
  reason: Schema.String,
}) {}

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
    const started = yield* post(`${base}/api/auth/device/code`, {
      client_id: cliClientId,
      scope,
      resource,
    });
    const device = yield* Schema.decodeUnknownEffect(DeviceAnswer)(started.body).pipe(
      Effect.mapError(() =>
        SignInFailed.make({ reason: `the server refused to start a sign-in (${started.status})` }),
      ),
    );
    yield* Console.log(
      `Open ${device.verification_uri_complete ?? device.verification_uri} and enter the code ${device.user_code}.`,
    );
    const interval = Math.max(device.interval ?? 5, 1);
    const asked = {
      grant_type: deviceGrant,
      device_code: device.device_code,
      client_id: cliClientId,
      resource,
    };
    const answer = yield* post(`${base}/api/auth/oauth2/token`, asked).pipe(
      Effect.flatMap(({ body }) => {
        const tokens = Schema.decodeUnknownOption(TokenAnswer)(body);
        if (Option.isSome(tokens)) return Effect.succeed(tokens.value);
        const error = Option.getOrElse(
          Option.map(Schema.decodeUnknownOption(ErrorAnswer)(body), (e) => e.error),
          () => "unknown",
        );
        return Effect.fail(SignInFailed.make({ reason: error }));
      }),
      Effect.retry({
        while: (e) =>
          e._tag === "SignInFailed" &&
          (e.reason === "authorization_pending" || e.reason === "slow_down"),
        schedule: Schedule.spaced(`${interval} seconds`),
        times: Math.ceil(device.expires_in / interval),
      }),
    );
    const saved = yield* savedFrom(answer, resource);
    yield* changeFile((file) => [
      { ...file, servers: { ...file.servers, [base]: saved } },
      undefined,
    ]);
    yield* Console.log(`Signed in to ${base}.`);
  }).pipe(Effect.provide(FetchHttpClient.layer)),
).pipe(
  Command.withDescription(
    "Signs this terminal in to the server PEAL_URL names: it shows a code to enter in the web app.",
  ),
);

/** Asks the server to revoke a refresh token; a refusal or no answer changes nothing here. */
const revoke = (base: string, refreshToken: string) =>
  post(`${base}/api/auth/oauth2/revoke`, {
    token: refreshToken,
    token_type_hint: "refresh_token",
    client_id: cliClientId,
  }).pipe(Effect.ignore);

/**
 * `peal logout`: forgets this server's saved sign-in, and asks the server
 * to revoke its refresh token. It forgets first, under the file's lock,
 * then revokes the token it removed: a command renewing the sign-in
 * meanwhile finds it gone and saves nothing.
 */
export const logout = Command.make("logout", {}, () =>
  Effect.gen(function* () {
    const base = yield* serverUrl;
    const removed = yield* changeFile((file) => {
      const { [base]: saved, ...others } = file.servers;
      return saved === undefined ? [undefined, undefined] : [{ ...file, servers: others }, saved];
    });
    if (removed === undefined) return yield* Console.log(`Not signed in to ${base}.`);
    if (removed.refreshToken !== undefined) yield* revoke(base, removed.refreshToken);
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
  // Saved only over the sign-in it renewed, as the file holds it now: a
  // `peal logout`, a `peal login` or another renewal that landed while this
  // one waited wins. The token renewed here is revoked only when the file
  // no longer holds this sign-in (signed out, or signed in again): while it
  // does, the token is one the server gave another renewal too (its replay
  // window), saved or since rotated by a third, and revoking a token that
  // is not the newest of its family ends the whole family.
  const kept = yield* changeFile((current) => {
    const entry = current.servers[base];
    return entry?.refreshToken === saved.refreshToken
      ? [{ ...current, servers: { ...current.servers, [base]: next } }, next]
      : [undefined, entry];
  });
  if (
    next.refreshToken !== undefined &&
    next.refreshToken !== saved.refreshToken &&
    (kept === undefined || kept.signIn !== saved.signIn)
  ) {
    yield* revoke(base, next.refreshToken);
  }

  return Option.map(Option.fromUndefinedOr(kept), (entry) => Redacted.make(entry.accessToken));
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
