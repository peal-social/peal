import type { AdChangeKind, AdNetwork } from "@peal/shared/Ads";
import { AD_CHANGE_LABELS } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";

import type { EmailBlock, EmailDetail } from "../components.ts";
import { action, details, note, paragraph, warning } from "../components.ts";
import { plainMailText } from "../escape.ts";
import type { EmailContent } from "../layout.ts";

export interface AccountReconnectRequired {
  readonly connectionHandle: string;
  readonly kind: "accountReconnectRequired";
  readonly platform: SocialPlatform | AdNetwork;
  readonly reason: string;
  readonly reconnectUrl: string;
  readonly workspaceName: string;
}

export interface AccountsPaused {
  /** The accounts the plan covers. `0` when another Free workspace has the Free allowance. */
  readonly accountLimit: number;
  readonly connectionsUrl: string;
  readonly kind: "accountsPaused";
  readonly pausedCount: number;
  readonly workspaceName: string;
}

export interface AdChangePendingApproval {
  readonly changeKind: AdChangeKind;
  /** What the campaign spends per day now, as an amount. `null` while Peal hasn't read it. */
  readonly currentDailyBudget: string | null;
  /** The daily budget the change sets, as an amount. `null` when it sets none. */
  readonly dailyBudget: string | null;
  readonly kind: "adChangePendingApproval";
  readonly network: AdNetwork;
  readonly proposedBy: string;
  readonly rationale: string;
  readonly reviewUrl: string;
  readonly targetRef: string;
  readonly workspaceName: string;
  /** The name of a new campaign or the keyword, which run as the proposer wrote them. */
  readonly writtenValue: string | null;
}

interface PostFailure {
  readonly failureReason: string;
  readonly platform: SocialPlatform;
  readonly unconfirmed: boolean;
}

export interface PostPublishFailed {
  /** One entry for each account the post didn't reach. */
  readonly failures: readonly PostFailure[];
  readonly kind: "postPublishFailed";
  readonly postPreview: string;
  readonly postUrl: string;
  readonly workspaceName: string;
}

interface PostWarning {
  readonly platform: SocialPlatform;
  readonly warnings: readonly string[];
}

export interface PostPublishWarnings {
  readonly kind: "postPublishWarnings";
  readonly postPreview: string;
  readonly postUrl: string;
  /** One entry for each account where the post went out with warnings. */
  readonly targets: readonly PostWarning[];
  readonly workspaceName: string;
}

export interface ReviewBatchReady {
  readonly batchTitle: string;
  readonly kind: "reviewBatchReady";
  readonly postCount: number;
  readonly reviewUrl: string;
  readonly workspaceName: string;
}

const AD_NETWORK_LABELS: Readonly<Record<AdNetwork, string>> = {
  google: "Google Ads",
  meta: "Meta Ads",
  tiktok: "TikTok Ads",
  x: "X Ads",
};

const SOCIAL_PLATFORM_LABELS: Readonly<Record<SocialPlatform, string>> = {
  bluesky: "Bluesky",
  facebook: "Facebook",
  instagram: "Instagram",
  linkedin: "LinkedIn",
  threads: "Threads",
  tiktok: "TikTok",
  x: "X",
  youtube: "YouTube",
};

/** Problems a publishing alert spells out. A post can have a hundred accounts. */
const MAX_LISTED_FAILURES = 10;

/** The server keeps up to 2,000 characters of a network's answer. The post shows all of them. */
const MAX_REASON_LENGTH = 300;

const workspaceLabel = (workspaceName: string): string =>
  plainMailText(workspaceName, 80) || "your workspace";

const formatAccountCount = (count: number): string =>
  `${String(count)} ${count === 1 ? "account" : "accounts"}`;

const formatPostCount = (count: number): string =>
  count === 1 ? "a post" : `${String(count)} posts`;

/** A reason on one line. Its addresses stay: a network may name a file, a handle or a help page. */
const shortReason = (reason: string): string => {
  const line = reason.replaceAll(/\s+/gu, " ").trim();

  if (line.length <= MAX_REASON_LENGTH) {
    return line;
  }

  // A cut can split one character in two.
  const start = line
    .slice(0, MAX_REASON_LENGTH - 1)
    .replaceAll(/\p{Cs}/gu, "")
    .trimEnd();

  return `${start}…`;
};

/** Drops the error's class name, such as `UnprocessableEntity: `, and keeps what the network said. */
const plainFailureReason = (reason: string): string =>
  shortReason(
    reason.replace(
      /^(?!LinkedIn|TikTok|YouTube)(?:[A-Z][a-z]+){2,}: (?=.)/u,
      ""
    )
  );

/** One row for the accounts of a network that failed the same way. */
const listPostFailures = (
  failures: readonly PostFailure[]
): readonly EmailDetail[] => {
  const groups = new Map<
    string,
    { readonly count: number; readonly failure: PostFailure }
  >();

  for (const { failureReason, platform, unconfirmed } of failures) {
    const failure = {
      failureReason: plainFailureReason(failureReason),
      platform,
      unconfirmed,
    };

    const key = JSON.stringify([
      failure.platform,
      failure.unconfirmed,
      failure.failureReason,
    ]);

    groups.set(key, { count: (groups.get(key)?.count ?? 0) + 1, failure });
  }

  return Array.from(groups.values(), ({ count, failure }) => {
    const state = failure.unconfirmed ? "not confirmed" : "not published";

    return {
      label: `${SOCIAL_PLATFORM_LABELS[failure.platform]}, ${formatAccountCount(count)}, ${state}`,
      value: failure.failureReason,
    };
  });
};

const postFailureHeading = (failures: readonly PostFailure[]): string => {
  const [first] = failures;
  const platforms = new Set(failures.map(({ platform }) => platform));

  const where =
    first !== undefined && platforms.size === 1
      ? SOCIAL_PLATFORM_LABELS[first.platform]
      : formatAccountCount(failures.length);

  if (!failures.some(({ unconfirmed }) => unconfirmed)) {
    return `A post didn't go out on ${where}`;
  }

  return failures.every(({ unconfirmed }) => unconfirmed)
    ? `A post isn't confirmed on ${where}`
    : `A post has problems on ${where}`;
};

export const postPublishFailed = (email: PostPublishFailed): EmailContent => {
  const { failures } = email;
  const [first, ...others] = failures;
  const heading = postFailureHeading(failures);
  const hasUnconfirmed = failures.some(({ unconfirmed }) => unconfirmed);
  const postPreview = plainMailText(email.postPreview, 120);
  const workspaceName = workspaceLabel(email.workspaceName);

  const failureRows =
    first !== undefined && others.length === 0
      ? [{ label: "Reason", value: plainFailureReason(first.failureReason) }]
      : listPostFailures(failures);

  const hidden = failureRows.length - MAX_LISTED_FAILURES;

  const nextStep: EmailBlock = hasUnconfirmed
    ? warning({
        body: "Where the post isn't confirmed, it may already be live. Look for it on the network before you post it again, or it may go out twice.",
        title: "Check before you post again",
      })
    : paragraph("Open the post, fix the problem, and retry.");

  return {
    blocks: [
      details([
        // Empty for a post without text, and when the server couldn't read it.
        ...(postPreview === "" ? [] : [{ label: "Post", value: postPreview }]),
        { label: "Workspace", value: workspaceName },
        ...failureRows.slice(0, MAX_LISTED_FAILURES),
      ]),
      ...(hidden > 0
        ? [note(`And ${String(hidden)} more, listed on the post.`)]
        : []),
      nextStep,
      action({ label: "Open post", url: email.postUrl }),
    ],
    heading,
    preview: postPreview || "Open the post to see why.",
    subject: `${heading}: ${workspaceName}`,
  };
};

const listPostWarnings = (
  targets: readonly PostWarning[]
): readonly EmailDetail[] => {
  const groups = new Map<
    string,
    {
      readonly count: number;
      readonly platform: SocialPlatform;
      readonly warningText: string;
    }
  >();

  for (const target of targets) {
    for (const rawWarning of target.warnings) {
      const warningText = plainFailureReason(rawWarning);
      const key = JSON.stringify([target.platform, warningText]);

      groups.set(key, {
        count: (groups.get(key)?.count ?? 0) + 1,
        platform: target.platform,
        warningText,
      });
    }
  }

  return Array.from(groups.values(), ({ count, platform, warningText }) => ({
    label: `${SOCIAL_PLATFORM_LABELS[platform]}, ${formatAccountCount(count)}`,
    value: warningText,
  }));
};

export const postPublishWarnings = (
  email: PostPublishWarnings
): EmailContent => {
  const { targets } = email;
  const [first] = targets;
  const platforms = new Set(targets.map(({ platform }) => platform));

  const where =
    first !== undefined && platforms.size === 1
      ? SOCIAL_PLATFORM_LABELS[first.platform]
      : formatAccountCount(targets.length);

  const heading = `A post went out with warnings on ${where}`;
  const postPreview = plainMailText(email.postPreview, 120);
  const workspaceName = workspaceLabel(email.workspaceName);
  const warningRows = listPostWarnings(targets);
  const hidden = warningRows.length - MAX_LISTED_FAILURES;

  return {
    blocks: [
      details([
        ...(postPreview === "" ? [] : [{ label: "Post", value: postPreview }]),
        { label: "Workspace", value: workspaceName },
        ...warningRows.slice(0, MAX_LISTED_FAILURES),
      ]),
      ...(hidden > 0
        ? [note(`And ${String(hidden)} more, listed on the post.`)]
        : []),
      paragraph("The main post is live. Open it to check what didn't go out."),
      action({ label: "Open post", url: email.postUrl }),
    ],
    heading,
    preview: postPreview || "The main post is live, with warnings.",
    subject: `${heading}: ${workspaceName}`,
  };
};

/** Sent when a sign-in has ended and also days before it does, so the copy must fit both. */
export const accountReconnectRequired = (
  email: AccountReconnectRequired
): EmailContent => {
  const { platform } = email;

  const platformLabel =
    platform === "google" || platform === "meta"
      ? AD_NETWORK_LABELS[platform]
      : SOCIAL_PLATFORM_LABELS[platform];

  const heading = `Reconnect ${email.connectionHandle} on ${platformLabel}`;
  const workspaceName = workspaceLabel(email.workspaceName);

  return {
    blocks: [
      paragraph("Reconnect this account to keep using it in Peal."),
      details([
        { label: "Workspace", value: workspaceName },
        { label: "Reason", value: shortReason(email.reason) },
      ]),
      action({ label: "Reconnect account", url: email.reconnectUrl }),
    ],
    heading,
    preview: `Peal needs you to sign in again to keep using this account in ${workspaceName}.`,
    subject: heading,
  };
};

export const accountsPaused = (email: AccountsPaused): EmailContent => {
  const { accountLimit } = email;
  const accounts = formatAccountCount(email.pausedCount);
  const workspaceName = workspaceLabel(email.workspaceName);
  const heading = `${accounts} paused in ${workspaceName}`;
  const hasNoAllowance = accountLimit === 0;

  return {
    blocks: [
      paragraph(
        hasNoAllowance
          ? "This workspace is on the Free plan, and only one of your Free workspaces can use accounts. An older one already has that place."
          : "This workspace has more accounts than its plan covers, so we paused the extra ones. We kept the accounts you chose, or the busiest ones if you didn't choose."
      ),
      details([
        { label: "Workspace", value: workspaceName },
        { label: "Paused", value: accounts },
        ...(hasNoAllowance
          ? []
          : [
              {
                label: "Covered by your plan",
                value: formatAccountCount(accountLimit),
              },
            ]),
      ]),
      paragraph(
        "Paused accounts stay connected and keep their history, but Peal won't publish from them. If a post comes due on one, we mark it as failed and keep it, so you can schedule it again."
      ),
      paragraph(
        hasNoAllowance
          ? "To use accounts here, move this workspace to a paid plan."
          : "To use all your accounts again, move to a plan that covers them. To swap one in, disconnect an account you no longer use, then resume the one you want."
      ),
      action({ label: "See paused accounts", url: email.connectionsUrl }),
    ],
    heading,
    preview:
      "Paused accounts stay connected, but Peal won't publish from them.",
    subject: heading,
  };
};

export const adChangePendingApproval = (
  email: AdChangePendingApproval
): EmailContent => {
  const change = AD_CHANGE_LABELS[email.changeKind];
  const networkLabel = AD_NETWORK_LABELS[email.network];
  const workspaceName = workspaceLabel(email.workspaceName);

  const writtenValue =
    email.writtenValue === null
      ? ""
      : ` ("${plainMailText(email.writtenValue, 120)}")`;

  return {
    blocks: [
      paragraph("Nothing changes until an owner approves it."),
      details([
        { label: "Change", value: `${change}${writtenValue}` },
        { label: "Applies to", value: plainMailText(email.targetRef, 120) },
        {
          label: "Daily budget now",
          value: email.currentDailyBudget ?? "See the change in Peal",
        },
        {
          label: "Daily budget after approval",
          value: email.dailyBudget ?? "Not changed",
        },
        { label: "Proposed by", value: email.proposedBy },
        { label: "Reason given", value: plainMailText(email.rationale, 500) },
        { label: "Workspace", value: workspaceName },
      ]),
      action({ label: "Review change", url: email.reviewUrl }),
    ],
    heading: `A ${networkLabel} change needs your approval`,
    preview: `${change}. Nothing changes until an owner approves it.`,
    subject: `Approval needed: ${networkLabel} change in ${workspaceName}`,
  };
};

/**
 * The recipient may not know Peal. The subject, heading and preview are fixed, so a sender can't
 * write the first thing the recipient reads.
 */
export const reviewBatchReady = (
  email: ReviewBatchReady,
  isPealCloud: boolean
): EmailContent => {
  const workspaceName = workspaceLabel(email.workspaceName);

  // GDPR Art. 14: the recipient didn't give Peal their address, so the mail says who did.
  const privacyNotice = isPealCloud
    ? `You received this email because a member of ${workspaceName} entered your email address to share posts for review on Peal. If you weren't expecting it, you can ignore it. To see how we handle your data and what your rights are, read the Privacy Policy below or write to privacy@peal.social.`
    : `You received this email because a member of ${workspaceName} entered your email address to share posts for review on this Peal instance. If you weren't expecting it, you can ignore it or contact the sender.`;

  return {
    blocks: [
      paragraph(
        `A member of ${workspaceName} shared ${formatPostCount(email.postCount)} with you. ${email.postCount === 1 ? "Approve it" : "Approve each one"} or request changes. You don't need an account.`
      ),
      details([
        {
          label: "Title",
          value: plainMailText(email.batchTitle, 80) || "Untitled",
        },
        { label: "Shared by", value: workspaceName },
      ]),
      action({ label: "Review posts", showUrl: true, url: email.reviewUrl }),
      note(privacyNotice),
    ],
    heading: "Posts are ready for your review",
    preview: "Approve each post or request changes. You don't need an account.",
    subject: "Posts are ready for your review on Peal",
  };
};
