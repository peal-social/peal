import { Effect } from "effect";
import { AsyncResult, Atom, Reactivity } from "effect/reactivity";
import type { TargetOptions } from "peal-domain-publishing/Rules/TargetOptions";
import { SocialAccountSetId } from "peal-domain-publishing/Set/SocialAccountSet.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, sendOnce } from "#api/atoms.ts";
import { inWorkspace, PublishingApi } from "#api/domain.ts";
import { shelfAtom, tagsKey } from "#tags/atoms.ts";

import type { ChannelSet, ChannelSetDetails } from "./selection.ts";

// A workspace's channel sets as the publishing model keeps them: their
// ids on the workspace's shelf (`Shelf`), each read from its card
// (`SetCard`), and the commands that save, change and remove one, each
// sent once. A change passes `channelSetsChanged`, which reads them again.

/** What reads a workspace's channel sets again once a change lands. */
export const channelSetsChanged = (workspaceId: string): readonly string[] => [
  `channel-sets:${workspaceId}`,
  // The shelf lists the sets' ids, read under the tags' key.
  `tags:${workspaceId}`,
];

const cards = Atom.family((key: string) => {
  const [workspaceId = "", ids = ""] = key.split(" ");
  const options = inWorkspace(workspaceId);
  const setIds = ids === "" ? [] : ids.split(",");

  return domainRuntime
    .atom(
      PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          Effect.forEach(
            setIds,
            (id) =>
              publishing.SetCard.get(SocialAccountSetId.make(id), options).pipe(
                Effect.map((card): readonly ChannelSet[] =>
                  card?._tag === "Kept"
                    ? [
                        {
                          channelIds: card.socialAccountIds,
                          id,
                          name: card.name,
                          options: card.options.map((saved) => ({
                            channelId: saved.socialAccountId,
                            options: saved.options,
                          })),
                        },
                      ]
                    : []
                ),
                Effect.catchTag("SocialAccountSetNotFound", () =>
                  Effect.succeed<readonly ChannelSet[]>([])
                )
              ),
            { concurrency: 6 }
          )
        ),
        Effect.map((found) => found.flat())
      )
    )
    .pipe(Atom.withReactivity([`channel-sets:${workspaceId}`]));
});

/** The workspace's channel sets, oldest first. */
export const workspaceChannelSets = Atom.family((workspaceId: string) =>
  Atom.make((get) =>
    AsyncResult.flatMap(get(shelfAtom(workspaceId)), (shelf) =>
      get(cards(tagsKey(workspaceId, shelf?.set ?? [])))
    )
  )
);

interface Sent {
  readonly workspaceId: string;
  /** The id of an earlier try whose answer was lost; a new one otherwise. */
  readonly commandId?: string;
}

type Publishing = typeof PublishingApi.Client.Service;

const setCommand = <I extends Sent, A, E>(
  send: (
    publishing: Publishing,
    input: I,
    options: {
      readonly headers: Readonly<Record<string, string>>;
      readonly consistency: "strong";
      readonly commandId: string;
    }
  ) => Effect.Effect<A, E>
) =>
  domainRuntime.fn((input: I) =>
    PublishingApi.Client.pipe(
      Effect.flatMap((publishing) =>
        sendOnce(
          (commandId) =>
            send(publishing, input, {
              ...inWorkspace(input.workspaceId),
              commandId,
              consistency: "strong",
            }),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(channelSetsChanged(input.workspaceId)))
  );

const detailsOf = (details: ChannelSetDetails) => ({
  name: details.name,
  options: details.options.map((saved) => ({
    options: saved.options satisfies TargetOptions,
    socialAccountId: SocialAccountId.make(saved.channelId),
  })),
  socialAccountIds: details.channelIds.map((id) => SocialAccountId.make(id)),
});

/** Saves a set under the caller's id, so a retry is the same set. */
export const createChannelSet = setCommand(
  (
    publishing,
    input: Sent & {
      readonly details: ChannelSetDetails;
      readonly setId: string;
    },
    options
  ) =>
    publishing.CreateSocialAccountSet(
      {
        ...detailsOf(input.details),
        setId: SocialAccountSetId.make(input.setId),
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

export const updateChannelSet = setCommand(
  (
    publishing,
    input: Sent & {
      readonly details: ChannelSetDetails;
      readonly setId: string;
    },
    options
  ) =>
    publishing.ChangeSocialAccountSet(
      {
        ...detailsOf(input.details),
        setId: SocialAccountSetId.make(input.setId),
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

export const deleteChannelSet = setCommand(
  (publishing, input: Sent & { readonly setId: string }, options) =>
    publishing.RemoveSocialAccountSet(
      { setId: SocialAccountSetId.make(input.setId) },
      options
    )
);
