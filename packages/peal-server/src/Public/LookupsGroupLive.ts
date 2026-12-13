import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as Headers from "effect/http/Headers";
import * as Match from "effect/Match";
import { Forbidden, SocialAccountNotFound } from "peal-contract/Errors";
import {
  type LookupDescription,
  type LookupField,
  LookupInputInvalid,
  LookupNotFound,
  type LookupQuery,
  type LookupResult,
  lookupsOf,
  PlatformRateLimited,
  PlatformUnreachable,
  SocialAccountCannotPost,
  type TikTokAccount,
} from "peal-contract/LookupsGroup";
import { PublicApi } from "peal-contract/PublicApi";
import type { Answer, Ask } from "peal-domain-publishing/Lookup/Ask";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { createPosts } from "peal-domain-publishing/Permissions";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import type { ReadRefusal } from "../Platforms/Adapter.ts";
import { type GateFailure, PlatformCalls } from "../Platforms/Calls.ts";
import type { ContentRefused } from "../Platforms/Refusal/ContentRefused.ts";
import { PlatformAdapters } from "../Platforms/Registry.ts";
import { looks } from "../Publishing/LookupsLive.ts";
import { SocialAccountAnswers } from "./Answering.ts";
import { answer, atSurface, callerOf, workspaceOf } from "./Domain.ts";

/** The model's refusal of a lookup, as the contract says it. */
const failed = ({
  reason,
}: {
  readonly reason: "notSupported" | "unavailable" | "rateLimited" | "reconnectNeeded" | "notFound";
}) =>
  Match.value(reason).pipe(
    Match.literalsExhaustive({
      notSupported: () => LookupNotFound.make({}),
      notFound: () => LookupInputInvalid.make({}),
      reconnectNeeded: () => SocialAccountCannotPost.make({}),
      rateLimited: () => PlatformRateLimited.make({}),
      unavailable: () => PlatformUnreachable.make({}),
    }),
  );

/** The model's ask for a lookup and its input: only the fields the description lists, the required ones present. */
const askOf = (
  lookup: LookupDescription,
  query: LookupQuery,
): Effect.Effect<Ask, LookupInputInvalid> => {
  const taken = new Set<LookupField>(lookup.input.map(({ field }) => field));
  const sent = (Object.keys(query) as Array<LookupField>).find((field) => !taken.has(field));
  if (sent !== undefined) return Effect.fail(LookupInputInvalid.make({ field: sent }));
  const missing = lookup.input.find(
    ({ field, required }) => required && query[field] === undefined,
  );
  if (missing !== undefined) return Effect.fail(LookupInputInvalid.make({ field: missing.field }));
  const cursor = query.cursor ?? null;
  return Effect.succeed(
    Match.value(lookup.name).pipe(
      Match.withReturnType<Ask>(),
      Match.literalsExhaustive({
        pinterestBoards: () => ({ _tag: "PinterestBoards", cursor }),
        pinterestBoardSections: () => ({
          _tag: "PinterestBoardSections",
          boardId: query.boardId ?? "",
          cursor,
        }),
        youtubePlaylists: () => ({ _tag: "YouTubePlaylists", cursor }),
        youtubeCaptions: () => ({ _tag: "YouTubeCaptions", videoId: query.videoId ?? "" }),
        youtubeVideoCategories: () => ({
          _tag: "YouTubeVideoCategories",
          regionCode: query.regionCode ?? null,
          language: query.language ?? null,
        }),
        linkedinOrganizations: () => ({
          _tag: "LinkedInOrganizations",
          vanityName: query.vanityName ?? "",
        }),
        tiktokCreator: () => ({ _tag: "TikTokCreator" }),
      }),
    ),
  );
};

/** A TikTok creator's answer, in the contract's words. */
const tiktokOf = (
  answered: Extract<Answer, { readonly _tag: "TikTokCreator" }>,
): TikTokAccount => ({
  posting:
    answered.posting._tag === "Ready"
      ? {
          _tag: "ready",
          creator: {
            ...answered.posting.creator,
            privacyLevels: [...answered.posting.creator.privacyLevels],
          },
        }
      : { _tag: "blocked", reason: answered.posting.reason },
  takesPhotos: answered.takesPhotos,
});

/** The model's answer as a page of the contract's result. */
const resultOf = (answered: Answer): LookupResult | undefined =>
  Match.value(answered).pipe(
    Match.withReturnType<LookupResult | undefined>(),
    Match.tagsExhaustive({
      PinterestBoards: (a) => ({
        _tag: "pinterestBoards",
        items: [...a.boards],
        nextCursor: a.cursor,
      }),
      PinterestBoardSections: (a) => ({
        _tag: "pinterestBoardSections",
        items: [...a.sections],
        nextCursor: a.cursor,
      }),
      YouTubePlaylists: (a) => ({
        _tag: "youtubePlaylists",
        items: [...a.playlists],
        nextCursor: a.cursor,
      }),
      YouTubeCaptions: (a) => ({
        _tag: "youtubeCaptions",
        items: [...a.captions],
        nextCursor: null,
      }),
      YouTubeVideoCategories: (a) => ({
        _tag: "youtubeVideoCategories",
        items: [...a.categories],
        nextCursor: null,
      }),
      LinkedInOrganizations: (a) => ({
        _tag: "linkedinOrganizations",
        items: [...a.organizations],
        nextCursor: null,
      }),
      TikTokCreator: (a) => ({ _tag: "tiktokCreator", items: [tiktokOf(a)], nextCursor: null }),
      Restrictions: () => undefined,
    }),
  );

/**
 * The lookups group: what a social account's platform tells about the
 * account, through the publishing model's `Lookup` query (fresh from the
 * platform, through the account's gate), the social accounts model saying
 * which lookups an account has. In process, as the request's caller.
 */
export const LookupsGroupLive = HttpApiBuilder.group(PublicApi, "lookups", (handlers) =>
  Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    const socialAccounts = yield* SocialAccountsApi.Client;
    // Running a lookup needs `post:create`, not the account's read: its platform is read through `answers` (`Answering.ts`).
    const answers = yield* SocialAccountAnswers;
    const calls = yield* PlatformCalls;
    const adapters = yield* PlatformAdapters;

    const mapPlatformFailure = (failure: ReadRefusal | ContentRefused | GateFailure) =>
      Match.value(failure).pipe(
        Match.tags({
          RateLimited: () => PlatformRateLimited.make({}),
          ContentRefused: () => LookupInputInvalid.make({}),
          TokenRefused: () => SocialAccountCannotPost.make({}),
          Unusable: (unusable) =>
            unusable.reason === "disconnected"
              ? LookupInputInvalid.make({})
              : SocialAccountCannotPost.make({}),
        }),
        Match.orElse(() => PlatformUnreachable.make({})),
      );

    const requirePlatformAccount = Effect.fn(function* (
      platform: "youtube" | "pinterest",
      id: string,
      requestHeaders: Headers.Headers,
      askedWorkspace: string | undefined,
    ) {
      const { actor } = yield* callerOf(requestHeaders, askedWorkspace, { write: true });
      if (
        actor._tag !== "Member" ||
        !actor.permissions.includes(createPosts) ||
        (actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined)
      ) {
        return yield* Forbidden.make({ reason: "missingPermission", permission: createPosts });
      }
      const state = yield* answers.Details.get(SocialAccountId.make(id), {
        headers: atSurface("api", requestHeaders),
      }).pipe(
        answer({ AccountNotFound: () => SocialAccountNotFound.make({ socialAccountId: id }) }),
      );
      if (state === null || state._tag !== "Present" || state.platform !== platform) {
        return yield* SocialAccountNotFound.make({ socialAccountId: id });
      }

      return SocialAccountId.make(id);
    });

    /** The lookups the social account has, or SocialAccountNotFound. */
    const lookupsOfAccount = Effect.fn(function* (
      id: string,
      headers: Headers.Headers,
      from: typeof socialAccounts = socialAccounts,
    ) {
      const state = yield* from.Details.get(SocialAccountId.make(id), {
        headers: atSurface("api", headers),
      }).pipe(
        answer({ AccountNotFound: () => SocialAccountNotFound.make({ socialAccountId: id }) }),
      );
      if (state === null || state._tag !== "Present")
        return yield* SocialAccountNotFound.make({ socialAccountId: id });

      return lookupsOf(state.platform, state.login);
    });

    const look = (id: string, ask: Ask, headers: Headers.Headers) =>
      publishing
        .Lookup(
          { socialAccountId: SocialAccountId.make(id), ask },
          { headers: atSurface("api", headers) },
        )
        .pipe(
          answer({
            LookupFailed: failed,
            UnknownSocialAccounts: () => SocialAccountNotFound.make({ socialAccountId: id }),
          }),
        );

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);

          return { items: [...(yield* lookupsOfAccount(params.socialAccountId, request.headers))] };
        }),
      )
      .handle(
        "run",
        Effect.fn(function* ({ headers, params, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const lookup = (yield* lookupsOfAccount(
            params.socialAccountId,
            request.headers,
            answers,
          )).find(({ name }) => name === params.name);
          if (lookup === undefined) return yield* LookupNotFound.make({});
          const answered = yield* look(
            params.socialAccountId,
            yield* askOf(lookup, query),
            request.headers,
          );

          const result = resultOf(answered);
          return result === undefined ? yield* PlatformUnreachable.make({}) : result;
        }),
      )
      .handle(
        "tiktokCreator",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const lookups = yield* lookupsOfAccount(params.socialAccountId, request.headers, answers);
          if (!lookups.some(({ name }) => name === "tiktokCreator")) {
            return yield* SocialAccountNotFound.make({ socialAccountId: params.socialAccountId });
          }
          const answered = yield* look(
            params.socialAccountId,
            { _tag: "TikTokCreator" },
            request.headers,
          ).pipe(
            Effect.catchTags({
              LookupNotFound: () =>
                Effect.fail(
                  SocialAccountNotFound.make({ socialAccountId: params.socialAccountId }),
                ),
              LookupInputInvalid: () => Effect.fail(PlatformUnreachable.make({})),
            }),
          );

          return answered._tag === "TikTokCreator"
            ? tiktokOf(answered)
            : yield* PlatformUnreachable.make({});
        }),
      )
      .handle(
        "createYouTubePlaylist",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const accountId = yield* requirePlatformAccount(
            "youtube",
            params.socialAccountId,
            request.headers,
            headers["peal-workspace"],
          );
          const adapter = adapters.of("youtube");
          if (!looks(adapter) || adapter.createPlaylist === undefined) {
            return yield* PlatformUnreachable.make({});
          }
          const createPlaylist = adapter.createPlaylist;
          return yield* calls
            .withToken(
              accountId,
              (grant) =>
                createPlaylist(grant, {
                  title: payload.title,
                  description: payload.description ?? null,
                  privacy: payload.privacy ?? "private",
                }),
              (failure) => failure._tag === "TokenRefused",
            )
            .pipe(Effect.mapError(mapPlatformFailure));
        }),
      )
      .handle(
        "createPinterestBoard",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const accountId = yield* requirePlatformAccount(
            "pinterest",
            params.socialAccountId,
            request.headers,
            headers["peal-workspace"],
          );
          const adapter = adapters.of("pinterest");
          if (!looks(adapter) || adapter.createBoard === undefined) {
            return yield* PlatformUnreachable.make({});
          }
          const createBoard = adapter.createBoard;
          return yield* calls
            .withToken(
              accountId,
              (grant) =>
                createBoard(grant, {
                  name: payload.name,
                  description: payload.description ?? null,
                  privacy: payload.privacy ?? "PUBLIC",
                }),
              (failure) => failure._tag === "TokenRefused",
            )
            .pipe(Effect.mapError(mapPlatformFailure));
        }),
      );
  }),
);
