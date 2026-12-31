import type { RenderedEmail, RenderEmailOptions } from "./layout.ts";
import { renderLayout } from "./layout.ts";
import type { VerifyEmail, WorkspaceInvitation } from "./templates/account.ts";
import { verifyEmail, workspaceInvitation } from "./templates/account.ts";
import type {
  ContractWithdrawalAcknowledged,
  SubscriptionCancellationConfirmed,
  SubscriptionContractConfirmed,
} from "./templates/billing.ts";
import {
  contractWithdrawalAcknowledged,
  subscriptionCancellationConfirmed,
  subscriptionContractConfirmed,
} from "./templates/billing.ts";
import type {
  AccountReconnectRequired,
  AccountsPaused,
  AdChangePendingApproval,
  PostPublishFailed,
  PostPublishWarnings,
  ReviewBatchReady,
} from "./templates/publishing.ts";
import {
  accountReconnectRequired,
  accountsPaused,
  adChangePendingApproval,
  postPublishFailed,
  postPublishWarnings,
  reviewBatchReady,
} from "./templates/publishing.ts";
import type { ReviewDecisionRecordedEmail } from "./templates/reviews.ts";
import { reviewDecisionRecorded } from "./templates/reviews.ts";

/** Every email Peal sends. Each `kind` has one template, in `templates/`. */
export type PealEmail =
  | AccountReconnectRequired
  | AccountsPaused
  | AdChangePendingApproval
  | ContractWithdrawalAcknowledged
  | PostPublishFailed
  | PostPublishWarnings
  | ReviewBatchReady
  | ReviewDecisionRecordedEmail
  | SubscriptionCancellationConfirmed
  | SubscriptionContractConfirmed
  | VerifyEmail
  | WorkspaceInvitation;

const contentOf = (email: PealEmail, isPealCloud: boolean) => {
  switch (email.kind) {
    case "accountReconnectRequired": {
      return accountReconnectRequired(email);
    }

    case "accountsPaused": {
      return accountsPaused(email);
    }

    case "adChangePendingApproval": {
      return adChangePendingApproval(email);
    }

    case "contractWithdrawalAcknowledged": {
      return contractWithdrawalAcknowledged(email);
    }

    case "postPublishFailed": {
      return postPublishFailed(email);
    }

    case "postPublishWarnings": {
      return postPublishWarnings(email);
    }

    case "reviewBatchReady": {
      return reviewBatchReady(email, isPealCloud);
    }

    case "reviewDecisionRecorded": {
      return reviewDecisionRecorded(email);
    }

    case "subscriptionCancellationConfirmed": {
      return subscriptionCancellationConfirmed(email);
    }

    case "subscriptionContractConfirmed": {
      return subscriptionContractConfirmed(email);
    }

    case "verifyEmail": {
      return verifyEmail(email);
    }

    case "workspaceInvitation": {
      return workspaceInvitation(email, isPealCloud);
    }

    default: {
      const unreachable: never = email;

      return unreachable;
    }
  }
};

/** Renders a Peal transactional email into escaped HTML and plain text. */
export const renderEmail = (
  email: PealEmail,
  options: RenderEmailOptions
): RenderedEmail =>
  renderLayout(contentOf(email, options.operatorFooter !== undefined), options);
