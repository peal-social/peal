import { useTranslations } from "next-intl";
import { Alert, AlertDescription, AlertTitle } from "peal-ui/components/alert";
import type { ReactNode } from "react";

import type { Held } from "#account/closure.ts";

/**
 * The workspaces that keep the account from closing: each needs another
 * owner first, which its members page gives (`link`, given the workspace
 * and its name).
 */
export const LastOwnerOf = ({
  link,
  workspaces,
}: {
  readonly link: (workspace: Held) => ReactNode;
  readonly workspaces: readonly Held[];
}) => {
  const t = useTranslations("AccountSettings.delete");

  return (
    <Alert variant="destructive">
      <AlertTitle>{t("lastOwnerTitle")}</AlertTitle>
      <AlertDescription>
        <span className="flex flex-col gap-2">
          {t("lastOwnerDescription")}
          <ul className="list-disc pl-5">
            {workspaces.map((workspace) => (
              <li key={workspace.workspaceId}>{link(workspace)}</li>
            ))}
          </ul>
        </span>
      </AlertDescription>
    </Alert>
  );
};
