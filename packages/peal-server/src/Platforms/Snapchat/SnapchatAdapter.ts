import { createCipheriv } from "node:crypto";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import type {
  CallRefusal,
  File,
  Grant,
  OAuthClientOverride,
  Outcome,
  PlatformAdapter,
  PublishCall,
  Reached,
  Renewed,
} from "../Adapter.ts";
import { CallNotes, notesDown } from "../CallNotes.ts";
import { bodyAs, form, json, outage, unanswered, unknownOutcome } from "../Exchange.ts";
import { chunksOf, MediaFiles } from "../MediaFiles.ts";
import { streamedMultipart } from "../Multipart.ts";
import { randomBytesNow, randomHex } from "../PlatformCrypto.ts";
import { type NoAnswer, type PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import {
  authorizePath,
  envelopeOf,
  isProfileId,
  plainCodeOf,
  refusalOf,
  type SnapchatCall,
  type SnapchatSettings,
  succeeded,
  tokenPath,
} from "./SnapchatApi.ts";

// A Snapchat Public Profile, through Snap's OAuth 2 and its Public Profile
// API: posts go out as Spotlights, as on the old server (`publishing/…/
// snapchat/`, `channels/…/snapchat/`). A video is encrypted with
// AES-256-CBC under a key and an IV drawn for the run, its media object
// made with them, the ciphertext sent in parts and finished, then the
// Spotlight posted with the object: that last call is the one that makes
// the post visible. Nothing documented reads a Spotlight back by a key of
// Peal's, so a Spotlight whose answer was lost is unknown, never sent
// again; one never sent (noted before it goes, `CallNotes`) is sent again
// with a new media object. Snap documents no revocation, and no deletion
// or edit of a Spotlight: the adapter has none.

/** What Peal asks for: the Public Profile API, which reads the profile and posts to it. */
export const snapchatScopes: ReadonlyArray<string> = ["snapchat-profile-api"];

/** A part's size, as Snap's sample splits the encrypted file: `split -b 32m`. */
export const snapchatPartSize = 32 * 1024 * 1024;

/** The most parts Snap takes for one file ("between 1 to 35", for "a file of up to 1 GB"). */
export const maxParts = 35;

const block = 16;

/** The size of a file's encryption: PKCS#7 always adds 1 to 16 bytes. */
export const encryptedSizeOf = (byteSize: number) => byteSize - (byteSize % block) + block;

/** How many parts a file goes in, cut every `partSize` bytes of its encryption. */
export const partCountOf = (byteSize: number, partSize: number) =>
  Math.ceil(encryptedSizeOf(byteSize) / partSize);

// The one file a Spotlight takes: "Video should be in .mp4 format".
const videoType = "video/mp4";

/** What Peal sends as a Spotlight's `locale` when the option is left out. */
export const defaultLocale = "en_US";

// The error code Snap answers a second request for media it is posting:
// the first "will complete on its own".
const postingInProgress = "MEDIA_POSTING_ALREADY_IN_PROGRESS";

// Snap gives the refresh token no lifetime: an account that does not post
// is renewed a week after its last renewal, which costs nothing.
const keepAlive = Duration.days(7);

const Token = Schema.Struct({
  access_token: Schema.NonEmptyString,
  refresh_token: Schema.optionalKey(Schema.NonEmptyString),
  expires_in: Schema.optionalKey(Schema.Finite),
  scope: Schema.optionalKey(Schema.String),
});
type Token = typeof Token.Type;
const OAuthError = Schema.Struct({ error: Schema.String });
const Profile = Schema.Struct({
  request_status: Schema.String,
  public_profile: Schema.optionalKey(
    Schema.Struct({
      id: Schema.String,
      display_name: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
      snap_user_name: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
      logo_urls: Schema.Struct({
        manage_profile_logo_url: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
        original_logo_url: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
      }).pipe(Schema.NullOr, Schema.optionalKey),
    }),
  ),
});
const CreatedMedia = Schema.Struct({
  request_status: Schema.String,
  media_id: Schema.NonEmptyString,
  add_path: Schema.NonEmptyString,
  finalize_path: Schema.NonEmptyString,
});
const Spotlight = Schema.Struct({
  request_status: Schema.String,
  spotlight_id: Schema.optionalKey(Schema.String),
});

// The Spotlight's step, noted before it goes (stored: never rename).
const spotlightNote = "spotlight";

const clientErrors: ReadonlySet<string> = new Set(["invalid_client", "unauthorized_client"]);

const nonBlank = (text: string | null | undefined) => {
  const trimmed = text?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
};

const oauthErrorOf = (answer: PlatformAnswer) =>
  Option.flatMap(bodyAs(OAuthError)(answer), ({ error }) =>
    error === "" ? Option.none() : Option.some(error),
  );

const encoder = new TextEncoder();

/** A multipart form with its fields and, if any, one file. */
const multipart = (
  fields: ReadonlyArray<readonly [string, string]>,
  file: { readonly name: string; readonly bytes: Uint8Array } | null,
) => {
  const boundary = `peal-${randomHex(12)}`;
  const head = encoder.encode(
    fields
      .map(
        ([name, value]) =>
          `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      )
      .join("") +
      (file === null
        ? ""
        : `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
  );
  const tail = encoder.encode(`${file === null ? "" : "\r\n"}--${boundary}--\r\n`);
  const fileBytes = file?.bytes ?? new Uint8Array();
  const body = new Uint8Array(head.byteLength + fileBytes.byteLength + tail.byteLength);
  body.set(head, 0);
  body.set(fileBytes, head.byteLength);
  body.set(tail, head.byteLength + fileBytes.byteLength);
  return {
    body,
    headers: {
      "content-type": `multipart/form-data; boundary=${boundary}`,
      accept: "application/json",
    },
  };
};

export const snapchatAdapter = (settings: SnapchatSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const notes = yield* CallNotes;
    const partSize = settings.partSize ?? snapchatPartSize;
    const tokenUrl = new URL(tokenPath, settings.accounts);
    const clientFields = (client?: OAuthClientOverride | null) => ({
      client_id: client?.clientId ?? settings.clientId,
      client_secret: Redacted.value(client?.clientSecret ?? settings.clientSecret),
    });

    const lifetimeOf = (token: Token, at: DateTime.Utc) => ({
      _tag: "Renewable" as const,
      expiresAt: DateTime.addDuration(
        at,
        token.expires_in !== undefined && token.expires_in > 0
          ? Duration.seconds(token.expires_in)
          : Duration.hours(1),
      ),
      renewAt: DateTime.addDuration(at, keepAlive),
    });
    const scopesOf = (token: Token) => {
      const granted = (token.scope ?? "").split(/[\s,]+/u).filter((scope) => scope !== "");
      return granted.length > 0 ? granted : [...snapchatScopes];
    };

    // --- Signing in -------------------------------------------------------

    const start = ({
      state,
      redirectUri,
      client,
    }: {
      readonly state: string;
      readonly redirectUri: string;
      readonly client?: OAuthClientOverride | null;
    }) =>
      Effect.sync(() => {
        const url = new URL(authorizePath, settings.accounts);
        url.search = new URLSearchParams({
          client_id: client?.clientId ?? settings.clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          scope: snapchatScopes.join(" "),
          state,
        }).toString();
        // Snap documents no PKCE for it: the state guards the callback, and nothing is kept.
        return { url: url.href, kept: "", server: null };
      });

    const downOr = (answer: PlatformAnswer) =>
      outage(answer, DateTime.toEpochMillis(DateTime.nowUnsafe())) === null
        ? SignInRefused.make({ reason: "failed" })
        : Unavailable.make({ code: `http${answer.status}` });

    /**
     * The profile of the account that signed in (`my_profile`), its own:
     * an account without one connects nothing. A 403 is Snap refusing
     * Peal's client until it allowlists it for the Public Profile API.
     */
    const profileOf = (secret: Secret, token: Token, at: DateTime.Utc) =>
      Effect.gen(function* () {
        const answer = yield* http
          .send({
            url: new URL("/v1/public_profiles/my_profile", settings.api),
            method: "GET",
            headers: { accept: "application/json", authorization: `Bearer ${secret.accessToken}` },
            body: null,
          })
          .pipe(Effect.mapError(unanswered));
        if (answer.status >= 500 || answer.status === 429)
          return yield* Unavailable.make({ code: `http${answer.status}` });
        if (answer.status === 401) return yield* SignInRefused.make({ reason: "failed" });
        if (answer.status === 403) {
          yield* Effect.logError(
            "Snap refused Peal's client for the Public Profile API: is SNAPCHAT_CLIENT_ID allowlisted?",
          );
          return yield* SignInRefused.make({ reason: "failed" });
        }
        const envelope = envelopeOf(answer);
        if (answer.status === 404 || (Option.isSome(envelope) && !succeeded(envelope.value)))
          return [];
        if (Option.isNone(envelope) || answer.status < 200 || answer.status >= 300)
          return yield* SignInRefused.make({ reason: "failed" });
        const read = bodyAs(Profile)(answer);
        if (Option.isNone(read)) return yield* SignInRefused.make({ reason: "failed" });
        const profile = read.value.public_profile;
        if (profile === undefined) return [];
        if (!isProfileId(profile.id)) return yield* SignInRefused.make({ reason: "failed" });

        const displayName = nonBlank(profile.display_name);
        const username = nonBlank(profile.snap_user_name);
        const reached: Reached = {
          platformAccountId: profile.id,
          handle: username !== null ? `@${username}` : (displayName ?? "Snapchat profile"),
          displayName,
          avatarUrl:
            nonBlank(profile.logo_urls?.manage_profile_logo_url) ??
            nonBlank(profile.logo_urls?.original_logo_url),
          secret: { ...secret, account: { id: profile.id, server: null } },
          lifetime: lifetimeOf(token, at),
          scopes: scopesOf(token),
        };
        return [reached];
      });

    const complete = ({
      code,
      redirectUri,
      client,
    }: {
      readonly code: string;
      readonly redirectUri: string;
      readonly client?: OAuthClientOverride | null;
    }) =>
      Effect.gen(function* () {
        const at = yield* DateTime.now;
        const answer = yield* http
          .send({
            url: tokenUrl,
            method: "POST",
            ...form({
              ...clientFields(client),
              code,
              grant_type: "authorization_code",
              redirect_uri: redirectUri,
            }),
          })
          .pipe(Effect.mapError(unanswered));
        if (answer.status >= 500 || answer.status === 429) return yield* downOr(answer);
        const error = oauthErrorOf(answer);
        if (Option.isSome(error))
          return yield* SignInRefused.make({
            reason: clientErrors.has(error.value) ? "failed" : "denied",
          });
        if (answer.status !== 200) return yield* SignInRefused.make({ reason: "failed" });
        const token = bodyAs(Token)(answer);
        if (Option.isNone(token)) return yield* SignInRefused.make({ reason: "failed" });
        return yield* profileOf(
          {
            accessToken: token.value.access_token,
            refreshToken: token.value.refresh_token ?? null,
          },
          token.value,
          at,
        );
      });

    /**
     * A refresh: the answer's refresh token replaces the one sent, and an
     * answer without one keeps it (Snap does not say a refresh spends it).
     * Only Snap's OAuth refusal of the refresh token asks to reconnect; an
     * answer nobody can read is temporary, as no account must be lost to it.
     */
    const renew = (grant: Grant): Effect.Effect<Renewed, TokenRefused | Unavailable> =>
      Effect.gen(function* () {
        const refreshToken = grant.secret.refreshToken;
        if (refreshToken === null) return yield* TokenRefused.make();
        const at = yield* DateTime.now;
        const answer = yield* http
          .send({
            url: tokenUrl,
            method: "POST",
            ...form({
              ...clientFields(grant.client),
              grant_type: "refresh_token",
              refresh_token: refreshToken,
            }),
          })
          .pipe(Effect.mapError(unanswered));
        if (answer.status >= 500 || answer.status === 429)
          return yield* Unavailable.make({ code: `http${answer.status}` });
        const error = oauthErrorOf(answer);
        if (Option.exists(error, (name) => clientErrors.has(name))) {
          yield* Effect.logError(
            "Snap refused Peal's client: check SNAPCHAT_CLIENT_ID and SNAPCHAT_CLIENT_SECRET",
          );
          return yield* Unavailable.make({ code: "clientRefused" });
        }
        if ((answer.status === 400 || answer.status === 401) && Option.isSome(error))
          return yield* TokenRefused.make();
        if (answer.status < 200 || answer.status >= 300 || Option.isSome(error))
          return yield* Unavailable.make({ code: `http${answer.status}` });
        const token = bodyAs(Token)(answer);
        if (Option.isNone(token)) return yield* Unavailable.make({ code: "unreadableAnswer" });

        return {
          secret: {
            ...grant.secret,
            accessToken: token.value.access_token,
            refreshToken: token.value.refresh_token ?? refreshToken,
            ...(grant.secret.account === undefined ? {} : { account: grant.secret.account }),
          },
          lifetime: lifetimeOf(token.value, at),
          scopes: scopesOf(token.value),
        };
      });

    // --- Publishing -------------------------------------------------------

    /** A request to the Public Profile API with the account's token. */
    const send = (
      secret: Secret,
      url: URL,
      sent: { readonly body: Uint8Array; readonly headers: Readonly<Record<string, string>> },
      timeout: Duration.Input,
    ) =>
      http.send({
        url,
        method: "POST",
        headers: { ...sent.headers, authorization: `Bearer ${secret.accessToken}` },
        body: sent.body,
        timeout,
      });

    /** A call before the Spotlight: a success only as a 2xx whose body says SUCCESS. */
    const acknowledged = (
      answer: PlatformAnswer,
      call: SnapchatCall,
    ): Effect.Effect<void, CallRefusal> => {
      const ok = answer.status >= 200 && answer.status < 300;
      const envelope = envelopeOf(answer);
      if (ok && Option.isNone(envelope))
        return Effect.fail(Unavailable.make({ code: "unreadableAnswer" }));
      return ok && Option.exists(envelope, succeeded)
        ? Effect.void
        : Effect.fail(refusalOf(answer, call, DateTime.toEpochMillis(DateTime.nowUnsafe())));
    };

    // The address a path Snap answered resolves to, only on the API's
    // origin and naming this profile's media object: the token goes there.
    const uploadUrlOf = (path: string, profileId: string, mediaId: string) => {
      const url = URL.parse(path, settings.api.href);
      return url !== null &&
        url.origin === settings.api.origin &&
        url.pathname
          .toLowerCase()
          .endsWith(`/public_profiles/${profileId}/media/${mediaId}/multipart-upload`.toLowerCase())
        ? url
        : null;
    };

    /** The one video, checked before any call: Snap takes one MP4 alone. */
    const videoOf = (call: PublishCall) =>
      Effect.gen(function* () {
        const [attached, ...others] = call.media;
        if (attached === undefined) return yield* MediaRefused.make({ code: "mediaRequired" });
        if (others.length > 0) return yield* MediaRefused.make({ code: "unsupportedType" });
        const file = yield* files.deliver({
          workspaceId: call.workspaceId,
          assetId: attached.assetId,
        });
        if (file.kind !== "video" || file.contentType !== videoType || file.byteSize <= 0) {
          return yield* MediaRefused.make({ code: "unsupportedType" });
        }
        if (partCountOf(file.byteSize, partSize) > maxParts)
          return yield* MediaRefused.make({ code: "tooLarge" });

        return file;
      });

    /**
     * The file's encryption, sent part by part, each part streamed: its
     * plain bytes read a chunk at a time (`UploadChunk`), each chunk enciphered and sent before the next is read,
     * so a part never sits whole in memory, plain or sealed. CBC chains
     * each block to the one before, so one cipher fed chunk after chunk
     * answers, byte for byte, what one encryption of the whole file would,
     * cut every `partSize` bytes; the last part keeps the padding (alone,
     * for a file of a whole number of parts). One of the process's upload
     * slots is held for the whole file.
     */
    const uploadParts = (
      secret: Secret,
      file: File,
      key: Uint8Array,
      iv: Uint8Array,
      addUrl: URL,
    ) =>
      Effect.scoped(
        Effect.gen(function* () {
          yield* files.hold(file);
          const cipher = createCipheriv("aes-256-cbc", key, iv);
          const sealedSize = encryptedSizeOf(file.byteSize);
          const count = partCountOf(file.byteSize, partSize);
          for (let index = 0; index < count; index += 1) {
            const last = index === count - 1;
            const start = index * partSize;
            const end = Math.min(start + partSize, file.byteSize);
            const length = last ? sealedSize - start : partSize;
            const plain = chunksOf(files, file, { start, end }).pipe(
              Stream.map((bytes) => new Uint8Array(cipher.update(bytes))),
            );
            const chunks = last
              ? plain.pipe(
                  Stream.concat(
                    Stream.fromEffect(Effect.sync(() => new Uint8Array(cipher.final()))),
                  ),
                )
              : plain;
            const sent = streamedMultipart(
              [
                { name: "action", value: "ADD" },
                { name: "part_number", value: String(index + 1) },
              ],
              {
                name: "file",
                fileName: `part-${index + 1}`,
                contentType: "application/octet-stream",
                upload: { length, chunks },
              },
            );
            const answer = yield* http
              .send({
                url: addUrl,
                method: "POST",
                headers: {
                  "content-type": sent.contentType,
                  accept: "application/json",
                  authorization: `Bearer ${secret.accessToken}`,
                },
                body: null,
                stream: sent.upload,
                timeout: Duration.minutes(10),
              })
              .pipe(
                Effect.mapError((failed) =>
                  failed._tag === "NoAnswer" ? unanswered(failed) : failed,
                ),
              );
            yield* acknowledged(answer, "upload");
          }
        }),
      );

    /** What the Spotlight call answered. Anything that does not say Snap refused it may have made it. */
    const spotlightAnswer = (answer: PlatformAnswer): Effect.Effect<Outcome, CallRefusal> => {
      if (answer.status >= 500) return Effect.succeed({ _tag: "Unknown", reason: "noResponse" });
      const envelope = envelopeOf(answer);
      if (
        Option.exists(envelope, (each) => Option.contains(plainCodeOf(each), postingInProgress))
      ) {
        return Effect.succeed({ _tag: "Unknown", reason: "noResponse" });
      }
      if (answer.status >= 200 && answer.status < 300) {
        if (Option.isSome(envelope) && !succeeded(envelope.value))
          return Effect.fail(
            refusalOf(answer, "spotlight", DateTime.toEpochMillis(DateTime.nowUnsafe())),
          );
        const read = bodyAs(Spotlight)(answer);
        const id =
          Option.isSome(read) && succeeded(read.value)
            ? (read.value.spotlight_id ?? "").trim()
            : "";
        // Published at once while Snap reviews it, without an address: no read gives a Spotlight's.
        return Effect.succeed(
          id === ""
            ? { _tag: "Unknown", reason: "unreadableResponse" }
            : { _tag: "Live", platformPostId: id, permalink: null },
        );
      }
      // A bare answer of a server on the way (a 408, a 409, a 502) says nothing of Snap refusing.
      if (Option.isNone(envelope) && ![401, 403, 429].includes(answer.status)) {
        return Effect.succeed({ _tag: "Unknown", reason: "unreadableResponse" });
      }
      return Effect.fail(
        refusalOf(answer, "spotlight", DateTime.toEpochMillis(DateTime.nowUnsafe())),
      );
    };

    /**
     * Makes the media object (the key and the IV in its body alone, never
     * logged), sends the encrypted parts and finishes it: nothing of it
     * shows anywhere, so a new run makes a new object. Then notes the
     * Spotlight's step and posts it, with the options' `locale` and the
     * text as its description.
     */
    const publish = (call: PublishCall): Effect.Effect<Outcome, CallRefusal> =>
      Effect.gen(function* () {
        if (call.replyTo !== null) return yield* ContentRefused.make({ code: "partsNotSupported" });
        const profileId = call.grant.secret.account?.id ?? "";
        if (!isProfileId(profileId))
          return yield* ContentRefused.make({ code: "snapchat:invalidProfileId" });
        const file = yield* videoOf(call);
        const key = randomBytesNow(32);
        const iv = randomBytesNow(16);
        const profileUrl = (rest: string) =>
          new URL(`/v1/public_profiles/${profileId}${rest}`, settings.api);
        const created = yield* send(
          call.grant.secret,
          profileUrl("/media"),
          json({
            type: "VIDEO",
            // Derived from the call, never from what the member wrote.
            name: `peal-${call.idempotencyKey.replace(/[^\w-]/gu, "").slice(0, 32)}`,
            key: Buffer.from(key).toString("base64"),
            iv: Buffer.from(iv).toString("base64"),
          }),
          Duration.seconds(30),
        ).pipe(Effect.mapError(unanswered));
        yield* acknowledged(created, "createMedia");
        const object = bodyAs(CreatedMedia)(created);
        if (Option.isNone(object)) return yield* Unavailable.make({ code: "unreadableAnswer" });
        const addUrl = uploadUrlOf(object.value.add_path, profileId, object.value.media_id);
        const finalizeUrl = uploadUrlOf(
          object.value.finalize_path,
          profileId,
          object.value.media_id,
        );
        if (addUrl === null || finalizeUrl === null)
          return yield* Unavailable.make({ code: "unexpectedPath" });
        yield* uploadParts(call.grant.secret, file, key, iv, addUrl);
        const finished = yield* send(
          call.grant.secret,
          finalizeUrl,
          multipart([["action", "FINALIZE"]], null),
          Duration.minutes(10),
        ).pipe(Effect.mapError(unanswered));
        yield* acknowledged(finished, "upload");
        // The step that makes the post visible: noted first, so a resume knows it may have gone.
        yield* notes
          .note(call.idempotencyKey, spotlightNote)
          .pipe(Effect.mapError(() => notesDown));
        const locale =
          call.options !== null && call.options.platform === "snapchat"
            ? (call.options.locale ?? defaultLocale)
            : defaultLocale;
        const answer = yield* send(
          call.grant.secret,
          profileUrl("/spotlights"),
          json({
            media_id: object.value.media_id,
            locale,
            ...(call.text.trim() === "" ? {} : { description: call.text }),
          }),
          // A slow answer here is unknown, which a member checks by hand: waited for longer.
          Duration.minutes(2),
        ).pipe(Effect.catchTag("NoAnswer", (noAnswer: NoAnswer) => Effect.succeed(noAnswer)));
        if ("_tag" in answer) return yield* unknownOutcome(answer);
        return yield* spotlightAnswer(answer);
      });

    /** A Spotlight noted as sent may be live: unknown. Nothing noted, nothing shows: sent again. */
    const resume = (call: PublishCall): Effect.Effect<Outcome, CallRefusal> =>
      Effect.gen(function* () {
        const noted = yield* notes.read(call.idempotencyKey).pipe(Effect.option);
        if (Option.isSome(noted) && Option.isNone(noted.value)) return yield* publish(call);

        return { _tag: "Unknown", reason: "noResponse" } satisfies Outcome;
      });

    const adapter: PlatformAdapter = {
      platform: "snapchat",
      capabilities: { server: false, threads: false, maxMedia: 1, lookUp: true },
      signIn: { _tag: "Redirect", start, complete },
      renew,
      publish,
      resume,
    };
    return adapter;
  });
