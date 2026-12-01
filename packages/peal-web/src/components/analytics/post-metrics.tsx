"use client";

import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { Cause, DateTime, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "peal-ui/components/button";
import { Skeleton } from "peal-ui/components/skeleton";

import {
  countedPlatformsAtom,
  postSnapshotsAtom,
  postTargetKey,
} from "#analytics/atoms.ts";
import {
  countsStateOf,
  likelyCharted,
  postCountsReadForDays,
} from "#analytics/post-counts.ts";
import type {
  Answer,
  CountsState,
  EndReason,
  PostMetricsTarget,
} from "#analytics/post-counts.ts";
import { MetricList } from "#components/analytics/metric-list.tsx";
import { ReadingsChart } from "#components/analytics/readings-chart.tsx";
import { useHydrated } from "#components/media/use-hydrated.ts";

export type { PostMetricsTarget } from "#analytics/post-counts.ts";

/**
 * One channel's row: its name, when its counts were read, its counts and
 * how they went over time, or why there are none. A view: the state is
 * given, so tests render every case.
 */
export const CountsRowView = ({
  name,
  state,
}: {
  readonly name: string;
  readonly state: CountsState;
}) => {
  const t = useTranslations("Analytics");
  const tPosts = useTranslations("Posts");
  const format = useFormatter();

  const endedText = (reason: EndReason) =>
    t("post.ended", { days: postCountsReadForDays, reason });

  const aside =
    state._tag === "read" && state.tracked.lastCollectedAt !== null
      ? t("post.readAt", {
          at: format.dateTime(DateTime.toDate(state.tracked.lastCollectedAt), {
            dateStyle: "medium",
            timeStyle: "short",
          }),
        })
      : null;

  // The row's one line of words, if it has one.
  const note = (() => {
    switch (state._tag) {
      case "read": {
        if (state.ended !== undefined) {
          return endedText(state.ended);
        }

        return state.paused === undefined
          ? null
          : t("post.paused", { status: state.paused });
      }

      case "ended": {
        return endedText(state.reason);
      }

      case "paused": {
        return t("post.paused", { status: state.status });
      }

      case "uncounted": {
        return t("post.uncounted", {
          name: tPosts("platform", { platform: state.platform }),
          platform: state.platform,
        });
      }

      case "toCome":
      case "story":
      case "none": {
        return t(`post.${state._tag}`);
      }

      default: {
        return state satisfies never;
      }
    }
  })();

  return (
    <li className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium">{name}</h3>
        {aside === null ? null : (
          <span className="text-muted-foreground text-sm">{aside}</span>
        )}
      </div>
      {state._tag === "read" && state.tracked.latest !== null ? (
        <MetricList counts={state.tracked.latest} />
      ) : null}
      {state._tag === "read" && state.tracked.snapshots.length > 1 ? (
        <ReadingsChart channel={name} snapshots={state.tracked.snapshots} />
      ) : null}
      {note === null ? null : (
        <p className="text-muted-foreground text-sm">{note}</p>
      )}
    </li>
  );
};

// A placeholder shaped as the row it stands in for.
const RowSkeleton = ({
  label,
  now,
  target,
}: {
  readonly label: string;
  readonly now: DateTime.Utc;
  readonly target: PostMetricsTarget;
}) => (
  <li aria-busy="true" className="flex flex-col gap-2">
    <span className="sr-only">{label}</span>
    <Skeleton className="h-5 w-48" />
    <Skeleton className="h-5 w-64" />
    {likelyCharted(target, now) ? <Skeleton className="h-64 w-full" /> : null}
  </li>
);

const isNotFound = Schema.is(
  Schema.Struct({ _tag: Schema.Literal("PostNotFound") })
);

const isForbidden = Schema.is(
  Schema.Struct({ _tag: Schema.Literal("MissingPermission") })
);

// One channel's row, once the model answered for it.
const CountsRow = ({
  now,
  target,
  workspaceId,
}: {
  readonly now: DateTime.Utc;
  readonly target: PostMetricsTarget;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Analytics");
  const atom = postSnapshotsAtom(postTargetKey(workspaceId, target.targetId));
  const result = useAtomValue(atom);
  const retry = useAtomRefresh(atom);
  // Until the server says which it reads, every platform Peal has a reader for.
  const counted = useAtomValue(countedPlatformsAtom(workspaceId));
  const countedOn = AsyncResult.isSuccess(counted) ? counted.value : undefined;

  if (AsyncResult.isFailure(result)) {
    const failure = Cause.findErrorOption(result.cause);

    if (Option.exists(failure, isNotFound)) {
      const answer: Answer = { _tag: "notFound" };

      return (
        <CountsRowView
          name={target.name}
          state={countsStateOf(target, answer, now, countedOn)}
        />
      );
    }

    return (
      <li className="flex flex-col items-start gap-3" role="alert">
        <h3 className="text-sm font-medium">{target.name}</h3>
        <p className="text-sm">
          {Option.exists(failure, isForbidden)
            ? t("post.forbidden")
            : t("post.loadFailed")}
        </p>
        <Button variant="outline" size="sm" onClick={retry}>
          {t("page.retry")}
        </Button>
      </li>
    );
  }

  if (!AsyncResult.isSuccess(result)) {
    return <RowSkeleton label={t("post.loading")} now={now} target={target} />;
  }

  return (
    <CountsRowView
      name={target.name}
      state={countsStateOf(
        target,
        { _tag: "found", history: result.value },
        now,
        countedOn
      )}
    />
  );
};

/**
 * A post's counts, on its page, for members with analytics:read: one row
 * for each channel it went live on (`targets`, in the post's order, named
 * as the page names them), each read from the analytics model once the
 * page has hydrated, in the reader's time zone. Renders nothing while the
 * post is live nowhere.
 */
export const PostMetrics = ({
  targets,
  workspaceId,
}: {
  readonly targets: readonly PostMetricsTarget[];
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Analytics");
  const hydrated = useHydrated();
  const now = DateTime.nowUnsafe();

  if (targets.length === 0) {
    return null;
  }

  return (
    <section
      aria-labelledby="post-metrics-title"
      className="flex flex-col gap-3"
    >
      <h2 id="post-metrics-title" className="text-sm font-medium">
        {t("post.title")}
      </h2>
      <ul className="flex flex-col gap-6">
        {targets.map((target) =>
          hydrated ? (
            <CountsRow
              key={target.targetId}
              now={now}
              target={target}
              workspaceId={workspaceId}
            />
          ) : (
            <RowSkeleton
              key={target.targetId}
              label={t("post.loading")}
              now={now}
              target={target}
            />
          )
        )}
      </ul>
    </section>
  );
};
