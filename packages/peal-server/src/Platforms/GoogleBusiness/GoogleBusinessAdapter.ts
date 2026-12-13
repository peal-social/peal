import {
  createAccountsLocationsLocalPosts,
  deleteAccountsLocationsLocalPosts,
  getAccountsLocationsLocalPosts,
  listAccountsLocationsLocalPosts,
  patchAccountsLocationsLocalPosts,
} from "@distilled.cloud/gcp/mybusiness_v4";
import type { LocalPost } from "@distilled.cloud/gcp/mybusiness_v4";
import { listAccounts } from "@distilled.cloud/gcp/mybusinessaccountmanagement_v1";
import { listAccountsLocations } from "@distilled.cloud/gcp/mybusinessbusinessinformation_v1";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import {
  type GoogleBusinessOptions,
  googleBusinessLocalTimePattern,
} from "peal-domain-publishing/Rules/TargetOptions";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import type {
  CallRefusal,
  ChangeCall,
  Grant,
  Outcome,
  PlatformAdapter,
  PublishCall,
  Reached,
} from "../Adapter.ts";
import { type Failed, google } from "../Google/Gcp.ts";
import {
  authorization,
  type GoogleClient,
  googleOAuth,
  googleScope,
  type Issued,
} from "../Google/GoogleOAuth.ts";
import { MediaFiles } from "../MediaFiles.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";

// A Google Business Profile location, from the old server's authorizer,
// publishing client and live-post calls (`google-business/` under channels
// and publishing on main), on this contract, through `@distilled.cloud/gcp`
// (`mybusinessaccountmanagement_v1`, `mybusinessbusinessinformation_v1`,
// `mybusiness_v4`). A sign-in reaches every location of every account the
// Google user owns or manages that can post (Voice of Merchant), and
// offers them as a choice; a post is a local post (a standard update, an
// event or an offer), its photos fetched by Google from the media's signed
// address. Google keeps no idempotency key: a post whose answer was lost
// is looked for among the location's posts, never sent again.
//
// A project Google has not given access to the Business Profile APIs has a
// quota of zero: every call answers 429, and connecting is unavailable.

/** `business.manage`, the one scope of the Business Profile APIs, and `openid` for whose grant it is. */
export const googleBusinessScopes = [googleScope("business.manage"), "openid"] as const;

/** The scope reviews need: the same, which every location's set holds. */
export const googleBusinessReviewScope = googleScope("business.manage");

/** The most accounts and locations one sign-in offers: an agency reaches thousands. */
export const googleBusinessReach = { accounts: 100, locations: 200 } as const;

const readMask = "name,title,storeCode,storefrontAddress,metadata";
const accountName = /^accounts\/[^/]+$/u;
const locationName = /^locations\/[^/]+$/u;
/** A location's path in the My Business API v4, under the account the Google user reaches it through. */
export const locationPath = /^accounts\/[^/]+\/locations\/[^/]+$/u;
const postPath = /^accounts\/[^/]+\/locations\/[^/]+\/localPosts\/[^/]+$/u;

const formats: ReadonlySet<string> = new Set(["image/jpeg", "image/png"]);
// Asks Google for the detail of its validation errors.
const detailedErrors = { "x-goog-api-format-version": "2" };
const clockSkew = Duration.minutes(2);
const listPages = 3;

/**
 * The codes of Google's refusals that have a cause of their own: the
 * location cannot post (lost verification, suspended), is gone or moved,
 * the Google user no longer manages it, or Google rejected the post.
 */
export const googleBusinessRefusalCodes = {
  locationCannotPost: "locationCannotPost",
  locationNotFound: "locationNotFound",
  permissionDenied: "permissionDenied",
  postRejected: "postRejected",
} as const;

// ErrorInfo reasons that name the server's Google Cloud project: the operator's to fix.
const projectReasons: ReadonlySet<string> = new Set([
  "API_KEY_SERVICE_BLOCKED",
  "BILLING_DISABLED",
  "CONSUMER_INVALID",
  "CONSUMER_SUSPENDED",
  "SERVICE_DISABLED",
]);
const within = (from: number, to: number) => (code: number) => code >= from && code <= to;
const photoCodes = within(1000, 1099);
const operationCodes = within(1300, 1399);

/**
 * What Google's refusal means, per the Business Profile APIs' limits and
 * ErrorCode pages: a 5xx is Google down; a 401 or 403 that is not Google's
 * own error came from a server on the way; 429, `RESOURCE_EXHAUSTED` or
 * `RATE_LIMIT_EXCEEDED` is the project's rate (zero before access); 401,
 * `UNAUTHENTICATED` or a scope the token lacks is the token; a project
 * reason is the operator's (unavailable); a validation code in the
 * operations' range is a location that cannot post, in the photos' range
 * the photo; another 403 a location the user no longer manages; a 404 one
 * gone; anything else what was sent, by Google's status and its field.
 */
export const refusalOf = (failed: Extract<Failed, { readonly _tag: "Answered" }>): CallRefusal => {
  if (failed.status >= 500) return Unavailable.make({ code: `http${failed.status}` });
  if ((failed.status === 401 || failed.status === 403) && failed.name === null)
    return Unavailable.make({ code: `http${failed.status}` });
  if (
    failed.status === 429 ||
    failed.name === "RESOURCE_EXHAUSTED" ||
    failed.reasons.includes("RATE_LIMIT_EXCEEDED")
  ) {
    return RateLimited.make({ code: null, retryAfterMillis: failed.retryAfterMillis ?? 60000 });
  }
  if (
    failed.status === 401 ||
    failed.name === "UNAUTHENTICATED" ||
    failed.reasons.includes("ACCESS_TOKEN_SCOPE_INSUFFICIENT")
  ) {
    return TokenRefused.make();
  }
  if (failed.reasons.some((reason) => projectReasons.has(reason)))
    return Unavailable.make({ code: "projectRefused" });
  if (failed.codes.some(operationCodes))
    return ContentRefused.make({ code: googleBusinessRefusalCodes.locationCannotPost });
  const photo = failed.codes.find(photoCodes);
  if (photo !== undefined) return MediaRefused.make({ code: `photoError${photo}` });
  if (failed.status === 403)
    return ContentRefused.make({ code: googleBusinessRefusalCodes.permissionDenied });
  if (failed.status === 404)
    return ContentRefused.make({ code: googleBusinessRefusalCodes.locationNotFound });
  const field = failed.fields[0];
  const name = failed.name ?? `http${failed.status}`;
  return ContentRefused.make({ code: field === undefined ? name : `${name}:${field}` });
};

/** A call that changes nothing (a read, a delete looked at again) refused: the outages and the token as they are, the rest by code. */
const readRefusalOf = (failed: Failed): CallRefusal => {
  if (failed._tag === "NoAnswer") {
    return Unavailable.make({ code: failed.noAnswer.reason ?? "noAnswer" });
  }
  if (failed._tag === "Unreadable") {
    return Unavailable.make({ code: "unreadableAnswer" });
  }
  return refusalOf(failed);
};

const topicTypes = { standard: "STANDARD", event: "EVENT", offer: "OFFER" } as const;
const actionTypes = {
  book: "BOOK",
  order: "ORDER",
  shop: "SHOP",
  learnMore: "LEARN_MORE",
  signUp: "SIGN_UP",
  call: "CALL",
} as const;

const optionsOf = (call: PublishCall): GoogleBusinessOptions =>
  call.options?.platform === "googleBusiness" ? call.options : { platform: "googleBusiness" };

/** A time on the location's clock (`2026-11-27T09:00`), as Google's Date and TimeOfDay. */
const localTimeOf = (written: string | undefined) => {
  const groups = googleBusinessLocalTimePattern.exec(written ?? "")?.groups;
  return groups === undefined
    ? undefined
    : {
        date: {
          year: Number(groups["year"]),
          month: Number(groups["month"]),
          day: Number(groups["day"]),
        },
        time: {
          hours: Number(groups["hours"]),
          minutes: Number(groups["minutes"]),
          seconds: 0,
          nanos: 0,
        },
      };
};

/**
 * The local post the create call takes: the text as its summary, its
 * topic type, the event of an event or an offer (Google's TimeInterval
 * needs all four of its fields), the offer's own fields, the button of a
 * standard post or an event, and each photo by its address.
 */
export const localPostOf = (
  text: string,
  options: GoogleBusinessOptions,
  photos: ReadonlyArray<string>,
): LocalPost => {
  const type = options.postType ?? "standard";
  const post: LocalPost = { topicType: topicTypes[type] };
  if (text.trim() !== "") post.summary = text;
  const start = localTimeOf(options.startsAt);
  const end = localTimeOf(options.endsAt);
  if (type !== "standard" && start !== undefined && end !== undefined) {
    post.event = {
      title: options.title ?? "",
      schedule: {
        startDate: start.date,
        startTime: start.time,
        endDate: end.date,
        endTime: end.time,
      },
    };
  }
  if (type === "offer") {
    post.offer = {
      ...(options.couponCode === undefined ? {} : { couponCode: options.couponCode }),
      ...(options.redeemUrl === undefined ? {} : { redeemOnlineUrl: options.redeemUrl }),
      ...(options.terms === undefined ? {} : { termsConditions: options.terms }),
    };
  } else if (options.callToAction !== undefined) {
    post.callToAction =
      options.callToAction === "call" || options.callToActionUrl === undefined
        ? { actionType: actionTypes[options.callToAction] }
        : { actionType: actionTypes[options.callToAction], url: options.callToActionUrl };
  }
  if (photos.length > 0)
    post.media = photos.map((sourceUrl) => ({ mediaFormat: "PHOTO", sourceUrl }));
  return post;
};

const nonBlank = (text: string | undefined) => {
  const trimmed = text?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
};

export interface GoogleBusinessSettings {
  readonly client: GoogleClient;
  /** The pauses before reading a post Google is still processing again: a few seconds each unless a test says. */
  readonly confirmDelays?: ReadonlyArray<Duration.Input>;
}

export const googleBusinessAdapter = (settings: GoogleBusinessSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const oauth = yield* googleOAuth(settings.client).pipe(
      Effect.provideService(PlatformHttp, http),
    );
    const confirmDelays = settings.confirmDelays ?? ["2 seconds", "4 seconds", "8 seconds"];
    const sdk =
      (accessToken: string, headers: Readonly<Record<string, string>> = {}) =>
      <A, E extends { readonly _tag: string }, R>(call: Effect.Effect<A, E, R>) =>
        call.pipe(google(accessToken, {}, headers), Effect.provideService(PlatformHttp, http));

    // --- Signing in -------------------------------------------------------

    /** The accounts the Google user owns or manages, the reach's at most. */
    const accountsOf = (issued: Issued) =>
      Effect.gen(function* () {
        const names: Array<string> = [];
        let pageToken: string | undefined;
        do {
          const page = yield* listAccounts({
            pageSize: 20,
            ...(pageToken === undefined ? {} : { pageToken }),
          }).pipe(sdk(issued.accessToken));
          names.push(
            ...(page.accounts ?? []).flatMap((account) =>
              account.name !== undefined && accountName.test(account.name) ? [account.name] : [],
            ),
          );
          pageToken = nonBlank(page.nextPageToken) ?? undefined;
        } while (pageToken !== undefined && names.length < googleBusinessReach.accounts);

        return names.slice(0, googleBusinessReach.accounts);
      });

    /** An account's locations that can post (verified, in good standing), `room` at most. */
    const locationsOf = (issued: Issued, account: string, room: number) =>
      Effect.gen(function* () {
        const found: Array<Reached> = [];
        let pageToken: string | undefined;
        do {
          const page = yield* listAccountsLocations({
            parent: account,
            pageSize: 100,
            readMask,
            ...(pageToken === undefined ? {} : { pageToken }),
          }).pipe(sdk(issued.accessToken));
          for (const location of page.locations ?? []) {
            if (
              location.name === undefined ||
              !locationName.test(location.name) ||
              location.metadata?.hasVoiceOfMerchant !== true
            )
              continue;
            const path = `${account}/${location.name}`;
            const address = [
              location.storefrontAddress?.addressLines?.[0],
              location.storefrontAddress?.locality,
            ].flatMap((part) => {
              const kept = nonBlank(part);
              return kept === null ? [] : [kept];
            });
            const secret: Secret = {
              accessToken: issued.accessToken,
              refreshToken: issued.refreshToken,
              account: { id: path, server: null },
              ...(issued.subject === null ? {} : { grant: issued.subject }),
            };
            found.push({
              platformAccountId: path,
              // What tells a business's locations apart: the street and the town, its store code, or its id.
              handle:
                address.length > 0
                  ? address.join(", ")
                  : (nonBlank(location.storeCode) ?? location.name),
              displayName: nonBlank(location.title),
              avatarUrl: null,
              secret,
              lifetime: issued.lifetime,
              scopes: issued.scopes,
            });
          }
          pageToken = nonBlank(page.nextPageToken) ?? undefined;
        } while (pageToken !== undefined && found.length < room);

        return found.slice(0, room);
      });

    const reachedOf = (issued: Issued) =>
      Effect.gen(function* () {
        const reached: Array<Reached> = [];
        for (const account of yield* accountsOf(issued)) {
          const room = googleBusinessReach.locations - reached.length;
          if (room <= 0) break;
          reached.push(...(yield* locationsOf(issued, account, room)));
        }

        return reached;
      }).pipe(
        // Quota 0 (no access yet) or the APIs off: the operator's to fix; connecting is unavailable.
        Effect.catch((failed: Failed) =>
          Effect.logWarning(
            "Google did not list the Business Profile accounts: check the project's access to its APIs",
          ).pipe(
            Effect.annotateLogs({
              status: failed._tag === "Answered" ? failed.status : failed._tag,
            }),
            Effect.andThen(Effect.fail(Unavailable.make({ code: "businessProfileUnavailable" }))),
          ),
        ),
      );

    const signIn: PlatformAdapter["signIn"] = {
      _tag: "Redirect",
      start: ({ state, redirectUri, client }) =>
        authorization({
          client: client ?? settings.client,
          redirectUri,
          state,
          scopes: googleBusinessScopes,
        }).pipe(Effect.map((started) => ({ ...started, server: null }))),
      complete: ({ code, redirectUri, kept, client }) =>
        Effect.gen(function* () {
          const issued = yield* oauth.exchange({
            code,
            verifier: kept,
            redirectUri,
            needed: [[googleBusinessReviewScope]],
            client: client ?? null,
          });
          const reached = yield* reachedOf(issued);
          if (reached.length === 0) return yield* SignInRefused.make({ reason: "denied" });

          return reached;
        }),
    };

    const renew = (grant: Grant) =>
      oauth.refresh(grant.secret.refreshToken, grant.secret.scopes ?? [], grant.client).pipe(
        Effect.map((issued) => ({
          secret: {
            ...grant.secret,
            accessToken: issued.accessToken,
            refreshToken: issued.refreshToken,
          },
          lifetime: issued.lifetime,
          scopes: issued.scopes,
        })),
      );

    // A set whose Google identity Peal does not know is never revoked: its locations share one grant.
    const revoke = (grant: Grant) =>
      grant.secret.grant === undefined ? Effect.void : oauth.revoke(grant.secret);

    // --- Publishing -------------------------------------------------------

    const locationOf = (secret: Secret) => {
      const id = secret.account?.id ?? "";
      return locationPath.test(id)
        ? Effect.succeed(id)
        : Effect.fail(ContentRefused.make({ code: googleBusinessRefusalCodes.locationNotFound }));
    };

    const liveOf = (post: LocalPost): Outcome =>
      post.state === "REJECTED"
        ? { _tag: "Unknown", reason: "unreadableResponse" }
        : { _tag: "Live", platformPostId: post.name ?? "", permalink: nonBlank(post.searchUrl) };

    /**
     * The post Google just made, once no longer processing or after a few
     * looks. Nothing here fails the call but Google's own rejection: the
     * post exists.
     */
    const settled = (secret: Secret, created: LocalPost) =>
      Effect.gen(function* () {
        let current = created;
        for (const delay of confirmDelays) {
          if (current.state !== "PROCESSING") break;
          yield* Effect.sleep(delay);
          const name = created.name ?? "";
          current = yield* getAccountsLocationsLocalPosts({ name }).pipe(
            sdk(secret.accessToken, detailedErrors),
            Effect.orElseSucceed(() => current),
          );
        }
        if (current.state === "REJECTED")
          return yield* ContentRefused.make({ code: googleBusinessRefusalCodes.postRejected });

        return {
          _tag: "Live",
          platformPostId: created.name ?? "",
          permalink: nonBlank(current.searchUrl),
        } satisfies Outcome;
      });

    const publish = (call: PublishCall) =>
      Effect.gen(function* () {
        const location = yield* locationOf(call.grant.secret);
        const photos: Array<string> = [];
        for (const attached of call.media) {
          const file = yield* files.deliver({
            workspaceId: call.workspaceId,
            assetId: attached.assetId,
          });
          if (!formats.has(file.contentType))
            return yield* MediaRefused.make({ code: "unsupportedType" });
          // Google fetches the photo from the signed address while the create call waits.
          photos.push(file.download.url);
        }
        // The one call that makes the post live.
        const created = yield* createAccountsLocationsLocalPosts({
          parent: location,
          ...localPostOf(call.text, optionsOf(call), photos),
        }).pipe(sdk(call.grant.secret.accessToken, detailedErrors), Effect.result);
        if (created._tag === "Success") {
          if (created.success.name === undefined || !postPath.test(created.success.name)) {
            return { _tag: "Unknown", reason: "unreadableResponse" } satisfies Outcome;
          }
          return yield* settled(call.grant.secret, created.success);
        }
        const failed = created.failure;
        if (failed._tag === "NoAnswer") {
          return failed.noAnswer.sent === "unsent"
            ? yield* Unavailable.make({ code: failed.noAnswer.reason ?? "noAnswer" })
            : ({ _tag: "Unknown", reason: "noResponse" } satisfies Outcome);
        }
        if (failed._tag === "Unreadable")
          return { _tag: "Unknown", reason: "unreadableResponse" } satisfies Outcome;
        // A server error says nothing of the post, which Google may have made before failing.
        if (failed.status >= 500)
          return { _tag: "Unknown", reason: "noResponse" } satisfies Outcome;
        return yield* refusalOf(failed);
      });

    /**
     * Looks for the call's post among the location's, made since the call
     * began, of its type, with its text and its event's title. One match is
     * the post; none or several settle nothing (Google may not list it
     * yet), and it is never sent again.
     */
    const resume = (call: PublishCall) =>
      Effect.gen(function* () {
        const location = yield* locationOf(call.grant.secret);
        const options = optionsOf(call);
        const type = topicTypes[options.postType ?? "standard"];
        const since = DateTime.toEpochMillis(DateTime.subtractDuration(call.startedAt, clockSkew));
        const matches: Array<LocalPost> = [];
        let pageToken: string | undefined;
        for (let page = 0; page < listPages; page += 1) {
          const listed = yield* listAccountsLocationsLocalPosts({
            parent: location,
            pageSize: 100,
            ...(pageToken === undefined ? {} : { pageToken }),
          }).pipe(sdk(call.grant.secret.accessToken, detailedErrors), Effect.option);
          if (listed._tag === "None")
            return { _tag: "Unknown", reason: "noResponse" } satisfies Outcome;
          matches.push(
            ...(listed.value.localPosts ?? []).filter(
              (post) =>
                post.topicType === type &&
                (post.summary ?? "").trim() === call.text.trim() &&
                (type === "STANDARD" ||
                  (post.event?.title ?? "").trim() === (options.title ?? "").trim()) &&
                Date.parse(post.createTime ?? "") >= since,
            ),
          );
          pageToken = nonBlank(listed.value.nextPageToken) ?? undefined;
          if (pageToken === undefined) break;
        }

        const [only] = matches;
        return matches.length === 1 && only?.name !== undefined && postPath.test(only.name)
          ? liveOf(only)
          : ({ _tag: "Unknown", reason: "noResponse" } satisfies Outcome);
      });

    /** Only a post under the account's own location is asked for. */
    const ownPost = (call: ChangeCall) =>
      Effect.flatMap(locationOf(call.grant.secret), (location) =>
        postPath.test(call.platformPostId) &&
        call.platformPostId.startsWith(`${location}/localPosts/`)
          ? Effect.succeed(call.platformPostId)
          : Effect.fail(ContentRefused.make({ code: "invalidPlatformId" })),
      );

    /** Deletes a local post; one Google no longer has (`NOT_FOUND`) is already gone. */
    const remove = (call: ChangeCall) =>
      Effect.gen(function* () {
        const name = yield* ownPost(call);
        const deleted = yield* deleteAccountsLocationsLocalPosts({ name }).pipe(
          sdk(call.grant.secret.accessToken, detailedErrors),
          Effect.result,
        );
        if (deleted._tag === "Success") return { alreadyGone: false };
        const failed = deleted.failure;
        if (failed._tag === "Answered" && failed.status === 404 && failed.name === "NOT_FOUND")
          return { alreadyGone: true };
        return yield* readRefusalOf(failed);
      });

    /** Replaces a local post's text (`updateMask=summary`): its type, event, offer, button and photos stay. */
    const edit = (call: ChangeCall & { readonly text: string }) =>
      Effect.gen(function* () {
        const name = yield* ownPost(call);
        yield* patchAccountsLocationsLocalPosts({
          name,
          updateMask: "summary",
          summary: call.text,
        }).pipe(sdk(call.grant.secret.accessToken, detailedErrors), Effect.mapError(readRefusalOf));
      });

    const adapter: PlatformAdapter = {
      platform: "googleBusiness",
      capabilities: { server: false, threads: false, maxMedia: 10, lookUp: true },
      signIn,
      renew,
      revoke,
      publish,
      resume,
      remove,
      edit,
    };
    return adapter;
  });
