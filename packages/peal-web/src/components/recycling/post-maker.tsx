"use client";

import { useAtomValue } from "@effect/atom-react";
import { Effect } from "effect";
import { Atom, AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { PostId } from "peal-domain-shared/Post.id";

import { domainRuntime } from "#api/atoms.ts";
import { inWorkspace, PublishingApi } from "#api/domain.ts";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { Link } from "#i18n/navigation.ts";

import { PostMakerView } from "./post-maker-view.tsx";
import type { Maker } from "./post-maker-view.tsx";

// A post's maker, keyed `<workspaceId> <postId>`; none while it reads or when refused.
const makerAtom = Atom.family((key: string) => {
  const [workspaceId = "", postId = ""] = key.split(" ");

  return domainRuntime.atom(
    PublishingApi.Client.pipe(
      Effect.flatMap((publishing) =>
        publishing.Maker.get(PostId.make(postId), inWorkspace(workspaceId))
      ),
      Effect.map((state): Maker => state ?? { _tag: "None" })
    )
  );
});

/** On a post's page: the recycling rule or the feed that made it, if one did. */
export const PostMaker = ({
  postId,
  workspaceId,
}: {
  readonly postId: string;
  readonly workspaceId: string;
}) => {
  const workspaceHref = useWorkspaceHref();
  const tRecycling = useTranslations("Recycling");
  const tFeeds = useTranslations("Feeds");
  const maker = useAtomValue(makerAtom(`${workspaceId} ${postId}`));

  if (!AsyncResult.isSuccess(maker) || maker.value._tag === "None") {
    return null;
  }

  const made = maker.value;

  return (
    <PostMakerView
      maker={made}
      link={
        <Link
          href={workspaceHref(
            workspaceId,
            made._tag === "Recycling"
              ? `/settings/recycling?rule=${made.ruleId}`
              : `/settings/feeds?feed=${made.feedId}`
          )}
          className="underline underline-offset-4"
        >
          {made._tag === "Recycling"
            ? tRecycling("openRule")
            : tFeeds("openFeed")}
        </Link>
      }
    />
  );
};
