import { Option, Schema } from "effect";
import type { Content, Part } from "peal-domain-publishing/Post/Content";
import type { Destination } from "peal-domain-publishing/Post/Target";
import { violationsOf } from "peal-domain-publishing/Rules/Check";
import type {
  Facts,
  KnownFile,
  KnownSocialAccount,
} from "peal-domain-publishing/Rules/Known.context";
import { MediaType } from "peal-domain-publishing/Rules/MediaType";
import { Login, PlatformName } from "peal-domain-publishing/Rules/PlatformName";
import {
  measureText,
  partRulesFor,
  rulesFor,
  textLimitsOf,
} from "peal-domain-publishing/Rules/PostText";
import type { TextUnit } from "peal-domain-publishing/Rules/PostText";
import type { Violation } from "peal-domain-publishing/Rules/Violation";
import type { When } from "peal-domain-publishing/Schedule/Schedule";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

// The composer's draft as the person writes it, and what it becomes for
// the publishing model: its content, part by part, the social accounts it
// goes to (one target each, its id kept once made), and the time it is
// given on a zone's wall clock. Everything the composer shows before a
// command is sent comes from the model's own rules (`Rules/Check`,
// `Rules/PostText`), so it counts and refuses as scheduling will.

/** One account the post may go to, as the roster names it (`#channels/accounts.ts`). */
export interface Account {
  readonly id: string;
  readonly platform: string;
  readonly login: string | null;
  readonly status: string;
}

/** The composer's state: the parts, and where the post goes. */
export interface Draft {
  /** Each part as the model keeps it: its overrides and alt texts kept. */
  readonly parts: readonly Part[];
  /** The poll the post asks, kept as it was written. */
  readonly poll: Content["poll"];
  /** The accounts chosen, in the order they were picked. */
  readonly accounts: readonly string[];
  /**
   * The targets the post had, by account: their ids and options are kept
   * when an account stays, so the model sees the same target.
   */
  readonly targets: Readonly<Record<string, Destination>>;
}

const emptyPart: Part = { delaySeconds: 0, media: [], text: "" };

/** A new post: one empty part, no account. */
export const emptyDraft: Draft = {
  accounts: [],
  parts: [emptyPart],
  poll: undefined,
  targets: {},
};

/**
 * A post the model holds, as the composer edits it. An account taken off
 * the post before it went out (`dropped`) is no longer one of its own.
 */
export const draftOf = (post: {
  readonly content: Content;
  readonly targets: readonly (Destination & {
    readonly status?: { readonly _tag: string; readonly dropped?: boolean };
  })[];
}): Draft => {
  const kept = post.targets.filter(
    (target) =>
      !(target.status?._tag === "Cancelled" && target.status.dropped === true)
  );

  return {
    accounts: kept.map((target) => target.socialAccountId),
    parts: post.content.parts,
    poll: post.content.poll,
    targets: Object.fromEntries(
      kept.map((target) => [
        target.socialAccountId,
        target.options === undefined
          ? {
              socialAccountId: target.socialAccountId,
              targetId: target.targetId,
            }
          : {
              options: target.options,
              socialAccountId: target.socialAccountId,
              targetId: target.targetId,
            },
      ])
    ),
  };
};

/** The draft's content, as `CreatePost`, `EditPost` and `SendPost` take it. */
export const contentOf = (draft: Draft): Content =>
  draft.poll === undefined
    ? { parts: draft.parts }
    : { parts: draft.parts, poll: draft.poll };

/**
 * Where the post goes: an account it already went to keeps its target,
 * another gets a target id `newId` makes.
 */
export const destinationsOf = (
  draft: Draft,
  newId: () => string
): readonly Destination[] =>
  draft.accounts.map(
    (account) =>
      draft.targets[account] ?? {
        socialAccountId: SocialAccountId.make(account),
        targetId: PostTargetId.make(newId()),
      }
  );

/**
 * Gives every chosen account a target id once, so checking and sending
 * name the same targets, and a retry sends the same ones.
 */
export const withTargets = (draft: Draft, newId: () => string): Draft => ({
  ...draft,
  targets: Object.fromEntries(
    destinationsOf(draft, newId).map((target) => [
      target.socialAccountId,
      target,
    ])
  ),
});

/** Picks an account, or leaves it out. */
export const toggleAccount = (draft: Draft, account: string): Draft =>
  draft.accounts.includes(account)
    ? {
        ...draft,
        accounts: draft.accounts.filter((each) => each !== account),
        // An account left out has no text of its own any more: the model
        // refuses an override for an account the post does not go to.
        parts: draft.parts.map((part) => withoutOverride(part, account)),
      }
    : { ...draft, accounts: [...draft.accounts, account] };

const withoutOverride = (part: Part, account: string): Part => {
  const overrides = (part.overrides ?? []).filter(
    (each) => each.socialAccountId !== account
  );

  const { overrides: _gone, ...rest } = part;

  return overrides.length === 0 ? rest : { ...rest, overrides };
};

/** Changes one part's text for every account. */
export const withText = (draft: Draft, index: number, text: string): Draft =>
  withPart(draft, index, (part) => ({ ...part, text }));

/**
 * Gives one account a text of its own in a part, or, for an empty text,
 * takes it away (its files of its own go with it).
 */
export const withOwnText = (
  draft: Draft,
  index: number,
  account: string,
  text: string | null
): Draft =>
  withPart(draft, index, (part) => {
    if (text === null) {
      return withoutOverride(part, account);
    }

    const others = (part.overrides ?? []).filter(
      (each) => each.socialAccountId !== account
    );

    const own = (part.overrides ?? []).find(
      (each) => each.socialAccountId === account
    );

    return {
      ...part,
      overrides: [
        ...others,
        {
          ...own,
          socialAccountId: SocialAccountId.make(account),
          text,
        },
      ],
    };
  });

/** The text of its own an account has in a part, if any. */
export const ownTextOf = (part: Part, account: string): string | undefined =>
  (part.overrides ?? []).find((each) => each.socialAccountId === account)?.text;

/** Attaches a file to a part, or takes it off. */
export const toggleMedia = (
  draft: Draft,
  index: number,
  assetId: string
): Draft =>
  withPart(draft, index, (part) =>
    part.media.includes(MediaAssetId.make(assetId))
      ? {
          ...part,
          altTexts: (part.altTexts ?? []).filter(
            (each) => each.assetId !== assetId
          ),
          media: part.media.filter((each) => each !== assetId),
        }
      : { ...part, media: [...part.media, MediaAssetId.make(assetId)] }
  );

/** Adds a part after the last one. */
export const addPart = (draft: Draft): Draft => ({
  ...draft,
  parts: [...draft.parts, emptyPart],
});

/** Removes a part after the first. */
export const removePart = (draft: Draft, index: number): Draft =>
  index === 0
    ? draft
    : { ...draft, parts: draft.parts.filter((_, at) => at !== index) };

/** How long a part waits after the one before it. */
export const withDelay = (
  draft: Draft,
  index: number,
  delaySeconds: number
): Draft => withPart(draft, index, (part) => ({ ...part, delaySeconds }));

const withPart = (
  draft: Draft,
  index: number,
  change: (part: Part) => Part
): Draft => ({
  ...draft,
  parts: draft.parts.map((part, at) => (at === index ? change(part) : part)),
});

const isPlatform = Schema.is(PlatformName);

const isMediaType = Schema.is(MediaType);

const isLogin = Schema.is(Login);

/** The accounts a post can go to: active, on a platform that takes posts. */
export const postableAccounts = (
  accounts: readonly Account[]
): readonly KnownSocialAccount[] =>
  accounts.flatMap((account) =>
    account.status === "active" && isPlatform(account.platform)
      ? [
          {
            login: isLogin(account.login) ? account.login : null,
            platform: account.platform,
            socialAccountId: SocialAccountId.make(account.id),
          },
        ]
      : []
  );

/** A file of the workspace as the media model describes it. */
export interface File {
  readonly id: string;
  readonly contentType: string | null;
  readonly byteSize: number;
  readonly ready: boolean;
  readonly width: number | null;
  readonly height: number | null;
  readonly durationMs: number | null;
}

/** The files a post can show: ready, of a type Peal sends. */
export const readyFiles = (files: readonly File[]): readonly KnownFile[] =>
  files.flatMap((file) =>
    file.ready && isMediaType(file.contentType)
      ? [
          {
            assetId: MediaAssetId.make(file.id),
            byteSize: file.byteSize,
            durationMs: file.durationMs,
            height: file.height,
            type: file.contentType,
            width: file.width,
          },
        ]
      : []
  );

/**
 * What each chosen account's platform would refuse, as `SchedulePost`
 * checks it: none while nothing is chosen, as the composer says so
 * itself.
 */
export const problemsOf = (
  draft: Draft,
  facts: Facts,
  newId: () => string
): readonly Violation[] =>
  draft.accounts.length === 0
    ? []
    : violationsOf(contentOf(draft), destinationsOf(draft, newId), facts);

/** How one part's text fits one account's platform. */
export interface Count {
  readonly account: string;
  readonly part: number;
  readonly length: number;
  /** None where the platform has no limit Peal knows of. */
  readonly maximum: number | null;
  readonly unit: TextUnit;
  readonly over: boolean;
}

/**
 * Each chosen account's room, part by part, as its platform counts: the
 * text it receives (its own, or the part's), against the first limit its
 * rules set for a part with or without files.
 */
export const countsOf = (
  draft: Draft,
  accounts: readonly KnownSocialAccount[]
): readonly Count[] =>
  draft.accounts.flatMap((account) => {
    const known = accounts.find(
      ({ socialAccountId }) => socialAccountId === account
    );

    if (known === undefined) {
      return [];
    }

    const options = draft.targets[account]?.options;

    return draft.parts.map((part, index): Count => {
      const override = (part.overrides ?? []).find(
        (each) => each.socialAccountId === account
      );

      const text = override?.text ?? part.text;
      const media = override?.media ?? part.media;

      const rules =
        index === 0
          ? rulesFor(known.platform, options)
          : partRulesFor(known.platform, options);

      const [limit] = textLimitsOf(rules, media.length > 0);
      const unit = limit?.unit ?? "graphemes";
      const length = measureText(text, unit);

      return {
        account,
        length,
        maximum: limit?.maximum ?? null,
        over: limit !== undefined && length > limit.maximum,
        part: index,
        unit,
      };
    });
  });

/** A date, a time of day and a zone, as the schedule's fields hold them. */
export interface WallClockChoice {
  readonly date: {
    readonly year: number;
    readonly month: number;
    readonly day: number;
  };
  /** `HH:mm`. */
  readonly time: string;
  readonly timeZone: string;
}

const decodeTimeZone = Schema.decodeUnknownOption(TimeZone);

/**
 * The time a choice asks the model for, on the zone's wall clock, which
 * the model turns into an instant by its own rule for the hours clocks
 * skip or repeat: none for a time or zone that is not one.
 */
export const whenOf = (choice: WallClockChoice): Option.Option<When> => {
  const valid = /^\d{2}:\d{2}$/u.test(choice.time);
  const [hour = 0, minute = 0] = choice.time.split(":").map(Number);

  return !valid || hour > 23 || minute > 59
    ? Option.none()
    : decodeTimeZone(choice.timeZone).pipe(
        Option.map((timeZone): When => ({
          _tag: "WallClock",
          date: choice.date,
          time: { hour, minute },
          timeZone,
        }))
      );
};

/** Now, on the person's zone, which the post keeps as its own. */
export const nowIn = (timeZone: string): Option.Option<When> =>
  decodeTimeZone(timeZone).pipe(
    Option.map((zone): When => ({ _tag: "Now", timeZone: zone }))
  );
