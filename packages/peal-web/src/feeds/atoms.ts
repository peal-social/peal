import { Effect } from "effect";
import type { DateTime } from "effect";
import { Atom } from "effect/reactivity";
import type {
  ReadFailure,
  StopReason,
} from "peal-domain-publishing/Feeds/Entry";
import { FeedId } from "peal-domain-publishing/Feeds/Feed.id";
import type { Following } from "peal-domain-publishing/Feeds/FeedState";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime } from "#api/atoms.ts";
import { inWorkspace, PublishingApi } from "#api/domain.ts";
import { publishingCommand } from "#settings/publishing-command.ts";
import type { Sent } from "#settings/publishing-command.ts";

// A workspace's feeds as the publishing model keeps them: their ids on the
// workspace's shelf (`Shelf`), each read from its card (`FeedCard`), and
// the commands that add, change, move, pause, resume and remove one. A
// change reads them and the shelf again (`tags:` is the shelf's key); it
// makes no post at once, as a feed's posts are made when it is read.

/** A feed of the workspace. */
export interface Feed {
  readonly id: string;
  readonly url: string;
  /** What the feed calls itself, as its last read said. */
  readonly title: string | null;
  readonly status: "active" | "paused" | "stopped";
  readonly stopReason: StopReason | null;
  readonly lastFailure: ReadFailure | null;
  readonly mode: "draft" | "queue";
  /** The queue its posts go on; none for the workspace's default. */
  readonly queueId: string | null;
  readonly channelIds: readonly string[];
  readonly template: string;
  /** When it is read next, while it is read. */
  readonly nextCheckAt: DateTime.Utc | null;
}

const statuses = {
  Active: "active",
  Paused: "paused",
  Stopped: "stopped",
} as const;

/** The feed as its pages read it, from the model's card. */
export const feedOf = (id: string, following: Following): Feed => ({
  channelIds: following.socialAccounts.map(
    ({ socialAccountId }) => socialAccountId
  ),
  id,
  lastFailure: following.lastFailure,
  mode: following.mode._tag === "Queue" ? "queue" : "draft",
  nextCheckAt: following.nextReadAt,
  queueId: following.mode._tag === "Queue" ? following.mode.queueId : null,
  status: statuses[following.status._tag],

  stopReason:
    following.status._tag === "Stopped" ? following.status.reason : null,
  template: following.template,
  title: following.title,
  url: following.address,
});

/** What reads a workspace's feeds again once a change lands. */
export const feedsChanged = (workspaceId: string): readonly string[] => [
  `feeds:${workspaceId}`,
  `tags:${workspaceId}`,
];

/** The workspace's feeds, oldest first: one removed meanwhile is left out. */
export const workspaceFeeds = Atom.family((workspaceId: string) => {
  const options = inWorkspace(workspaceId);

  return domainRuntime
    .atom(
      PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          publishing.Shelf.get(WorkspaceId.make(workspaceId), options).pipe(
            Effect.flatMap((shelf) =>
              Effect.forEach(
                shelf?.feed ?? [],
                (id) =>
                  publishing.FeedCard.get(id, options).pipe(
                    Effect.map((card): readonly Feed[] =>
                      card?._tag === "Following" ? [feedOf(id, card)] : []
                    ),
                    Effect.catchTag("FeedNotFound", () =>
                      Effect.succeed<readonly Feed[]>([])
                    )
                  ),
                { concurrency: 6 }
              )
            ),
            Effect.map((found) => ({ items: found.flat() }))
          )
        )
      )
    )
    .pipe(Atom.withReactivity(feedsChanged(workspaceId)));
});

/**
 * A feed's newest items and what became of each (the model's
 * `FeedItems`), keyed `<workspaceId> <feedId>`, read again with the feeds.
 */
export const feedItems = Atom.family((key: string) => {
  const [workspaceId = "", feedId = ""] = key.split(" ");

  return domainRuntime
    .atom(
      PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          publishing.FeedItems.get(
            FeedId.make(feedId),
            inWorkspace(workspaceId)
          )
        ),
        Effect.map((state) => state?.items ?? [])
      )
    )
    .pipe(Atom.withReactivity(feedsChanged(workspaceId)));
});

/**
 * What an address would make, read once and kept nowhere (the model's
 * `PreviewFeed`): its title and newest items as posts, or why it could not
 * be read.
 */
export const previewFeed = domainRuntime.fn(
  (input: {
    readonly workspaceId: string;
    readonly url: string;
    readonly template: string;
  }) =>
    PublishingApi.Client.pipe(
      Effect.flatMap((publishing) =>
        publishing.PreviewFeed(
          {
            address: input.url,
            template: input.template.trim() === "" ? null : input.template,
          },
          inWorkspace(input.workspaceId)
        )
      )
    )
);

/** Where a feed's posts go, and what they say. */
export interface FeedDetails {
  readonly mode: "draft" | "queue";
  /** The queue; none for the workspace's default. */
  readonly queueId: string | null;
  readonly channelIds: readonly string[];
  readonly template: string;
}

// The model's details of a feed, from what the form holds. A channel's
// options are its defaults: the form sets none.
const detailsOf = (details: FeedDetails) => ({
  mode:
    details.mode === "queue"
      ? {
          _tag: "Queue" as const,
          queueId:
            details.queueId === null ? null : QueueId.make(details.queueId),
        }
      : { _tag: "Draft" as const },
  socialAccounts: details.channelIds.map((id) => ({
    socialAccountId: SocialAccountId.make(id),
  })),
  template: details.template,
});

const feedCommand = publishingCommand(feedsChanged);

interface OnFeed extends Sent {
  readonly feedId: string;
}

/** Follows an address, under a feed id of the caller's, so a retry is the same feed. */
export const createFeed = feedCommand(
  (
    publishing,
    input: OnFeed & FeedDetails & { readonly url: string },
    options
  ) =>
    publishing.CreateFeed(
      {
        ...detailsOf(input),
        address: input.url,
        feedId: FeedId.make(input.feedId),
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

/** Changes where a feed's posts go and what they say. */
export const changeFeed = feedCommand(
  (publishing, input: OnFeed & FeedDetails, options) =>
    publishing.ChangeFeed(
      { ...detailsOf(input), feedId: FeedId.make(input.feedId) },
      options
    )
);

/** Moves a feed to another address: it is read afresh from there. */
export const moveFeed = feedCommand(
  (publishing, input: OnFeed & { readonly url: string }, options) =>
    publishing.MoveFeed(
      {
        address: input.url,
        feedId: FeedId.make(input.feedId),
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

export const pauseFeed = feedCommand((publishing, input: OnFeed, options) =>
  publishing.PauseFeed({ feedId: FeedId.make(input.feedId) }, options)
);

/** Reads a paused or stopped feed again, from what it holds now. */
export const resumeFeed = feedCommand((publishing, input: OnFeed, options) =>
  publishing.ResumeFeed(
    {
      feedId: FeedId.make(input.feedId),
      workspaceId: WorkspaceId.make(input.workspaceId),
    },
    options
  )
);

/** Stops following a feed: the posts it made stay. */
export const removeFeed = feedCommand((publishing, input: OnFeed, options) =>
  publishing.RemoveFeed({ feedId: FeedId.make(input.feedId) }, options)
);
