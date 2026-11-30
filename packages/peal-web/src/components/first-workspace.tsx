"use client";

import { useAtomValue } from "@effect/atom-react";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { useEffect } from "react";

import { CreateWorkspaceForm } from "#components/create-workspace-form.tsx";
import { SetupColumn } from "#components/setup/setup-column.tsx";
import { useRouter } from "#i18n/navigation.ts";
import { useMounted } from "#posts/use-mounted.ts";
import { workspacePath } from "#shell/workspace-path.ts";
import { workspaceCardsAtom } from "#workspaces/atoms.ts";
import { forgetIds, knownIds } from "#workspaces/known.ts";

/**
 * For someone who reaches `/` with no active workspace, after signing up
 * or in: a workspace this browser has seen them in opens, when the access
 * model still reads it to them; otherwise they make their first one, its
 * name (`name`, after them) and its address offered and theirs to replace.
 * An invitation opens from its email's link (`/invitations/<id>`), as
 * nothing answers which invitations wait for a person yet.
 */
export const FirstWorkspace = ({
  name,
  userId,
}: {
  readonly name: string;
  readonly userId: string;
}) => {
  const t = useTranslations("AppPage");
  const router = useRouter();
  // The known ids, read once the page runs in the browser.
  const ids = useMounted() ? knownIds(userId).join(" ") : null;

  const cards = useAtomValue(workspaceCardsAtom(ids ?? ""));
  const found = ids === null ? Option.none() : AsyncResult.value(cards);
  const home = Option.flatMapNullishOr(found, (listed) => listed[0]);

  useEffect(() => {
    if (Option.isNone(found) || ids === null) {
      return;
    }

    const kept = new Set(found.value.map(({ id }) => id));

    forgetIds(
      userId,
      ids.split(" ").filter((id) => id !== "" && !kept.has(id))
    );

    if (Option.isSome(home)) {
      router.replace(workspacePath(home.value.id));
    }
  }, [found, home, ids, router, userId]);

  if (Option.isNone(found) || Option.isSome(home)) {
    return (
      <output className="text-muted-foreground mx-auto py-24 text-sm">
        {t("settingUp")}
      </output>
    );
  }

  return (
    <SetupColumn>
      <CreateWorkspaceForm initialName={name} />
    </SetupColumn>
  );
};
