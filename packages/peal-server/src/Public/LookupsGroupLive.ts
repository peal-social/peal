import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as Headers from "effect/http/Headers";
import { SocialAccountNotFound } from "peal-contract/Errors";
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
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { SocialAccountAnswers } from "./Answering.ts";
import { answer, atSurface, workspaceOf } from "./Domain.ts";

/** The model's refusal of a lookup, as the contract says it. */
const failed = ({
  reason,
}: {
  readonly reason: "notSupported" | "unavailable" | "rateLimited" | "reconnectNeeded" | "notFound";
}) => {
  switch (reason) {
    case "notSupported":
      return LookupNotFound.make({});
    case "notFound":
      return LookupInputInvalid.make({});
    case "reconnectNeeded":
      return SocialAccountCannotPost.make({});
    case "rateLimited":
      return PlatformRateLimited.make({});
    case "unavailable":
      return PlatformUnreachable.make({});
  }
};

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
  switch (lookup.name) {
    case "pinterestBoards":
      return Effect.succeed({ _tag: "PinterestBoards", cursor });
    case "pinterestBoardSections":
      return Effect.succeed({
        _tag: "PinterestBoardSections",
        boardId: query.boardId ?? "",
        cursor,
      });
    case "youtubePlaylists":
      return Effect.succeed({ _tag: "YouTubePlaylists", cursor });
    case "youtubeVideoCategories":
      return Effect.succeed({
        _tag: "YouTubeVideoCategories",
        regionCode: query.regionCode ?? null,
        language: query.language ?? null,
      });
    case "linkedinOrganizations":
      return Effect.succeed({ _tag: "LinkedInOrganizations", vanityName: query.vanityName ?? "" });
    case "tiktokCreator":
      return Effect.succeed({ _tag: "TikTokCreator" });
  }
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
const resultOf = (answered: Answer): LookupResult | undefined => {
  switch (answered._tag) {
    case "PinterestBoards":
      return { _tag: "pinterestBoards", items: [...answered.boards], nextCursor: answered.cursor };
    case "PinterestBoardSections":
      return {
        _tag: "pinterestBoardSections",
        items: [...answered.sections],
        nextCursor: answered.cursor,
      };
    case "YouTubePlaylists":
      return {
        _tag: "youtubePlaylists",
        items: [...answered.playlists],
        nextCursor: answered.cursor,
      };
    case "YouTubeVideoCategories":
      return { _tag: "youtubeVideoCategories", items: [...answered.categories], nextCursor: null };
    case "LinkedInOrganizations":
      return {
        _tag: "linkedinOrganizations",
        items: [...answered.organizations],
        nextCursor: null,
      };
    case "TikTokCreator":
      return { _tag: "tiktokCreator", items: [tiktokOf(answered)], nextCursor: null };
    case "Restrictions":
      return undefined;
  }
};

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
      );
  }),
);
