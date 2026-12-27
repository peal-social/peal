import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import {
  action,
  details,
  links,
  note,
  paragraph,
  section,
} from "../components.ts";
import { formatMailDate } from "../date.ts";
import { plainMailText } from "../escape.ts";
import type { EmailContent } from "../layout.ts";

/** A consumer used the 14-day right of withdrawal. Peal owes them this acknowledgment. */
export interface ContractWithdrawalAcknowledged {
  readonly consumerEmail: string;
  readonly consumerName: string;
  readonly kind: "contractWithdrawalAcknowledged";
  readonly planTier: string;
  readonly referenceId: string;
  /** An amount with its currency, or several joined with `+`. */
  readonly refundedAmount: string;
  readonly settingsUrl: string;
  readonly subscriptionId: string;
  readonly withdrawnAtIso: string;
  readonly workspaceName: string;
}

export interface SubscriptionCancellationConfirmed {
  /** When the paid plan ends. `null` when Stripe didn't say. */
  readonly effectiveEndAtIso: string | null;
  readonly kind: "subscriptionCancellationConfirmed";
  readonly planTier: string;
  readonly settingsUrl: string;
  readonly subscriptionId: string;
  readonly workspaceName: string;
}

/** The contract confirmation the French Consumer Code, Article L221-13, requires. */
export interface SubscriptionContractConfirmed {
  readonly kind: "subscriptionContractConfirmed";
  /** The price with its period, and the price of extra accounts on Scale. */
  readonly monthlyPriceUsd: string;
  readonly planTier: string;
  readonly settingsUrl: string;
  readonly startedAtIso: string;
  readonly subscriptionId: string;
  readonly workspaceName: string;
}

// These mirror `packages/site/src/lib/legal-entity.ts`. Change both together.
const OPERATOR_ADDRESS = "15 rue Paul Verlaine, 85710 La Garnache, France";
const OPERATOR_EMAIL = "hello@peal.social";

/** Left to fill in on the model withdrawal form. */
const BLANK = "____";

/** Unreadable dates stay as they are. */
const formatIso = (iso: string): string =>
  Option.match(DateTime.make(iso), {
    onNone: () => iso,
    onSome: formatMailDate,
  });

/** Some senders pass the tier (`pro`), others its label (`Pro`). */
const planLabelOf = (planTier: string): string =>
  planTier.length > 0
    ? `${planTier.charAt(0).toUpperCase()}${planTier.slice(1)}`
    : "paid";

const workspaceLabelOf = (workspaceName: string): string =>
  plainMailText(workspaceName, 80) || "your workspace";

const billingAction = (settingsUrl: string) =>
  action({ label: "Open billing settings", url: settingsUrl });

export const contractWithdrawalAcknowledged = (
  email: ContractWithdrawalAcknowledged
): EmailContent => {
  const consumerName = plainMailText(email.consumerName, 200);
  const workspaceName = workspaceLabelOf(email.workspaceName);

  return {
    blocks: [
      paragraph(
        `We confirm that we received your 14-day right-of-withdrawal notice (French Consumer Code, Articles L221-18 and L221-21), submitted online on ${formatIso(email.withdrawnAtIso)}. Keep this email as proof of your withdrawal request.`
      ),
      details([
        { label: "Reference", value: email.referenceId },
        { label: "Submitted on", value: formatIso(email.withdrawnAtIso) },
        {
          label: "Consumer",
          value:
            consumerName.length > 0
              ? `${consumerName} (${email.consumerEmail})`
              : email.consumerEmail,
        },
        { label: "Workspace", value: workspaceName },
        { label: "Plan", value: planLabelOf(email.planTier) },
        { label: "Subscription ID", value: email.subscriptionId },
        { label: "Total refund", value: email.refundedAmount },
      ]),
      billingAction(email.settingsUrl),
      section("Your refund", [
        paragraph(
          `We issued a total refund of ${email.refundedAmount} to your original payment method, with no fee.`
        ),
      ]),
      section("Your workspace", [
        paragraph(
          "We ended your paid subscription immediately and moved your workspace to the Free plan. You keep all your posts and drafts."
        ),
      ]),
    ],
    heading: "Your withdrawal request is confirmed",
    preview: `Total refund: ${email.refundedAmount}. Your paid subscription has ended. Keep this email.`,
    subject: `Withdrawal confirmed (${email.referenceId}): ${workspaceName}`,
  };
};

export const subscriptionCancellationConfirmed = (
  email: SubscriptionCancellationConfirmed
): EmailContent => {
  const planLabel = planLabelOf(email.planTier);
  const workspaceName = workspaceLabelOf(email.workspaceName);

  const endsAt =
    email.effectiveEndAtIso === null
      ? null
      : formatIso(email.effectiveEndAtIso);

  const periodEnd =
    endsAt === null
      ? "the end of your current billing period"
      : `the end of your current billing period on ${endsAt}`;

  return {
    blocks: [
      paragraph(
        `We confirm your request to cancel the Peal Cloud ${planLabel} subscription for ${workspaceName}. Keep this email as proof of your cancellation.`
      ),
      details([
        { label: "Workspace", value: workspaceName },
        { label: "Plan", value: planLabel },
        { label: "Subscription ID", value: email.subscriptionId },
        {
          label: "Paid plan ends",
          value: endsAt ?? "At the end of your current billing period",
        },
      ]),
      billingAction(email.settingsUrl),
      section("Until your plan ends", [
        paragraph(
          `Your paid plan stays active until ${periodEnd}. After that, it will not renew.`
        ),
        paragraph(
          "If you have extra Scale accounts we haven't billed for the final period, we charge for them when the plan ends."
        ),
      ]),
      section("After your plan ends", [
        paragraph(
          `When the billing period ends, ${workspaceName} moves to the Free plan. You can still open your posts, drafts, and analytics exports.`
        ),
        paragraph(
          "If you have more social accounts than the Free plan covers, we pause the extra ones. They stay connected and keep their history, but Peal won't publish from them."
        ),
      ]),
    ],
    heading: `Your ${planLabel} plan cancellation is confirmed`,
    preview:
      endsAt === null
        ? `Your ${planLabel} plan stays active until the end of your current billing period, then won't renew.`
        : `Your ${planLabel} plan stays active until ${endsAt}, then won't renew.`,
    subject: `Cancellation confirmed: ${workspaceName}`,
  };
};

/** The wording of Annex R221-1 of the French Consumer Code, as in the Terms of Service. */
const modelWithdrawalForm = section("Model withdrawal form", [
  note(
    "Complete and return this form only if you wish to withdraw from the contract."
  ),
  paragraph(`To Peal, ${OPERATOR_ADDRESS}, ${OPERATOR_EMAIL}:`),
  paragraph(
    "I/We (*) hereby give notice that I/We (*) withdraw from my/our (*) contract for the provision of the following service: a Peal Cloud paid plan."
  ),
  details([
    { label: "Ordered on (*)/received on (*)", value: BLANK },
    { label: "Name of consumer(s)", value: BLANK },
    { label: "Address of consumer(s)", value: BLANK },
    {
      label:
        "Signature of consumer(s) (only if this form is notified on paper)",
      value: BLANK,
    },
    { label: "Date", value: BLANK },
  ]),
  note("(*) Delete as appropriate."),
]);

export const subscriptionContractConfirmed = (
  email: SubscriptionContractConfirmed
): EmailContent => {
  const planLabel = planLabelOf(email.planTier);
  const workspaceName = workspaceLabelOf(email.workspaceName);

  return {
    blocks: [
      paragraph(
        "Save this email. It confirms your Peal Cloud subscription contract on a durable medium (French Consumer Code, Article L221-13)."
      ),
      details([
        { label: "Workspace", value: workspaceName },
        { label: "Plan", value: planLabel },
        {
          label: "Price",
          value: `${email.monthlyPriceUsd}, excluding applicable tax`,
        },
        { label: "Started on", value: formatIso(email.startedAtIso) },
        {
          label: "Term and renewal",
          value:
            "Open-ended monthly subscription with no fixed term, renewing automatically each month until you cancel",
        },
        { label: "Subscription ID", value: email.subscriptionId },
      ]),
      billingAction(email.settingsUrl),
      section("Payment and tax", [
        paragraph(
          "The merchant of record is a Stripe company named Sold through Link, LLC. It collects any applicable sales tax or VAT and issues your receipt and invoice."
        ),
      ]),
      section("Cancellation", [
        paragraph(
          `You can cancel online at any time, with no notice period and no fee. Go to Settings > Billing > Cancel plan, then select Confirm cancellation. If you can't sign in, email ${OPERATOR_EMAIL} from the address on your account.`
        ),
        paragraph(
          "Your paid plan stays active until the end of the billing period you paid for, then your workspace moves to the Free plan. You keep all your posts and drafts. If you have extra Scale accounts we haven't billed for the final period, we charge for them when the plan ends."
        ),
      ]),
      section("14-day right of withdrawal (consumers)", [
        paragraph(
          "If you subscribed as a consumer (not for business purposes), you may withdraw from this contract within 14 calendar days of the day you subscribed without giving a reason (French Consumer Code, Articles L221-18 and L221-21). Using Peal during those 14 days does not waive this right."
        ),
        paragraph(
          "To withdraw online, open Settings > Billing, select Withdraw from contract here, enter your name and email address, and select Confirm withdrawal."
        ),
        paragraph(
          `You can also withdraw by emailing ${OPERATOR_EMAIL} or writing to Peal, ${OPERATOR_ADDRESS} (using the model form below if you wish).`
        ),
        paragraph(
          "When you withdraw, we end the paid plan immediately, move your workspace to the Free plan (keeping your posts and drafts), and refund everything you paid within 14 days to your original payment method, with no fee."
        ),
        paragraph(
          "Cancel plan is not a withdrawal: it ends future renewals without a refund."
        ),
      ]),
      modelWithdrawalForm,
      section("Legal guarantee of conformity (consumers)", [
        paragraph(
          "If you are a consumer, you benefit from the legal guarantee of conformity for digital services (French Consumer Code, Articles L224-25-12 and following) and any mandatory consumer protection rules of your country of residence."
        ),
      ]),
      section("Consumer mediation", [
        paragraph(
          "After a prior written complaint to legal@peal.social, a consumer may refer an unresolved dispute free of charge to our consumer mediator:"
        ),
        details([
          {
            label: "Mediator",
            value: "SAS Médiation Solution (membership MS/26/F10D6096)",
          },
          {
            label: "Address",
            value:
              "222 chemin de la Bergerie, 01800 Saint-Jean-de-Niost, France",
          },
          { label: "Email", value: "mediation@sasmediationsolution-conso.fr" },
          {
            label: "Website",
            value: "https://www.sasmediationsolution-conso.fr",
          },
        ]),
      ]),
      section("Operator", [
        details([
          {
            label: "Company",
            value:
              "Peal, a French simplified joint-stock company with a single shareholder (société par actions simplifiée unipersonnelle, SASU)",
          },
          { label: "Registered office", value: OPERATOR_ADDRESS },
          {
            label: "Registration",
            value:
              "RCS La Roche-sur-Yon, SIREN 133 102 822, SIRET 133 102 822 00011",
          },
          { label: "VAT", value: "FR24 133 102 822" },
          { label: "Contact", value: `${OPERATOR_EMAIL} · +33 7 66 90 46 73` },
        ]),
      ]),
      section("Legal documents", [
        links([
          {
            label: "Terms of Service",
            url: "https://peal.social/legal/terms-of-service",
          },
          {
            label: "Privacy Policy",
            url: "https://peal.social/legal/privacy-policy",
          },
          {
            label: "Legal Notice",
            url: "https://peal.social/legal/legal-notice",
          },
        ]),
      ]),
    ],
    heading: `Your Peal Cloud ${planLabel} subscription is confirmed`,
    preview:
      "Your contract summary, how to cancel, and the 14-day right of withdrawal for consumers. Keep this email.",
    subject: `Subscription confirmation: ${workspaceName}`,
  };
};
