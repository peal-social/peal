"use client";

import { Option, Schema } from "effect";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import { useState, useTransition } from "react";

import { setActiveWorkspace } from "#auth/active-workspace.ts";
import { useRouter } from "#i18n/navigation.ts";
import { workspacePath } from "#shell/workspace-path.ts";

const decodeJoined = Schema.decodeUnknownOption(
  Schema.Struct({ workspaceId: Schema.String })
);

/** What the server answered the invitation's acceptance. */
export type Acceptance =
  | { readonly _tag: "Joined"; readonly workspaceId: string }
  | { readonly _tag: "AlreadyMember" }
  | { readonly _tag: "NoRoom" }
  | { readonly _tag: "Invalid" };

/**
 * The acceptance an answer of `POST /api/invitations/{id}/accept` is, from
 * its status and the workspace its body names: the server reads any
 * invitation it cannot accept (another address, expired, withdrawn,
 * unconfirmed account) as not found, which the page words alike.
 */
export const acceptanceOf = (
  status: number,
  joined: Option.Option<string>
): Acceptance => {
  if (status === 200) {
    return Option.match(joined, {
      onNone: (): Acceptance => ({ _tag: "Invalid" }),
      onSome: (workspaceId) => ({ _tag: "Joined", workspaceId }),
    });
  }

  if (status === 409) {
    return { _tag: "AlreadyMember" };
  }

  return status === 403 ? { _tag: "NoRoom" } : { _tag: "Invalid" };
};

// Joins the workspace with the role the invitation offers, then opens it.
export const AcceptInvitation = ({
  invitationId,
}: {
  readonly invitationId: string;
}) => {
  const t = useTranslations("InvitationPage");
  const errors = useTranslations("Auth.errors");
  const router = useRouter();
  // Why joining failed: the plan has no room, or the invitation is not valid.
  const [failed, setFailed] = useState<"invalid" | "planLimit" | null>(null);
  const [isPending, startTransition] = useTransition();

  const handleAccept = () => {
    startTransition(async () => {
      const response = await fetch(
        `/api/invitations/${encodeURIComponent(invitationId)}/accept`,
        { credentials: "same-origin", method: "POST" }
      ).catch(() => null);

      const body: unknown =
        response === null ? null : await response.json().catch(() => null);

      const acceptance =
        response === null
          ? ({ _tag: "Invalid" } as const)
          : acceptanceOf(
              response.status,
              decodeJoined(body).pipe(
                Option.map(({ workspaceId }) => workspaceId)
              )
            );

      if (acceptance._tag === "Joined") {
        // The session keeps it active, so `/` opens it next.
        await setActiveWorkspace(acceptance.workspaceId).catch(() => null);
        router.push(workspacePath(acceptance.workspaceId));
        router.refresh();
      } else if (acceptance._tag === "AlreadyMember") {
        router.push("/");
        router.refresh();
      } else {
        setFailed(acceptance._tag === "NoRoom" ? "planLimit" : "invalid");
      }
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {failed === null ? null : (
        <Alert variant="destructive">
          <AlertDescription>
            {failed === "planLimit"
              ? errors("MEMBER_LIMIT_REACHED")
              : t("failed")}
          </AlertDescription>
        </Alert>
      )}
      <Button disabled={isPending} focusableWhenDisabled onClick={handleAccept}>
        {isPending ? t("accepting") : t("accept")}
      </Button>
    </div>
  );
};
