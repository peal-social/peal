"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { DateTime, Exit, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useFormatter, useLocale, useNow, useTranslations } from "next-intl";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "peal-ui/components/alert-dialog";
import { Badge } from "peal-ui/components/badge";
import { Button } from "peal-ui/components/button";
import { Label } from "peal-ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "peal-ui/components/select";
import {
  SettingsCard,
  SettingsRow,
  SettingsRowDescription,
  SettingsSection,
  SettingsSectionHeader,
  SettingsSectionTitle,
} from "peal-ui/components/settings";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";
import type { SubmitEvent } from "react";

import type { Refusal } from "#api/refusals.ts";
import { FormField } from "#components/auth/form-field.tsx";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { InTimeZone } from "#components/notices/in-time-zone.tsx";
import {
  RefusalLine,
  refusalOfExit,
  useRefusalText,
} from "#components/refusal-line.tsx";
import { browserTimeZone } from "#posts/zoned-time.ts";
import { invitationLink } from "#settings/invitation-link.ts";
import { RoleSchema } from "#settings/member-rules.ts";
import type { Role } from "#settings/member-rules.ts";
import {
  cancelInvitation,
  invite,
  newInvitationId,
  pendingInvitationsAtom,
} from "#workspaces/atoms.ts";

import { SettingsLoadFailed, SettingsLoading } from "./settings-status.tsx";

const isRole = Schema.is(RoleSchema);

/** A pending invitation, as the list shows it. */
export interface WorkspaceInvitation {
  readonly id: string;
  readonly email: string;
  readonly role: string;
  readonly expiresAt: Date;
}

/**
 * Invites someone by email with a role: the server emails them a link to
 * the invitation's page. A newer invitation to the same address replaces
 * the one pending; one whose answer was lost is sent again as the same
 * invitation, with the same command id.
 */
export const InviteForm = ({
  roles,
  workspaceId,
}: {
  readonly roles: readonly Role[];
  readonly workspaceId: string;
}) => {
  const t = useTranslations("WorkspaceSettings.invitations");
  const roleLabel = useTranslations("WorkspaceSettings");
  const roleId = useId();
  const send = useAtomSet(invite, { mode: "promiseExit" });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("editor");
  const [error, setError] = useState<Refusal | null>(null);

  // The invitation being sent, kept while its outcome is unknown.
  const [sending, setSending] = useState<{
    readonly invitationId: string;
    readonly commandId?: string;
  } | null>(null);

  const [isPending, startTransition] = useTransition();

  const handleRole = (value: string | null) => {
    if (value !== null && isRole(value)) {
      setRole(value);
    }
  };

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    startTransition(async () => {
      const invitee = email.trim();
      const tried = sending ?? { invitationId: newInvitationId() };

      const asked = {
        email: invitee,
        invitationId: tried.invitationId,
        role,
        workspaceId,
      };

      const result = await send(
        tried.commandId === undefined
          ? asked
          : { ...asked, commandId: tried.commandId }
      );

      if (Exit.isSuccess(result)) {
        setError(null);
        setSending(null);
        setEmail("");
        toast.success(t("sent", { email: invitee }));

        return;
      }

      const refusal = refusalOfExit(result);

      setError(refusal);
      setSending(
        refusal?._tag === "Unknown"
          ? { commandId: refusal.commandId, invitationId: tried.invitationId }
          : null
      );
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <RefusalLine refusal={error} />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <FormField
            id="invitee-email"
            type="email"
            autoComplete="off"
            label={t("email")}
            value={email}
            onChange={setEmail}
          />
        </div>
        <div className="flex flex-col gap-2 sm:w-44">
          <Label id={roleId}>{t("role")}</Label>
          <Select value={role} disabled={isPending} onValueChange={handleRole}>
            <SelectTrigger aria-labelledby={roleId}>
              <SelectValue>{roleLabel("role", { role })}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {roles.map((option) => (
                <SelectItem key={option} value={option}>
                  {roleLabel("role", { role: option })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button type="submit" disabled={isPending} focusableWhenDisabled>
          {isPending ? t("sending") : t("send")}
        </Button>
      </div>
    </form>
  );
};

interface InvitationRowProps {
  readonly invitation: WorkspaceInvitation;
  readonly mayCancel: boolean;
  readonly mayResend: boolean;
  readonly onChanged: () => void;
  readonly workspaceId: string;
}

// Copies the link the invitation's email holds, in the inviter's language,
// on this page's origin: Better Auth lets only a session of the invited
// address accept it.
const CopyInvitationLink = ({
  email,
  invitationId,
}: {
  readonly email: string;
  readonly invitationId: string;
}) => {
  const t = useTranslations("WorkspaceSettings.invitations");
  const locale = useLocale();

  const handleCopy = () => {
    void navigator.clipboard
      .writeText(invitationLink(window.location.origin, locale, invitationId))
      .then(() => toast.success(t("linkCopied", { email })))
      .catch(() => toast.error(t("copyFailed")));
  };

  return (
    <Button
      variant="outline"
      size="sm"
      aria-label={t("copyLinkFor", { email })}
      onClick={handleCopy}
    >
      {t("copyLink")}
    </Button>
  );
};

// One pending invitation: who, as what, until when (Better Auth keeps an
// expired one pending, until it is sent again); copying its link while it
// works, sending it again, and revoking it once confirmed.
const InvitationRow = ({
  invitation,
  mayCancel,
  mayResend,
  onChanged,
  workspaceId,
}: InvitationRowProps) => {
  const t = useTranslations("WorkspaceSettings.invitations");
  const roleLabel = useTranslations("WorkspaceSettings");
  const settings = useTranslations("Settings");
  const refusalText = useRefusalText();
  const format = useFormatter();
  const now = useNow();
  const sendInvite = useAtomSet(invite, { mode: "promiseExit" });
  const sendCancel = useAtomSet(cancelInvitation, { mode: "promiseExit" });
  const [isResending, startResend] = useTransition();
  const [isRevoking, startRevoke] = useTransition();
  const { email, role } = invitation;
  const expired = invitation.expiresAt.getTime() <= now.getTime();

  const handleResend = () => {
    startResend(async () => {
      // A new invitation to the same address replaces this one.
      const result = await sendInvite({
        email,
        invitationId: newInvitationId(),
        role: isRole(role) ? role : "viewer",
        workspaceId,
      });

      if (Exit.isSuccess(result)) {
        toast.success(t("resent", { email }));
        onChanged();
      } else {
        toast.error(refusalText(result));
      }
    });
  };

  const handleRevoke = () => {
    startRevoke(async () => {
      const result = await sendCancel({
        invitationId: invitation.id,
        workspaceId,
      });

      if (Exit.isSuccess(result)) {
        toast.success(t("revoked", { email }));
        onChanged();
      } else {
        toast.error(refusalText(result));
      }
    });
  };

  return (
    <li className="flex flex-wrap items-center gap-4 px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-sm font-medium">{email}</span>
        <span className="text-muted-foreground text-sm">
          {t(expired ? "expired" : "expires", {
            date: format.dateTime(invitation.expiresAt, {
              dateStyle: "medium",
              timeStyle: "short",
            }),
          })}
        </span>
      </div>
      <Badge variant="outline">{roleLabel("role", { role })}</Badge>
      <div className="flex gap-2">
        {mayResend && !expired ? (
          <CopyInvitationLink email={email} invitationId={invitation.id} />
        ) : null}
        {mayResend ? (
          <Button
            variant="outline"
            size="sm"
            disabled={isResending}
            focusableWhenDisabled
            aria-label={isResending ? undefined : t("resendTo", { email })}
            onClick={handleResend}
          >
            {isResending ? t("resending") : t("resend")}
          </Button>
        ) : null}
        {mayCancel ? (
          <AlertDialog>
            <AlertDialogTrigger
              render={
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isRevoking}
                  focusableWhenDisabled
                  aria-label={
                    isRevoking ? undefined : t("revokeFor", { email })
                  }
                />
              }
            >
              {isRevoking ? t("revoking") : t("revoke")}
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t("revokeTitle", { email })}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t("revokeDescription")}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{settings("cancel")}</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={handleRevoke}>
                  {t("revoke")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : null}
      </div>
    </li>
  );
};

/**
 * The invitations still waiting, the soonest to expire first. An address
 * whose key is gone (an invitation ending as the list was read) is left
 * out: there is nothing left to show of it.
 */
export const invitationsOf = (
  invitations: readonly {
    readonly invitationId: string;
    readonly email: string | null;
    readonly role: string;
    readonly expiresAt: DateTime.Utc;
  }[]
): readonly WorkspaceInvitation[] =>
  invitations
    .flatMap(({ email, expiresAt, invitationId, role }) =>
      email === null
        ? []
        : [
            {
              email,
              expiresAt: DateTime.toDate(expiresAt),
              id: invitationId,
              role,
            },
          ]
    )
    .toSorted((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime());

const LoadedInvitations = ({
  mayCancel,
  mayResend,
  workspaceId,
}: {
  readonly mayCancel: boolean;
  readonly mayResend: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("WorkspaceSettings.invitations");
  const atom = pendingInvitationsAtom(workspaceId);
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);

  return AsyncResult.match(result, {
    onFailure: () => <SettingsLoadFailed onRetry={reload} />,
    onInitial: () => <SettingsLoading />,
    onSuccess: ({ value }) => {
      const pending = invitationsOf(value);

      return pending.length === 0 ? (
        <SettingsCard>
          <SettingsRow>
            <SettingsRowDescription>{t("empty")}</SettingsRowDescription>
          </SettingsRow>
        </SettingsCard>
      ) : (
        <>
          <SettingsCard>
            <ul className="divide-y">
              {pending.map((invitation) => (
                <InvitationRow
                  key={invitation.id}
                  invitation={invitation}
                  mayCancel={mayCancel}
                  mayResend={mayResend}
                  workspaceId={workspaceId}
                  onChanged={reload}
                />
              ))}
            </ul>
          </SettingsCard>
          {mayResend ? (
            <p className="text-muted-foreground text-sm">{t("linkNote")}</p>
          ) : null}
        </>
      );
    },
  });
};

/** The invitations still waiting for an answer, in the reader's time zone. */
export const PendingInvitations = ({
  mayCancel,
  mayResend,
  workspaceId,
}: {
  readonly mayCancel: boolean;
  readonly mayResend: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("WorkspaceSettings.invitations");

  return (
    <SettingsSection aria-labelledby="pending-title">
      <SettingsSectionHeader>
        <SettingsSectionTitle id="pending-title">
          {t("pendingTitle")}
        </SettingsSectionTitle>
      </SettingsSectionHeader>
      {useHydrated() ? (
        <InTimeZone timeZone={browserTimeZone()}>
          <LoadedInvitations
            mayCancel={mayCancel}
            mayResend={mayResend}
            workspaceId={workspaceId}
          />
        </InTimeZone>
      ) : (
        <SettingsLoading />
      )}
    </SettingsSection>
  );
};
