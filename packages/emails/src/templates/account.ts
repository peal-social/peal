import type { WorkspaceRole } from "@peal/shared/Roles";

import { action, details, note, paragraph } from "../components.ts";
import { plainMailText } from "../escape.ts";
import type { EmailContent } from "../layout.ts";

export interface VerifyEmail {
  readonly kind: "verifyEmail";
  /** The name of the account, or its email address while it has none. */
  readonly recipientName: string;
  readonly verifyUrl: string;
}

export interface WorkspaceInvitation {
  readonly inviterName: string;
  readonly inviteUrl: string;
  readonly kind: "workspaceInvitation";
  readonly role: WorkspaceRole;
  readonly workspaceName: string;
}

const roleLabels: Readonly<Record<WorkspaceRole, string>> = {
  approver: "Approver",
  editor: "Editor",
  owner: "Owner",
};

/** Anyone can type any address into the sign-up form, so a name that holds a link isn't used. */
const greeting = (recipientName: string): string => {
  const name = plainMailText(recipientName, 60);

  return name === "" || name.includes("[address") ? "Hi there," : `Hi ${name},`;
};

/**
 * The link's lifetime isn't stated: it lasts an hour after a sign-up, and a week for someone a
 * company directory added.
 */
export const verifyEmail = (email: VerifyEmail): EmailContent => ({
  blocks: [
    paragraph(greeting(email.recipientName)),
    paragraph(
      "Confirm this email address to finish setting up your Peal account."
    ),
    action({
      label: "Confirm email address",
      showUrl: true,
      url: email.verifyUrl,
    }),
    note(
      "If you didn't sign up for Peal and your company didn't add you, you can ignore this email."
    ),
  ],
  heading: "Confirm your email address",
  preview: "Once that's done, you can sign in.",
  subject: "Confirm your email address for Peal",
});

/** Names who invites. Their own address says who is asking; other text is cleaned like the rest. */
const inviterLabel = (inviterName: string): string =>
  /^[^\s@]{1,64}@[^\s@]{1,189}$/u.test(inviterName)
    ? inviterName
    : plainMailText(inviterName, 80) || "A workspace owner";

export const workspaceInvitation = (
  email: WorkspaceInvitation,
  isPealCloud: boolean
): EmailContent => {
  const inviter = inviterLabel(email.inviterName);

  const workspaceName =
    plainMailText(email.workspaceName, 80) || "your workspace";

  // GDPR Art. 14: the recipient didn't give Peal their address, so the mail says who did.
  const privacyNotice = isPealCloud
    ? `You received this email because ${inviter} entered your email address to invite you to ${workspaceName} on Peal. If you don't want to join, you can ignore it. To see how we handle your data and what your rights are, read the Privacy Policy below or write to privacy@peal.social.`
    : `You received this email because ${inviter} entered your email address to invite you to ${workspaceName} on this Peal instance. If you don't want to join, you can ignore it or contact the workspace administrator.`;

  return {
    blocks: [
      paragraph(
        "To accept, sign in with the address we sent this to, or use it to create an account."
      ),
      details([
        { label: "Workspace", value: workspaceName },
        { label: "Your role", value: roleLabels[email.role] },
        { label: "Invited by", value: inviter },
      ]),
      action({
        label: "Accept invitation",
        showUrl: true,
        url: email.inviteUrl,
      }),
      // `invitationDays` in packages/domain/src/access/Workspace.aggregate.ts.
      note("You have 14 days to accept."),
      note(privacyNotice),
    ],
    heading: `Join ${workspaceName} on Peal`,
    preview: `${inviter} invited you as an ${email.role}.`,
    subject: `You're invited to ${workspaceName} on Peal`,
  };
};
