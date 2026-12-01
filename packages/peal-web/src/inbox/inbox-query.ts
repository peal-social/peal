import { Option, Schema } from "effect";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/** Which threads the list shows: the inbox model filters them. */
export interface ThreadFilter {
  /** One social account's threads only, or every one's when null. */
  readonly channelId: string | null;
  /** Only threads with a comment waiting for an answer. */
  readonly unanswered: boolean;
}

/** What the inbox model's `Threads` is asked: only what the filter narrows. */
export interface ThreadsAsked {
  readonly socialAccountId?: SocialAccountId;
  readonly waiting?: true;
}

/** What `Threads` is asked for the filter. */
export const threadsInput = (filter: ThreadFilter): ThreadsAsked => {
  if (filter.channelId === null) {
    return filter.unanswered ? { waiting: true } : {};
  }

  const socialAccountId = SocialAccountId.make(filter.channelId);

  return filter.unanswered
    ? { socialAccountId, waiting: true }
    : { socialAccountId };
};

// What the inbox's list shows, kept in the address (DESIGN.md, "Filters
// and display"), on the inbox and on every item it opens: the tab
// (comments, reviews or messages: `?view=`), and the comments' filters,
// those waiting for an answer (`?status=waiting`) and one channel
// (`?channel=<id>`). A row's link carries it, so the list stays as it was
// beside the item it opened.

/** The inbox's tabs. */
export type InboxView = "comments" | "messages" | "reviews";

export const inboxViews: readonly InboxView[] = [
  "comments",
  "reviews",
  "messages",
];

/** What the list shows: a tab, and the comments' filters. */
export interface InboxState {
  readonly view: InboxView;
  readonly filter: ThreadFilter;
}

/** Every comment, of every channel. */
export const everyThread: ThreadFilter = { channelId: null, unanswered: false };

export const defaultInbox: InboxState = {
  filter: everyThread,
  view: "comments",
};

/** What the address holds, as `URLSearchParams` reads it. */
interface QueryString {
  readonly get: (name: string) => string | null;
}

/** The list an address names; what it does not know is the default. */
export const inboxStateOf = (query: QueryString): InboxState => {
  const channel = query.get("channel")?.trim() ?? "";
  const view = inboxViews.find((each) => each === query.get("view"));

  return {
    filter: {
      channelId: channel === "" ? null : channel,
      unanswered: query.get("status") === "waiting",
    },
    view: view ?? "comments",
  };
};

/** A server page's `searchParams`: a value, or each value of a name. */
export type PageQuery = Readonly<
  Record<string, string | readonly string[] | undefined>
>;

/**
 * The list a server page's `searchParams` name, as `inboxStateOf` reads
 * an address (a repeated name gives its first value), so an item's way
 * back leads to the list it was opened from.
 */
export const inboxStateOfParams = (params: PageQuery): InboxState =>
  inboxStateOf(
    new URLSearchParams(
      Object.entries(params).flatMap(([name, value]) =>
        [value ?? []].flat().map((each) => [name, each])
      )
    )
  );

/** The address's query for a list, the defaults left out. */
export const inboxQueryOf = ({ filter, view }: InboxState): string =>
  new URLSearchParams([
    ...(view === "comments" ? [] : [["view", view]]),
    ...(filter.unanswered ? [["status", "waiting"]] : []),
    ...(filter.channelId === null ? [] : [["channel", filter.channelId]]),
  ]).toString();

/**
 * A path with a list's query, when it has one, and the item's own after
 * it (`more`: a conversation's `cursor`), so a link inside an item keeps
 * the list as it was.
 */
export const withInboxQuery = (
  path: string,
  state: InboxState,
  more: Readonly<Record<string, string>> = {}
): string => {
  const query = new URLSearchParams([
    ...new URLSearchParams(inboxQueryOf(state)),
    ...Object.entries(more),
  ]).toString();

  return query === "" ? path : `${path}?${query}`;
};

/**
 * The filter without a channel the inbox does not read (deleted,
 * disconnected or on a platform without comments): one such would show
 * nothing, with nothing left to take off.
 */
export const knownThreadFilter = (
  filter: ThreadFilter,
  readable: readonly string[]
): ThreadFilter =>
  filter.channelId === null || readable.includes(filter.channelId)
    ? filter
    : { ...filter, channelId: null };

// A conversation's id names its social account and the platform's own id
// (`<socialAccountId>/<id>`), and a thread's is its post's target
// (`<postId>/<socialAccountId>`, as the composer writes it): a slash a path
// segment cannot carry, as the proxy refuses an encoded one. Their
// addresses carry them in base64url, which the server's emails write too.
const Segment = Schema.StringFromBase64Url;

/** A thread's id as its address's segment. */
export const threadSegmentOf = (threadId: string): string =>
  Schema.encodeSync(Segment)(threadId);

/** The thread an address's segment names, or the segment as it is. */
export const threadIdOf = (segment: string): string =>
  Schema.decodeUnknownOption(Segment)(segment).pipe(
    Option.getOrElse(() => segment)
  );

/** A conversation's id as its address's segment. */
export const conversationSegmentOf = (conversationId: string): string =>
  Schema.encodeSync(Segment)(conversationId);

/** The conversation an address's segment names, or the segment as it is. */
export const conversationIdOf = (segment: string): string =>
  Schema.decodeUnknownOption(Segment)(segment).pipe(
    Option.getOrElse(() => segment)
  );
