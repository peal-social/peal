import type { PealToastTone } from "@peal/ui/app";
import { Command } from "effect/ui";
import { ReviewBatchDetail } from "../../state/ReviewBatchDetail.ts";
import { LoadReviewBatchDetailCommand } from "../AppCommands.ts";
import { activeWorkspaceOf, appendToast, copyTextSafely } from "../AppHelpers.ts";
import type { AppMsg, AppUpdate } from "./shared.ts";
import { AppMessage, isLiveMutating, isTargetWorkspaceActive } from "./shared.ts";

const loadDetail = (request: {
  readonly copyLink: boolean;
  readonly reviewBatchId: string;
  readonly workspaceId: string;
}) =>
  LoadReviewBatchDetailCommand.make(request).pipe(
    Command.map((result) =>
      AppMessage.ReviewBatchDetailLoaded({
        ...result,
        reviewBatchId: request.reviewBatchId,
        wantsLink: request.copyLink,
        workspaceId: request.workspaceId,
      }),
    ),
  );

const LINK_COPIED = "Review link copied";

interface LinkToast {
  readonly body?: string;
  readonly title: string;
  readonly tone: PealToastTone;
}

/** What to say about a link someone asked to copy, or `null` when nobody did. */
const linkToastOf = ({
  copied,
  detail,
  error,
  wantsLink,
}: Pick<AppMsg<"ReviewBatchDetailLoaded">, "copied" | "detail" | "error"> & {
  readonly wantsLink: boolean;
}): LinkToast | null => {
  if (!wantsLink) {
    return null;
  }

  if (detail._tag !== "Loaded") {
    return {
      body: error ?? "Try again in a minute.",
      title: "Couldn't get the link",
      tone: "danger",
    };
  }

  if (detail.reviewUrl === null) {
    return {
      body: "It has expired, or your role can't share it.",
      title: "This link can't be copied",
      tone: "warning",
    };
  }

  return copied
    ? { title: LINK_COPIED, tone: "success" }
    : {
        body: "Your browser didn't let Peal copy it. The link is shown with the answers.",
        title: "Copy the link by hand",
        tone: "warning",
      };
};

export const reviewBatchHandlers = {
  RequestedReviewBatchLink: (
    $: AppUpdate<"RequestedReviewBatchLink">,
    { reviewBatchId }: AppMsg<"RequestedReviewBatchLink">,
  ) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const detail = $.model.reviewBatchDetails[reviewBatchId];
    const loadedUrl = detail?._tag === "Loaded" ? detail.reviewUrl : null;
    const knownUrl = isLiveMutating($.model) ? loadedUrl : workspace.reviewShareLink;

    if (knownUrl !== null) {
      copyTextSafely(knownUrl);
      const seq = $.model.nextSeq;

      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, LINK_COPIED, "success"),
      });
    }

    return $.evolve({}).run(
      loadDetail({ copyLink: true, reviewBatchId, workspaceId: workspace.id }),
    );
  },

  ReviewBatchDetailLoaded: (
    $: AppUpdate<"ReviewBatchDetailLoaded">,
    {
      copied,
      detail,
      error,
      reviewBatchId,
      wantsLink,
      workspaceId,
    }: AppMsg<"ReviewBatchDetailLoaded">,
  ) => {
    if (!isTargetWorkspaceActive($.model, workspaceId)) {
      return $.model;
    }

    const toast = linkToastOf({ copied, detail, error, wantsLink });
    const seq = $.model.nextSeq;
    const showsLink = wantsLink && !copied && detail._tag === "Loaded" && detail.reviewUrl !== null;

    return $.evolve({
      ...(showsLink ? { expandedReviewBatchId: reviewBatchId } : {}),
      reviewBatchDetails: { ...$.model.reviewBatchDetails, [reviewBatchId]: detail },
      ...(toast === null
        ? {}
        : {
            nextSeq: seq + 1,
            toasts: appendToast($.model.toasts, seq, toast.title, toast.tone, toast.body),
          }),
    });
  },

  RetriedReviewBatchDetail: (
    $: AppUpdate<"RetriedReviewBatchDetail">,
    { reviewBatchId }: AppMsg<"RetriedReviewBatchDetail">,
  ) =>
    $.evolve({
      reviewBatchDetails: {
        ...$.model.reviewBatchDetails,
        [reviewBatchId]: ReviewBatchDetail.Loading(),
      },
    }).run(
      loadDetail({
        copyLink: false,
        reviewBatchId,
        workspaceId: activeWorkspaceOf($.model.snapshot).id,
      }),
    ),

  ToggledReviewBatch: (
    $: AppUpdate<"ToggledReviewBatch">,
    { reviewBatchId }: AppMsg<"ToggledReviewBatch">,
  ) => {
    if ($.model.expandedReviewBatchId === reviewBatchId) {
      return $.evolve({ expandedReviewBatchId: null });
    }

    if (!isLiveMutating($.model)) {
      return $.evolve({ expandedReviewBatchId: reviewBatchId });
    }

    const { reviewBatchDetails } = $.model;
    const workspace = activeWorkspaceOf($.model.snapshot);
    // Answers that are already here stay on the page while newer ones load.
    const shown =
      reviewBatchDetails[reviewBatchId]?._tag === "Loaded"
        ? reviewBatchDetails
        : { ...reviewBatchDetails, [reviewBatchId]: ReviewBatchDetail.Loading() };

    return $.evolve({ expandedReviewBatchId: reviewBatchId, reviewBatchDetails: shown }).run(
      loadDetail({ copyLink: false, reviewBatchId, workspaceId: workspace.id }),
    );
  },
};
