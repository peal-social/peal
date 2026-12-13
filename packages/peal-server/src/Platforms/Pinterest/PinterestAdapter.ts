import {
  createMedia,
  createPin,
  getMedia,
  getUserAccount,
  listBoardPins,
  listBoardSectionPins,
  listPins,
  updatePin,
} from "@distilled.cloud/pinterest";
import type { PinMediaSource } from "@distilled.cloud/pinterest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { LiveMetadata } from "peal-domain-publishing/Change/Change";
import type { PinterestOptions } from "peal-domain-publishing/Rules/TargetOptions";
import type { Looks } from "../../Publishing/LookupsLive.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import type {
  ChangeCall,
  ExternalPost,
  ExternalPostsPage,
  File,
  Grant,
  Outcome,
  PlatformAdapter,
  PublishCall,
  Reached,
  ReadRefusal,
  Renewed,
} from "../Adapter.ts";
import { CallNotes } from "../CallNotes.ts";
import { bodyAs, form, readAs, unanswered, unknownOutcome } from "../Exchange.ts";
import { MediaFiles, streamOf } from "../MediaFiles.ts";
import { streamedMultipart } from "../Multipart.ts";
import { basicOf, scopesOf, TokenAnswer } from "../OAuthCode.ts";
import { type NoAnswer, type PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { answerAs } from "../SdkHttp.ts";
import {
  type Failed,
  failedOfAnswer,
  onPinterest,
  refusalOf,
  tokenRefused,
} from "./PinterestApi.ts";
import { pinterestLookup, pinterestLookups } from "./PinterestLookups.ts";
import type { PinterestSettings } from "./PinterestSettings.ts";

// Pinterest, with OAuth 2's authorization code (Basic credentials at the
// token endpoint, scopes separated by commas, no PKCE: the state guards
// the callback). Access tokens last 30 days; the continuous refresh token
// lasts 60, each refresh answering a new one good for 60 more. A post is a
// Pin on the board its options name: images Pinterest fetches itself from
// the file's signed address, two to five as a carousel; a video registered
// (`createMedia`), sent to the address Pinterest gives with its form
// fields, then waited for while Pinterest processes it. Every call to
// Pinterest's API goes through its SDK (`PinterestApi.ts`) but the token
// endpoint, which the SDK does not have. Pinterest has no
// idempotency key: a Pin whose answer was lost is looked for among its
// board's (or section's) Pins made since the call started. Pinterest
// revokes tokens for system users only: no `revoke`. From the old
// server's `pinterest-authorizer.ts`, `pinterest-client.ts`,
// `pinterest-refusal.ts`, `pinterest-pin-match.ts` and
// `pinterest-live-post.ts`.

/** What Peal asks for, as Pinterest's API description lists each operation's scopes; never the secret boards' and Pins'. */
export const pinterestScopes = [
  "boards:read",
  "boards:write",
  "pins:read",
  "pins:write",
  "user_accounts:read",
] as const;

const imageTypes: ReadonlySet<string> = new Set(["image/jpeg", "image/png"]);
const videoTypes: ReadonlySet<string> = new Set(["video/mp4", "video/quicktime"]);
const maxImages = 5;
// The largest video Pinterest takes: 2 GB. Its upload is one form, sent whole.
const maxVideoBytes = 2 * 1024 * 1024 * 1024;
const clockSkew = Duration.minutes(2);
const pinsPerPage = 100;
const lookUpPages = 3;
const pinId = /^\d{1,30}$/u;

// Pinterest's refusal to a call the SDK does not make (the token endpoint, a delete).
const PinterestError = Schema.Struct({ code: Schema.Finite });
const pinterestCodeOf = (answer: PlatformAnswer): number | null =>
  Option.getOrNull(Option.map(bodyAs(PinterestError)(answer), ({ code }) => code));

// The names the SDK gives the form fields Pinterest's API description
// lists, and the names they go under; any other field Pinterest gives
// (the SDK keeps it as it came) goes as it came.
const wireNames: ReadonlyMap<string, string> = new Map([
  ["x_amz_date", "x-amz-date"],
  ["x_amz_signature", "x-amz-signature"],
  ["x_amz_security_token", "x-amz-security-token"],
  ["x_amz_algorithm", "x-amz-algorithm"],
  ["x_amz_credential", "x-amz-credential"],
  ["Content_Type", "Content-Type"],
]);

/**
 * The form fields of a video's upload, every one Pinterest gave, under the
 * names it gave them (the SDK hands back those it describes renamed, some
 * redacted); the file goes after them.
 */
type PinterestUploadParameters = NonNullable<
  Effect.Success<ReturnType<typeof createMedia>>["upload_parameters"]
>;

const uploadFields = (parameters: PinterestUploadParameters) =>
  Object.entries(parameters).flatMap(([name, value]: [string, unknown]) => {
    const text = Redacted.isRedacted(value) ? Redacted.value(value) : value;
    return Predicate.isString(text) ? [{ name: wireNames.get(name) ?? name, value: text }] : [];
  });

// What the adapter reads of Pinterest's answers, checked against these
// schemas rather than the SDK's whole outputs (`answerAs`).
const Account = Schema.Struct({
  id: Schema.optional(Schema.String),
  username: Schema.NonEmptyString,
  business_name: Schema.String.pipe(Schema.NullOr, Schema.optional),
  profile_image: Schema.String.pipe(Schema.NullOr, Schema.optional),
});
const Created = Schema.Struct({ id: Schema.NonEmptyString });
const Pins = Schema.Struct({
  bookmark: Schema.String.pipe(Schema.NullOr, Schema.optional),
  items: Schema.Array(
    Schema.Struct({
      id: Schema.NonEmptyString,
      created_at: Schema.String.pipe(Schema.NullOr, Schema.optional),
      title: Schema.String.pipe(Schema.NullOr, Schema.optional),
      description: Schema.String.pipe(Schema.NullOr, Schema.optional),
      link: Schema.String.pipe(Schema.NullOr, Schema.optional),
      media: Schema.Struct({ media_type: Schema.optional(Schema.String) }).pipe(
        Schema.NullOr,
        Schema.optional,
      ),
    }),
  ),
});

const optionsOf = (call: PublishCall): PinterestOptions | undefined =>
  call.options?.platform === "pinterest" ? call.options : undefined;
const permalinkOf = (id: string) => `https://www.pinterest.com/pin/${encodeURIComponent(id)}/`;

const spaces = /\s+/gu;
const comparable = (text: string) => text.normalize("NFC").replaceAll(spaces, " ").trim();
const addressOf = (link: string) => {
  const url = URL.parse(link.trim());
  return url === null
    ? comparable(link)
    : `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/u, "")}${url.search}${url.hash}`;
};

export const pinterestAdapter = (settings: PinterestSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const notes = yield* CallNotes;
    const on =
      (accessToken: string) =>
      <A, E, R>(call: Effect.Effect<A, E, R>) =>
        call.pipe(onPinterest(settings, accessToken), Effect.provideService(PlatformHttp, http));

    // --- Signing in -------------------------------------------------------

    // SDK gap: `@distilled.cloud/pinterest` has no operation for the token
    // endpoint (`POST /v5/oauth/token`), so this one call stays written by
    // hand over `PlatformHttp`.
    const tokenCall = (
      fields: Readonly<Record<string, string>>,
      clientOverride?: {
        readonly clientId: string;
        readonly clientSecret: Redacted.Redacted<string>;
      } | null,
    ) => {
      const body = form(fields);
      return http.send({
        url: new URL("/v5/oauth/token", settings.api),
        method: "POST",
        headers: {
          ...body.headers,
          authorization: basicOf(clientOverride ?? settings.client),
        },
        body: body.body,
      });
    };

    const lifetimeOf = (token: TokenAnswer, at: DateTime.Utc) => {
      const expiresAt = DateTime.addDuration(
        at,
        Duration.seconds(
          token.expires_in !== undefined && token.expires_in > 0 ? token.expires_in : 30 * 86_400,
        ),
      );
      const refreshEnds = DateTime.addDuration(
        at,
        Duration.seconds(token.refresh_token_expires_in ?? 60 * 86_400),
      );
      // Renewed five days before the first of the two runs out, so the refresh token never lapses.
      const first = DateTime.isLessThan(expiresAt, refreshEnds) ? expiresAt : refreshEnds;
      return {
        _tag: "Renewable" as const,
        expiresAt,
        renewAt: DateTime.subtractDuration(first, Duration.days(5)),
      };
    };

    const start = ({
      state,
      redirectUri,
      scopes,
      client,
    }: {
      readonly state: string;
      readonly redirectUri: string;
      readonly scopes?: ReadonlyArray<string> | null;
      readonly client?: {
        readonly clientId: string;
        readonly clientSecret: Redacted.Redacted<string>;
      } | null;
    }) =>
      Effect.sync(() => {
        const url = new URL(settings.authorization);
        const requestedScopes =
          scopes !== undefined && scopes !== null && scopes.length > 0 ? scopes : pinterestScopes;
        url.search = new URLSearchParams({
          client_id: client?.clientId ?? settings.client.clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          scope: requestedScopes.join(","),
          state,
        }).toString();
        return { url: url.href, kept: "", server: null };
      });

    const complete = ({
      code,
      redirectUri,
      client,
    }: {
      readonly code: string;
      readonly redirectUri: string;
      readonly client?: {
        readonly clientId: string;
        readonly clientSecret: Redacted.Redacted<string>;
      } | null;
    }) =>
      Effect.gen(function* () {
        const at = yield* DateTime.now;
        const answer = yield* tokenCall(
          {
            code,
            continuous_refresh: "true",
            grant_type: "authorization_code",
            redirect_uri: redirectUri,
          },
          client,
        ).pipe(Effect.mapError(unanswered));
        if (answer.status === 429 || answer.status >= 500)
          return yield* Unavailable.make({ code: `http${answer.status}` });
        if (answer.status === 401) return yield* Unavailable.make({ code: "clientRefused" });
        if (answer.status !== 200)
          return yield* SignInRefused.make({ reason: answer.status === 400 ? "denied" : "failed" });
        const token = yield* readAs(TokenAnswer)(answer).pipe(
          Effect.mapError(() => SignInRefused.make({ reason: "failed" })),
        );
        const scopes = scopesOf(token, pinterestScopes);
        if (!pinterestScopes.every((scope) => scopes.includes(scope)))
          return yield* SignInRefused.make({ reason: "denied" });
        const account = yield* getUserAccount({}).pipe(
          answerAs(Account),
          on(token.access_token),
          Effect.mapError((failed: Failed) => {
            if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
            if (failed._tag === "Answered" && (failed.status === 429 || failed.status >= 500)) {
              return Unavailable.make({ code: `http${failed.status}` });
            }
            return SignInRefused.make({ reason: "failed" });
          }),
        );

        const id = account.id ?? account.username;
        const name = account.business_name?.trim() ?? "";
        const reached: Reached = {
          platformAccountId: id,
          handle: `@${account.username}`,
          displayName: name === "" ? null : name,
          avatarUrl: account.profile_image ?? null,
          secret: {
            accessToken: token.access_token,
            refreshToken: token.refresh_token ?? null,
            account: { id, server: null },
          },
          lifetime: lifetimeOf(token, at),
          scopes,
        };
        return [reached];
      });

    /**
     * The continuous refresh: a new access token and a new refresh token.
     * A 401 refuses the app's credentials (the operator's to fix, the
     * account keeps its set); any other refusal in Pinterest's own words is
     * the refresh token's, revoked or past its 60 days; one that is not
     * Pinterest's came from a server on the way.
     */
    const renew = (grant: Grant) =>
      Effect.gen(function* () {
        const refreshToken = grant.secret.refreshToken;
        if (refreshToken === null || refreshToken === "") return yield* TokenRefused.make();
        const at = yield* DateTime.now;
        const answer = yield* tokenCall(
          {
            grant_type: "refresh_token",
            refresh_token: refreshToken,
          },
          grant.client,
        ).pipe(Effect.mapError(unanswered));
        if (answer.status === 429 || answer.status >= 500)
          return yield* Unavailable.make({ code: `http${answer.status}` });
        if (answer.status === 401) return yield* Unavailable.make({ code: "clientRefused" });
        if (answer.status !== 200 && answer.status !== 201) {
          return yield* pinterestCodeOf(answer) === null
            ? Unavailable.make({ code: `http${answer.status}` })
            : TokenRefused.make();
        }
        // Whether the token sent still works is not said: an answer that cannot be read is tried again later.
        const token = yield* readAs(TokenAnswer)(answer);

        const renewed: Renewed = {
          secret: {
            ...grant.secret,
            accessToken: token.access_token,
            refreshToken: token.refresh_token ?? refreshToken,
          },
          lifetime: lifetimeOf(token, at),
          scopes: scopesOf(token, grant.secret.scopes ?? pinterestScopes),
        };
        return renewed;
      });

    // --- Publishing -------------------------------------------------------

    /** The files of a Pin: one video alone, or up to five images, in the formats Pinterest takes. */
    const delivered = (call: PublishCall) =>
      Effect.gen(function* () {
        if (call.media.length === 0) return yield* MediaRefused.make({ code: "mediaRequired" });
        const found: ReadonlyArray<File> = yield* Effect.forEach(
          call.media,
          (attached) => files.deliver({ workspaceId: call.workspaceId, assetId: attached.assetId }),
          { concurrency: 1 },
        );
        const videos = found.filter(({ kind }) => kind === "video");
        if ((videos.length > 0 && found.length > 1) || found.length > maxImages)
          return yield* MediaRefused.make({ code: "mixedMedia" });
        if (
          !found.every(({ kind, contentType }) =>
            (kind === "video" ? videoTypes : imageTypes).has(contentType),
          )
        ) {
          return yield* MediaRefused.make({ code: "unsupportedType" });
        }

        return found;
      });

    /**
     * Registers the video, sends it whole to the object store's address
     * Pinterest gave (no token there: its form fields authorize it), and
     * waits while Pinterest processes it. A store's form takes the file in
     * one request: streamed (`streamedMultipart`), a chunk of the video in
     * memory at a time, after one of the process's upload slots is taken.
     */
    const uploadVideo = (secret: Secret, video: File) =>
      Effect.gen(function* () {
        if (video.byteSize > maxVideoBytes) return yield* MediaRefused.make({ code: "tooLarge" });
        const registered = yield* createMedia({ media_type: "video" }).pipe(
          on(secret.accessToken),
          Effect.mapError((failed) => refusalOf(failed, "media")),
        );
        const destination = URL.parse(registered.upload_url ?? "");
        if (registered.media_id === undefined || destination === null)
          return yield* Unavailable.make({ code: "uploadUrl" });
        const mediaId = registered.media_id;
        const sent = streamedMultipart(uploadFields(registered.upload_parameters ?? {}), {
          name: "file",
          fileName: video.fileName,
          contentType: video.contentType,
          upload: streamOf(files, video),
        });
        const stored = yield* Effect.scoped(
          files.hold(video).pipe(
            Effect.andThen(
              http.send({
                url: destination,
                method: "POST",
                headers: { "content-type": sent.contentType },
                body: null,
                stream: sent.upload,
                timeout: Duration.minutes(30),
              }),
            ),
          ),
        ).pipe(
          Effect.mapError((failed) => (failed._tag === "NoAnswer" ? unanswered(failed) : failed)),
        );
        if (stored.status === 429 || stored.status >= 500)
          return yield* Unavailable.make({ code: `http${stored.status}` });
        // The store refused the form or the file: nothing a retry changes.
        if (stored.status < 200 || stored.status >= 300)
          return yield* MediaRefused.make({ code: `upload${stored.status}` });
        for (let poll = 0; poll < settings.processingPolls; poll += 1) {
          yield* Effect.sleep(settings.processingPoll);
          const { status } = yield* getMedia({ media_id: mediaId }).pipe(
            on(secret.accessToken),
            Effect.mapError((failed) => refusalOf(failed, "media")),
          );
          if (status === "succeeded") return mediaId;
          if (status === "failed") return yield* MediaRefused.make({ code: "processingFailed" });
        }
        return yield* Unavailable.make({ code: "mediaProcessing" });
      });

    const boardOf = (call: PublishCall) => {
      const board = optionsOf(call)?.boardId;
      // Scheduling refuses a Pin without one.
      return board === undefined || board.trim() === ""
        ? Effect.fail(ContentRefused.make({ code: "boardMissing" }))
        : Effect.succeed(board);
    };

    /**
     * The step that makes the Pin visible: `POST /v5/pins`. No answer, a
     * 5xx or a 408 says nothing of whether it was made: unknown, never
     * sent again. The SDK reads a 408 as a gateway timeout, 504.
     */
    const publish = (call: PublishCall) =>
      Effect.gen(function* () {
        const board = yield* boardOf(call);
        const found = yield* delivered(call);
        const options = optionsOf(call);
        const [first] = found;
        if (first === undefined) return yield* MediaRefused.make({ code: "mediaRequired" });
        let mediaSource: PinMediaSource;
        if (first.kind === "video") {
          mediaSource = {
            source_type: "video_id",
            media_id: yield* uploadVideo(call.grant.secret, first),
            cover_image_key_frame_time: options?.coverSecond ?? 0,
          };
        } else if (found.length === 1) {
          // Pinterest fetches the image itself, while it makes the Pin: the signed address is a credential, never logged.
          mediaSource = { source_type: "image_url", url: first.download.url };
        } else {
          mediaSource = {
            source_type: "multiple_image_urls",
            items: found.map((file) => ({ url: file.download.url })),
          };
        }
        const altText = call.media[0]?.altText.trim() ?? "";
        const pin = {
          board_id: board,
          media_source: mediaSource,
          ...(altText === "" ? {} : { alt_text: altText }),
          ...(call.text.trim() === "" ? {} : { description: call.text }),
          ...(options?.boardSectionId === undefined
            ? {}
            : { board_section_id: options.boardSectionId }),
          ...(options?.dominantColor === undefined
            ? {}
            : { dominant_color: options.dominantColor }),
          ...(options?.link === undefined ? {} : { link: options.link }),
          ...(options?.title === undefined || options.title.trim() === ""
            ? {}
            : { title: options.title }),
        };
        // Noted before the visible step goes: a resume that finds no note knows nothing went.
        yield* notes.note(call.idempotencyKey, "pin");
        const made = yield* createPin(pin).pipe(
          answerAs(Created),
          on(call.grant.secret.accessToken),
          Effect.result,
        );
        if (made._tag === "Success")
          return {
            _tag: "Live",
            platformPostId: made.success.id,
            permalink: permalinkOf(made.success.id),
          } satisfies Outcome;
        const failed = made.failure;
        if (failed._tag === "NoAnswer") return yield* unknownOutcome(failed.noAnswer);
        // A 2xx Pinterest answered in another shape: the Pin may be live.
        if (failed._tag === "Unreadable")
          return { _tag: "Unknown", reason: "unreadableResponse" } satisfies Outcome;
        if (failed.status >= 500)
          return { _tag: "Unknown", reason: "noResponse" } satisfies Outcome;
        return yield* refusalOf(failed, "pin");
      });

    /**
     * Looks the Pin up among its board's (or section's) Pins: the only one
     * made since the call started with the same title, description, link
     * and kind of media. Not found, or two found, settles nothing: unknown,
     * never sent again. An image alone without words or a link looks like
     * any other.
     */
    const resume = (call: PublishCall) =>
      Effect.gen(function* () {
        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        // No note: the call stopped before the Pin was sent, which is safe to send now.
        const keptNote = yield* notes.read(call.idempotencyKey);
        if (Option.isNone(keptNote)) return yield* publish(call);
        const board = yield* boardOf(call);
        const options = optionsOf(call);
        const sent = {
          title: options?.title ?? "",
          description: call.text,
          link: options?.link ?? "",
        };
        if (sent.title.trim() === "" && sent.description.trim() === "" && sent.link.trim() === "")
          return unknown;
        const found = yield* delivered(call).pipe(Effect.option);
        const mediaType = Option.getOrNull(
          Option.map(found, (each) => {
            if (each.some(({ kind }) => kind === "video")) return "video";
            return each.length > 1 ? "multiple_images" : "image";
          }),
        );
        const since = DateTime.toEpochMillis(DateTime.subtractDuration(call.startedAt, clockSkew));
        const section = options?.boardSectionId;
        const pageOf = (bookmark: string | null) => {
          const paging = { page_size: pinsPerPage, ...(bookmark === null ? {} : { bookmark }) };
          return section === undefined
            ? listBoardPins({ board_id: board, ...paging })
            : listBoardSectionPins({ board_id: board, section_id: section, ...paging });
        };
        const matches: Array<string> = [];
        let bookmark: string | null = null;
        for (let page = 0; page < lookUpPages; page += 1) {
          const listed: typeof Pins.Type | Failed = yield* pageOf(bookmark).pipe(
            answerAs(Pins),
            on(call.grant.secret.accessToken),
            Effect.catch((failed: Failed) => Effect.succeed(failed)),
          );
          if ("_tag" in listed) {
            if (tokenRefused(listed)) return yield* TokenRefused.make();
            return unknown;
          }
          for (const pin of listed.items) {
            const createdAt = Date.parse(pin.created_at ?? "");
            if (
              Number.isFinite(createdAt) &&
              createdAt >= since &&
              comparable(pin.title ?? "") === comparable(sent.title) &&
              comparable(pin.description ?? "") === comparable(sent.description) &&
              addressOf(pin.link ?? "") === addressOf(sent.link) &&
              (mediaType === null ||
                pin.media?.media_type === undefined ||
                pin.media.media_type === mediaType)
            ) {
              matches.push(pin.id);
            }
          }
          const next: string | null = listed.bookmark ?? null;
          bookmark = next;
          if (bookmark === null || bookmark === "") break;
        }

        const [only, ...others] = matches;
        if (only === undefined || others.length > 0) return unknown;
        return {
          _tag: "Live",
          platformPostId: only,
          permalink: permalinkOf(only),
        } satisfies Outcome;
      });

    // SDK gap: Pinterest answers a deleted Pin with 204 and no body, which
    // `deletePin` types as the Pin (its `id` required), so a delete that
    // worked fails to parse. This one call stays written by hand.
    const deleteCall = (accessToken: string, pinId: string) =>
      http.send({
        url: new URL(`/v5/pins/${encodeURIComponent(pinId)}`, settings.api),
        method: "DELETE",
        headers: { accept: "application/json", authorization: `Bearer ${accessToken}` },
        body: null,
      });

    /** Deletes a Pin; only Pinterest's own 404 says it is already gone. */
    const remove = (change: { readonly grant: Grant; readonly platformPostId: string }) =>
      Effect.gen(function* () {
        if (!pinId.test(change.platformPostId))
          return yield* ContentRefused.make({ code: "invalidPlatformId" });
        const answer = yield* deleteCall(
          change.grant.secret.accessToken,
          change.platformPostId,
        ).pipe(
          Effect.catch((noAnswer: NoAnswer) =>
            noAnswer.sent === "unsent" ? Effect.fail(unanswered(noAnswer)) : Effect.die(noAnswer),
          ),
        );
        if (answer.status === 204 || answer.status === 200) return { alreadyGone: false };
        if (answer.status === 404 && pinterestCodeOf(answer) !== null) return { alreadyGone: true };
        return yield* refusalOf(failedOfAnswer(answer), "pin");
      });

    const updateMetadata = (change: ChangeCall & { readonly metadata: LiveMetadata }) =>
      Effect.gen(function* () {
        if (!pinId.test(change.platformPostId))
          return yield* ContentRefused.make({ code: "invalidPlatformId" });
        const meta = change.metadata;
        yield* updatePin({
          pin_id: change.platformPostId,
          ...(meta.title === undefined ? {} : { title: meta.title }),
          ...(meta.description === undefined ? {} : { description: meta.description }),
          ...(meta.boardId === undefined ? {} : { board_id: meta.boardId }),
          ...(meta.boardSectionId === undefined ? {} : { board_section_id: meta.boardSectionId }),
          ...(meta.link === undefined ? {} : { link: meta.link }),
        }).pipe(
          on(change.grant.secret.accessToken),
          Effect.asVoid,
          Effect.mapError((failed) => refusalOf(failed, "pin")),
        );
      });

    const listPosts = (
      grant: Grant,
      query: { readonly limit: number; readonly cursor: string | null },
    ): Effect.Effect<ExternalPostsPage, ReadRefusal> =>
      listPins({
        page_size: Math.min(Math.max(query.limit, 1), 100),
        ...(query.cursor === null ? {} : { bookmark: query.cursor }),
      }).pipe(
        answerAs(Pins),
        on(grant.secret.accessToken),
        Effect.mapBoth({
          onFailure: (failed): ReadRefusal => {
            if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
            if (failed._tag === "Unreadable") return Unavailable.make({ code: "unreadableAnswer" });
            if (tokenRefused(failed)) return TokenRefused.make();
            if (failed.status === 429)
              return RateLimited.make({ code: null, retryAfterMillis: null });
            return Unavailable.make({ code: `http${failed.status}` });
          },
          onSuccess: (listed) => {
            const items: ReadonlyArray<ExternalPost> = listed.items.map((pin) => {
              let mediaType: ExternalPost["mediaType"] = "unknown";
              if (pin.media?.media_type === "video") {
                mediaType = "video";
              } else if (pin.media?.media_type === "multiple_images") {
                mediaType = "carousel";
              } else if (pin.media?.media_type === "image") {
                mediaType = "image";
              }
              return {
                platformPostId: pin.id,
                permalink: permalinkOf(pin.id),
                text: pin.description ?? pin.title ?? "",
                publishedAt:
                  pin.created_at === undefined || pin.created_at === null
                    ? null
                    : Option.getOrNull(DateTime.make(pin.created_at)),
                mediaType,
                likes: null,
                comments: null,
                shares: null,
              };
            });
            const bookmark = listed.bookmark ?? null;
            return {
              items,
              nextCursor: bookmark === null || bookmark === "" ? null : bookmark,
            };
          },
        }),
      );

    const lookups = yield* pinterestLookups(settings);

    const adapter: PlatformAdapter & Looks = {
      platform: "pinterest",
      // The composer's lookups: boards and their sections.
      lookup: yield* pinterestLookup(settings),
      createBoard: lookups.createBoard,
      capabilities: { server: false, threads: false, maxMedia: maxImages, lookUp: true },
      signIn: { _tag: "Redirect", start, complete },
      renew,
      publish,
      resume,
      remove,
      updateMetadata,
      listPosts,
    };

    return adapter;
  });
