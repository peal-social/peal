"use client";

import { Exit, Option, Schema } from "effect";
import type { Exit as ExitType } from "effect";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "peal-ui/components/alert-dialog";
import { Button } from "peal-ui/components/button";
import { Label } from "peal-ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "peal-ui/components/select";
import { Textarea } from "peal-ui/components/textarea";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";
import type { ChangeEvent, ReactNode } from "react";

import { tellOtherTabs } from "#auth/session-news.ts";
import { useLoadAnew } from "#auth/use-load-anew.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { isReason, maxReasonLength } from "#components/staff/reason-field.tsx";
import { useRouter } from "#i18n/navigation.ts";
import {
  actAsAccount,
  banAccount,
  BanDurationSchema,
  unbanAccount,
} from "#staff/accounts.ts";
import type { BanDuration } from "#staff/accounts.ts";
import { staffErrorKey } from "#staff/errors.ts";
import type { StaffErrorKey } from "#staff/errors.ts";

/** What staff may do to an account from the console. */
export type AccountAction = "ban" | "unban" | "impersonate";

/** What the actions read of the account. */
export interface AccountFacts {
  readonly banned: boolean;
  /** Whether the account is the staff member's own. */
  readonly self: boolean;
  /** Whether the account is other staff's. */
  readonly staff: boolean;
}

/**
 * The actions offered on an account: what does not apply is not offered
 * (the server refuses it anyway). A ban is lifted, or laid on anyone but
 * oneself; staff act as an account that is neither theirs, nor staff's,
 * nor banned.
 */
export const offeredActions = ({
  banned,
  self,
  staff,
}: AccountFacts): readonly AccountAction[] => [
  ...(banned ? (["unban"] as const) : []),
  ...(banned || self ? [] : (["ban"] as const)),
  ...(banned || self || staff ? [] : (["impersonate"] as const)),
];

const isDuration = Schema.is(BanDurationSchema);

interface ActionDialogProps {
  readonly action: AccountAction;
  readonly children?: ReactNode;
  readonly destructive?: boolean;
  readonly name: string;
  // Carries the action out with the reason given, and tells how it ended.
  readonly onConfirm: (
    reason: string
  ) => Promise<ExitType.Exit<unknown, unknown>>;
  readonly onDone: () => void;
}

// One action: a button that opens a confirmation, which asks why, and
// stays open with the reason it failed.
const ActionDialog = ({
  action,
  children,
  destructive = false,
  name,
  onConfirm,
  onDone,
}: ActionDialogProps) => {
  const t = useTranslations("Staff.accountActions");
  const errors = useTranslations("Staff.errors");
  const reasonId = useId();
  const hintId = useId();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<StaffErrorKey | null>(null);
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  // The server renders the button, which opens nothing until the page has
  // hydrated: it stays disabled until then, never a click lost.
  const hydrated = useHydrated();

  const handleOpenChange = (next: boolean) => {
    setOpen(next);

    if (!next) {
      setReason("");
      setError(null);
    }
  };

  const handleReason = (event: ChangeEvent<HTMLTextAreaElement>) => {
    setReason(event.target.value);
  };

  const handleConfirm = () => {
    startTransition(async () => {
      const exit = await onConfirm(reason.trim());

      Option.match(staffErrorKey(exit), {
        onNone: () => {
          setOpen(false);
          setReason("");
          onDone();
        },
        onSome: setError,
      });
    });
  };

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogTrigger
        disabled={!hydrated}
        render={
          <Button variant={destructive ? "destructive" : "outline"} size="sm" />
        }
      >
        {t(`${action}.open`)}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(`${action}.title`, { name })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(`${action}.description`)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error === null ? null : (
          <Alert variant="destructive">
            <AlertDescription>{errors(error)}</AlertDescription>
          </Alert>
        )}
        {children}
        <div className="flex flex-col gap-2">
          <Label htmlFor={reasonId}>{t("reason")}</Label>
          <Textarea
            id={reasonId}
            aria-describedby={hintId}
            value={reason}
            maxLength={maxReasonLength}
            required
            onChange={handleReason}
          />
          <p id={hintId} className="text-muted-foreground text-sm">
            {t("reasonHint")}
          </p>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>
            {t("cancel")}
          </AlertDialogCancel>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={!isReason(reason) || isPending}
            focusableWhenDisabled
            onClick={handleConfirm}
          >
            {isPending ? t(`${action}.pending`) : t(`${action}.confirm`)}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export interface UserActionsProps extends AccountFacts {
  readonly name: string;
  readonly userId: string;
}

/**
 * What staff may do to the account: ban it (for a time, or until lifted)
 * and lift the ban, and act as it for an hour, each for a reason the
 * staff's audit log keeps. The page reads the account again after a ban;
 * acting as it opens its app, loaded anew, under the banner.
 */
export const UserActions = ({
  banned,
  name,
  self,
  staff,
  userId,
}: UserActionsProps) => {
  const t = useTranslations("Staff.accountActions");
  const router = useRouter();
  const loadAnew = useLoadAnew();
  const durationId = useId();
  const [duration, setDuration] = useState<BanDuration>("forever");
  const offered = offeredActions({ banned, self, staff });

  const refreshWith = (message: string) => () => {
    toast.success(message);
    router.refresh();
  };

  const handleDuration = (value: string | null) => {
    if (isDuration(value)) {
      setDuration(value);
    }
  };

  return (
    <div className="flex flex-wrap gap-2">
      {offered.includes("unban") ? (
        <ActionDialog
          action="unban"
          name={name}
          onConfirm={async (reason) => await unbanAccount(userId, reason)}
          onDone={refreshWith(t("unban.done", { name }))}
        />
      ) : null}
      {offered.includes("ban") ? (
        <ActionDialog
          action="ban"
          destructive
          name={name}
          onConfirm={async (reason) =>
            await banAccount(userId, reason, duration)
          }
          onDone={refreshWith(t("ban.done", { name }))}
        >
          <div className="flex flex-col gap-2">
            <Label id={durationId}>{t("ban.duration")}</Label>
            <Select value={duration} onValueChange={handleDuration}>
              <SelectTrigger aria-labelledby={durationId}>
                <SelectValue>{t(`ban.${duration}`)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {BanDurationSchema.literals.map((value) => (
                  <SelectItem key={value} value={value}>
                    {t(`ban.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </ActionDialog>
      ) : null}
      {offered.includes("impersonate") ? (
        <ActionDialog
          action="impersonate"
          name={name}
          onConfirm={async (reason) => {
            const exit = await actAsAccount(userId, reason);

            if (Exit.isSuccess(exit)) {
              tellOtherTabs({ kind: "signedIn", userId });
            }

            return exit;
          }}
          onDone={() => {
            loadAnew("/");
          }}
        />
      ) : null}
    </div>
  );
};
