import { Effect, Option, Schema } from "effect";
import { Atom } from "effect/reactivity";
import {
  TikTokBlock as TikTokBlockSchema,
  TikTokCreator as TikTokCreatorSchema,
} from "peal-domain-publishing/Lookup/Ask";
import type { Answer, Ask } from "peal-domain-publishing/Lookup/Ask";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import { domainRuntime } from "#api/atoms.ts";
import {
  inWorkspace,
  MediaApi,
  PublishingApi,
  SocialAccountsApi,
} from "#api/domain.ts";
import { channelsChanged } from "#channels/accounts.ts";
import { mediaKey } from "#media/atoms.ts";
import { withDetails } from "#media/media.ts";
import type { Media } from "#media/media.ts";

import { gatesNeedingReconnect } from "./bluesky-account.ts";
import type { LookupItems } from "./lookup-choices.ts";
import type { TikTokAccount } from "./tiktok-account.ts";

// What the composer's options read beyond the platform's rules, fresh
// from the platform each time: a TikTok channel's creator (the server's
// own route), and through the publishing model's `Lookup` a Pinterest
// account's boards and a board's sections and what a Bluesky account must
// be reconnected to set; and the library file a media option names. A lookup the platform's adapter does
// not answer fails with `LookupFailed` (`notSupported`), which the fields
// word as this server not reading the list (`#posts/lookup-choices.ts`).

/** A board, or a board's section, of a Pinterest account. */
export interface PinterestPlace {
  readonly id: string;
  readonly name: string;
}

/** The key of a channel's lookup: its workspace, then the channel. */
export const lookupKey = (workspaceId: string, channelId: string): string =>
  `${workspaceId} ${channelId}`;

// One ask of a channel's platform.
const look = (workspaceId: string, channelId: string, ask: Ask) =>
  PublishingApi.Client.pipe(
    Effect.flatMap((publishing) =>
      publishing.Lookup(
        { ask, socialAccountId: SocialAccountId.make(channelId) },
        inWorkspace(workspaceId)
      )
    )
  );

const TikTokAccountSchema = Schema.Struct({
  posting: Schema.Union([
    Schema.TaggedStruct("ready", { creator: TikTokCreatorSchema }),
    Schema.TaggedStruct("blocked", { reason: TikTokBlockSchema }),
  ]),
  takesPhotos: Schema.Boolean,
});

const decodeAccount = Schema.decodeUnknownOption(TikTokAccountSchema);

// The server's refusal, as its body names it (`{ "_tag": "CannotPost",
// "reason": "reconnect" }`); one that does not read is the platform's.
const RouteRefusalSchema = Schema.Struct({
  _tag: Schema.String,
  reason: Schema.optionalKey(Schema.String),
});

/** Why the server did not answer a TikTok creator. */
export type RouteRefusal = typeof RouteRefusalSchema.Type;

const decodeRefusal = Schema.decodeUnknownOption(RouteRefusalSchema);

const unreadable: RouteRefusal = { _tag: "PlatformUnreachable" };

/**
 * A TikTok channel's creator, as TikTok says they may post now
 * (`lookupKey`): the server's
 * `GET /api/v1/social-accounts/:id/tiktok-creator`, read through the
 * account's gate, on the app's origin, which forwards it.
 */
export const tiktokCreator = Atom.family((key: string) => {
  const [workspaceId = "", channelId = ""] = key.split(" ");

  return Atom.make(
    Effect.tryPromise({
      catch: () => unreadable,
      try: async () => {
        const response = await fetch(
          `/api/v1/social-accounts/${encodeURIComponent(channelId)}/tiktok-creator`,
          {
            credentials: "same-origin",
            headers: inWorkspace(workspaceId).headers,
          }
        );

        const body: unknown = await response.json().catch(() => null);

        return { body, ok: response.ok };
      },
    }).pipe(
      Effect.flatMap(({ body, ok }) =>
        ok
          ? Option.match(decodeAccount(body), {
              onNone: () => Effect.fail(unreadable),
              onSome: (account): Effect.Effect<TikTokAccount> =>
                Effect.succeed(account),
            })
          : Effect.fail(Option.getOrElse(decodeRefusal(body), () => unreadable))
      )
    )
  );
});

/** The platform answered another ask than this one's: never, but typed. */
interface OtherAnswer {
  readonly _tag: "OtherAnswer";
}

const otherAnswer: OtherAnswer = { _tag: "OtherAnswer" };

/** How many pages of a list the composer reads at most. */
export const lookupPages = 10;

// Every page of a list, `lookupPages` at most: its items, and whether
// pages were left unread.
const pages = <Item, E, R>(
  read: (
    cursor: string | null
  ) => Effect.Effect<
    { readonly items: readonly Item[]; readonly cursor: string | null },
    E,
    R
  >
): Effect.Effect<LookupItems<Item>, E, R> => {
  const from = (
    cursor: string | null,
    left: number,
    kept: readonly Item[]
  ): Effect.Effect<LookupItems<Item>, E, R> =>
    read(cursor).pipe(
      Effect.flatMap((page) => {
        const items = [...kept, ...page.items];

        if (page.cursor === null) {
          return Effect.succeed({ items, truncated: false });
        }

        return left <= 1
          ? Effect.succeed({ items, truncated: true })
          : from(page.cursor, left - 1, items);
      })
    );

  return from(null, lookupPages, []);
};

const placesOf = (
  answer: Answer
): Effect.Effect<
  { readonly items: readonly PinterestPlace[]; readonly cursor: string | null },
  OtherAnswer
> => {
  if (answer._tag === "PinterestBoards") {
    return Effect.succeed({ cursor: answer.cursor, items: answer.boards });
  }

  return answer._tag === "PinterestBoardSections"
    ? Effect.succeed({ cursor: answer.cursor, items: answer.sections })
    : Effect.fail(otherAnswer);
};

/** A Pinterest account's boards (`lookupKey`). */
export const pinterestBoards = Atom.family((key: string) => {
  const [workspaceId = "", channelId = ""] = key.split(" ");

  return domainRuntime.atom(
    pages((cursor) =>
      look(workspaceId, channelId, { _tag: "PinterestBoards", cursor }).pipe(
        Effect.flatMap(placesOf)
      )
    )
  );
});

const boardIdPattern = /^\d{1,64}$/u;

/**
 * The sections of one of a Pinterest account's boards (`lookupKey`, then
 * the board's id): none for a board not chosen, or an id that is no
 * board's.
 */
export const pinterestBoardSections = Atom.family((key: string) => {
  const [workspaceId = "", channelId = "", boardId = ""] = key.split(" ");

  return domainRuntime.atom(
    boardIdPattern.test(boardId)
      ? pages((cursor) =>
          look(workspaceId, channelId, {
            _tag: "PinterestBoardSections",
            boardId,
            cursor,
          }).pipe(Effect.flatMap(placesOf))
        )
      : Effect.succeed<LookupItems<PinterestPlace>>({
          items: [],
          truncated: false,
        })
  );
});

// The scopes the account granted, as the social accounts model keeps
// them (`Details`): none for an account gone.
const scopesOf = (workspaceId: string, channelId: string) =>
  SocialAccountsApi.Client.pipe(
    Effect.flatMap((accounts) =>
      accounts.Details.get(
        SocialAccountId.make(channelId),
        inWorkspace(workspaceId)
      )
    ),
    Effect.map((details): readonly string[] =>
      details?._tag === "Present" ? details.scopes : []
    )
  );

/**
 * The options a Bluesky channel must be reconnected to set (`lookupKey`):
 * what its platform restricts, as the model's `Restrictions` answer says,
 * or, where the platform's adapter does not answer it, the gates its
 * granted scopes do not let Peal write.
 */
export const blueskyReconnect = Atom.family((key: string) => {
  const [workspaceId = "", channelId = ""] = key.split(" ");

  return domainRuntime
    .atom(
      look(workspaceId, channelId, { _tag: "Restrictions" }).pipe(
        Effect.flatMap(
          (answer): Effect.Effect<readonly string[], OtherAnswer> =>
            answer._tag === "Restrictions"
              ? Effect.succeed(
                  answer.restrictions.flatMap((restriction) =>
                    restriction._tag === "OptionNeedsReconnect"
                      ? [restriction.field]
                      : []
                  )
                )
              : Effect.fail(otherAnswer)
        ),
        Effect.catchTag("LookupFailed", () =>
          scopesOf(workspaceId, channelId).pipe(
            Effect.map(gatesNeedingReconnect)
          )
        )
      )
    )
    .pipe(Atom.withReactivity(channelsChanged(workspaceId)));
});

/** The key of a library file: its workspace, then its id. */
export const fileKey = (workspaceId: string, mediaId: string): string =>
  `${workspaceId} ${mediaId}`;

/** The file a media option names is gone from the library. */
interface FileGone {
  readonly _tag: "FileGone";
}

const fileGone: FileGone = { _tag: "FileGone" };

/** A file of the library as a media option shows it, read once (`fileKey`). */
export const optionFile = Atom.family((key: string) => {
  const [workspaceId = "", mediaId = ""] = key.split(" ");

  return domainRuntime
    .atom(
      MediaApi.Client.pipe(
        Effect.flatMap((media) =>
          media.Details.get(
            MediaAssetId.make(mediaId),
            inWorkspace(workspaceId)
          )
        ),
        Effect.flatMap((details): Effect.Effect<Media, FileGone> =>
          details === null ||
          details.status === null ||
          details.contentType === null ||
          details.kind === null ||
          details.createdAt === null
            ? Effect.fail(fileGone)
            : Effect.succeed(
                withDetails(
                  {
                    aiGenerated: false,
                    altText: null,
                    byteSize: details.byteSize,
                    contentType: details.contentType,
                    createdAt: details.createdAt,
                    dimensions: null,
                    durationMs: null,
                    fileName: null,
                    id: mediaId,
                    kind: details.kind,
                    pageCount: null,
                    status: details.status,
                    url: null,
                  },
                  details
                )
              )
        )
      )
    )
    .pipe(Atom.withReactivity([mediaKey(workspaceId)]));
});
