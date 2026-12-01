import { Cause, Exit, Option, Schema } from "effect";

// Why a change to a feed failed, as the Feeds.errors catalogue explains
// it, from the publishing model's refusals.

export type FeedError =
  | {
      readonly key:
        | "forbidden"
        | "noQueue"
        | "notFound"
        | "unknown"
        | "unknownChannels";
    }
  | {
      readonly key: "address";
      readonly reason: "credentials" | "malformed" | "notHttps" | "notPublic";
    }
  | {
      readonly key: "template";
      readonly placeholder: string;
      readonly reason: "empty" | "tooLong" | "unknownPlaceholder";
    }
  | { readonly key: "readsLimited"; readonly minutes: number }
  | { readonly allowed: number; readonly key: "tooMany" };

const Address = Schema.Struct({
  _tag: Schema.Literal("FeedAddressRefused"),
  reason: Schema.Literals([
    "credentials",
    "malformed",
    "notHttps",
    "notPublic",
  ]),
});

const Template = Schema.Struct({
  _tag: Schema.Literal("FeedTemplateInvalid"),
  placeholder: Schema.NullOr(Schema.String),
  reason: Schema.Literals(["empty", "tooLong", "unknownPlaceholder"]),
});

const Limited = Schema.Struct({
  _tag: Schema.Literal("FeedReadsLimited"),
  retryAfterSeconds: Schema.Number,
});

const TooMany = Schema.Struct({
  _tag: Schema.Literal("TooManyFeeds"),
  allowed: Schema.Number,
});

const Tagged = Schema.Struct({ _tag: Schema.String });

const keys = new Map<
  string,
  "forbidden" | "noQueue" | "notFound" | "unknownChannels"
>([
  ["FeedNotFound", "notFound"],
  ["MissingPermission", "forbidden"],
  ["QueueNotFound", "noQueue"],
  ["UnknownSocialAccounts", "unknownChannels"],
]);

// The model's refusals the catalogue has words for, in the order they are
// tried, any other by its tag.
const Refusal = Schema.Union([Template, Address, Limited, TooMany, Tagged]);

const decodeRefusal = Schema.decodeUnknownOption(Refusal);

// The refusal in the catalogue's terms.
const explain = (refusal: typeof Refusal.Type): FeedError => {
  if ("placeholder" in refusal) {
    return {
      key: "template",
      placeholder: refusal.placeholder ?? "",
      reason: refusal.reason,
    };
  }

  if ("reason" in refusal) {
    return { key: "address", reason: refusal.reason };
  }

  if ("retryAfterSeconds" in refusal) {
    return {
      key: "readsLimited",
      minutes: Math.max(1, Math.ceil(refusal.retryAfterSeconds / 60)),
    };
  }

  if ("allowed" in refusal) {
    return { allowed: refusal.allowed, key: "tooMany" };
  }

  return { key: keys.get(refusal._tag) ?? "unknown" };
};

/** How a call ended, for the catalogue to explain, or none if it worked. */
export const feedErrorOf = <A, E>(
  exit: Exit.Exit<A, E>
): Option.Option<FeedError> =>
  Exit.isSuccess(exit)
    ? Option.none()
    : Option.some(
        Cause.findErrorOption(exit.cause).pipe(
          Option.flatMap(decodeRefusal),
          Option.map(explain),

          Option.getOrElse((): FeedError => ({ key: "unknown" }))
        )
      );
