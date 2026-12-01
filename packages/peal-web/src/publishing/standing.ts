import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import type { Written } from "peal-domain-publishing/Post/PostState";
import type { Target } from "peal-domain-publishing/Post/Target";
import { isRetryable } from "peal-domain-publishing/Post/Target";

// Where a post stands, as its screens read it: which page opens it, what
// its status is called, and what a member may do with it there. The model
// decides every command again; this only offers what it would take.

/** A post's status by the words the catalogues use (`Posts.status`). */
export type Status =
  | "draft"
  | "awaitingApproval"
  | "scheduled"
  | "publishing"
  | "finished"
  | "cancelled";

/** The status the catalogues name, from the model's. */
export const statusOf = (status: Written["status"]["_tag"]): Status => {
  switch (status) {
    case "Draft": {
      return "draft";
    }

    case "PendingApproval": {
      return "awaitingApproval";
    }

    case "Scheduled": {
      return "scheduled";
    }

    case "Publishing": {
      return "publishing";
    }

    case "Finished": {
      return "finished";
    }

    case "Cancelled": {
      return "cancelled";
    }

    default: {
      return "draft";
    }
  }
};

/** A list row's status by the catalogues' words. */
export const rowStatusOf = (status: PostRow["status"]): Status =>
  status === "pendingApproval" ? "awaitingApproval" : status;

/** The tabs of the posts list, each a status the `List` query filters by. */
export const postViews = [
  { listed: undefined, status: undefined, view: "all" },
  { listed: "draft", status: "draft", view: "drafts" },
  { listed: "scheduled", status: "scheduled", view: "scheduled" },
  {
    listed: "pendingApproval",
    status: "awaitingApproval",
    view: "approval",
  },
] as const;

export type PostView = (typeof postViews)[number]["view"];

/**
 * The tab an address's `status` opens: the four tabs, and every other
 * status the list filters by (`publishing`, `finished`, `cancelled`) as
 * All with that filter.
 */
/** A tab of the list, and the status it lists. */
export interface Tab {
  readonly view: PostView;
  readonly listed: PostRow["status"] | undefined;
}

export const listedOf = (status: string | null): Tab => {
  const tab = postViews.find((each) => each.status === status);

  if (tab !== undefined) {
    return { listed: tab.listed, view: tab.view };
  }

  return status === "publishing" ||
    status === "finished" ||
    status === "cancelled"
    ? { listed: status, view: "all" }
    : { listed: undefined, view: "all" };
};

/** Where a tab is, under its workspace. */
export const postViewPath = (view: PostView): string => {
  const status = postViews.find((each) => each.view === view)?.status;

  return status === undefined ? "/posts" : `/posts?status=${status}`;
};

/** Whether the composer opens the post, or its page of how it went. */
export const opensInComposer = (post: Written): boolean =>
  post.status._tag === "Draft" ||
  post.status._tag === "Scheduled" ||
  post.status._tag === "PendingApproval";

/** What a member's permissions let them do with a post as it stands. */
export interface Offered {
  readonly edit: boolean;
  readonly schedule: boolean;
  readonly unschedule: boolean;
  readonly cancel: boolean;
  readonly discard: boolean;
  readonly decide: boolean;
}

/** What the composer offers on a post, by its status and the member's permissions. */
export const offeredOn = (
  status: Written["status"]["_tag"] | "New",
  permissions: readonly string[]
): Offered => {
  const may = (permission: string) => permissions.includes(permission);
  const unwritten = status === "New" || status === "Draft";
  const timed = status === "Scheduled" || status === "PendingApproval";
  // Where posts wait for an approval, a contributor asks for one: the
  // model decides, so `post:create` offers it too.
  const mayTime = may("post:schedule") || may("post:create");
  // A post with a time goes back to draft to change, then gets it again.
  const editTimed = timed && may("post:update") && may("post:schedule");

  const editUnwritten =
    status === "New" ? may("post:create") : unwritten && may("post:update");

  return {
    cancel: timed && may("post:schedule"),
    decide: status === "PendingApproval" && may("post:approve"),
    discard: status === "Draft" && may("post:delete"),
    edit: editUnwritten || editTimed,
    schedule: (unwritten && mayTime) || (timed && may("post:schedule")),
    unschedule: timed && may("post:schedule"),
  };
};

/** What a target's page offers, as it stands. */
export interface TargetOffer {
  readonly retry: boolean;
  readonly check: boolean;
  readonly leaveOut: boolean;
}

/**
 * Retry a target that failed or may have gone out, check one that may
 * have, and publish without the rest one whose later parts did not go
 * out: each needs post:schedule.
 */
export const offeredOnTarget = (
  target: Target,
  permissions: readonly string[]
): TargetOffer => {
  const may = permissions.includes("post:schedule");
  const { status } = target;

  return {
    check: may && status._tag === "Unconfirmed",
    leaveOut:
      may &&
      (status._tag === "Failed" || status._tag === "Unconfirmed") &&
      target.liveParts.length > 0,
    retry: may && isRetryable(target),
  };
};

/**
 * What giving a post its time does for a person, as the model admits it
 * (`Approval/Admission.ts`): it is scheduled, it waits for an approval
 * (`ask`), or the member may not give it a time at all.
 */
export const admissionFor = (
  approvals: string,
  permissions: readonly string[]
): "schedule" | "ask" | "none" => {
  const maySchedule = permissions.includes("post:schedule");
  const mayAsk = maySchedule || permissions.includes("post:create");

  if (!mayAsk || (approvals === "never" && !maySchedule)) {
    return "none";
  }

  return approvals === "never" || (approvals !== "always" && maySchedule)
    ? "schedule"
    : "ask";
};

/** A target's status by the catalogues' words (`Posts.targetStatus`). */
export const targetStatusOf = (target: Target): string =>
  target.status._tag.toLowerCase();
