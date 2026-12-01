"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  EllipsisIcon,
  MessageSquarePlusIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "peal-ui/components/alert-dialog";
import { Button, buttonVariants } from "peal-ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "peal-ui/components/dropdown-menu";
import {
  SettingsCard,
  SettingsRow,
  SettingsRowControl,
  SettingsRowDescription,
} from "peal-ui/components/settings";
import { toast } from "peal-ui/components/toast";
import { useRef, useState } from "react";

import { newSkillId } from "#agent/ids.ts";
import { draftOf, emptySkillDraft, isSavable } from "#agent/skill-draft.ts";
import type { SkillDraft } from "#agent/skill-draft.ts";
import { skillProblemOf } from "#agent/skill-refusal.ts";
import type { SkillProblem } from "#agent/skill-refusal.ts";
import {
  createSkill,
  deleteSkill as deleteSkillAtom,
  personalSkillsAtom,
  saveSkill,
  skillsKey,
  usableSkillsOf,
  workspaceSkillsAtom,
} from "#agent/skills.ts";
import type { UsableSkill } from "#agent/skills.ts";
import {
  SkillFormView,
  SkillListView,
  skillProblemText,
} from "#components/agent/skill-views.tsx";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { AppLink } from "#components/shell/app-link.tsx";
import { PageActions, PageTitle } from "#components/shell/frame-view.tsx";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { useRouter } from "#i18n/navigation.ts";

/** Where the agent's settings and a skill's page are, in the workspace. */
const useSkillHrefs = (workspaceId: string) => {
  const workspaceHref = useWorkspaceHref();

  return {
    list: workspaceHref(workspaceId, "/settings/agent"),
    newSkill: workspaceHref(workspaceId, "/settings/agent/skills/new"),
    skill: (skillId: string) =>
      workspaceHref(workspaceId, `/settings/agent/skills/${skillId}`),
    chatWith: (skillId: string) =>
      workspaceHref(
        workspaceId,
        `/agent?${new URLSearchParams({ skill: skillId }).toString()}`
      ),
  };
};

/**
 * The skills, the person's and the workspace's, once read in the browser,
 * which has the person's cookies: failed when either list failed, read
 * once both are.
 */
const useSkillList = (workspaceId: string, userId: string) => {
  const personalAtom = personalSkillsAtom(skillsKey(workspaceId, userId));
  const sharedAtom = workspaceSkillsAtom(workspaceId);
  const personal = useAtomValue(personalAtom);
  const shared = useAtomValue(sharedAtom);
  const refreshPersonal = useAtomRefresh(personalAtom);
  const refreshShared = useAtomRefresh(sharedAtom);
  const mounted = useHydrated();

  const refresh = () => {
    refreshPersonal();
    refreshShared();
  };

  if (AsyncResult.isFailure(personal) || AsyncResult.isFailure(shared)) {
    return { mounted, refresh, skills: "failed" as const };
  }

  if (!AsyncResult.isSuccess(personal) || !AsyncResult.isSuccess(shared)) {
    return { mounted, refresh, skills: null };
  }

  return {
    mounted,
    refresh,
    skills: usableSkillsOf(personal.value, shared.value),
  };
};

const ListFailed = ({ onRetry }: { readonly onRetry: () => void }) => {
  const t = useTranslations("AgentSkills");

  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-destructive-text text-sm">{t("loadFailed")}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        {t("retry")}
      </Button>
    </div>
  );
};

/**
 * The agent's settings (`…/settings/agent`): the skills the person may
 * use, theirs and the workspace's, with **New skill** in the header.
 */
export const AgentSettingsScreen = ({
  userId,
  workspaceId,
}: {
  readonly userId: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("AgentSkills");
  const hrefs = useSkillHrefs(workspaceId);
  const { mounted, refresh, skills } = useSkillList(workspaceId, userId);

  const newSkill = (
    <AppLink href={hrefs.newSkill} className={buttonVariants()}>
      {t("new")}
    </AppLink>
  );

  return (
    <>
      <PageActions>
        <AppLink
          href={hrefs.newSkill}
          className={buttonVariants({ size: "sm", variant: "ghost" })}
        >
          <PlusIcon aria-hidden />
          {t("new")}
        </AppLink>
      </PageActions>
      {mounted && skills === "failed" ? <ListFailed onRetry={refresh} /> : null}
      {mounted && skills !== null && skills !== "failed" ? (
        <SkillListView
          hrefOf={hrefs.skill}
          link={AppLink}
          newSkill={newSkill}
          skills={skills}
        />
      ) : null}
    </>
  );
};

/** A skill's **…**: Use in chat, then Delete for one the person may change. */
const SkillMenu = ({
  onDelete,
  skill,
  chatHref,
  editable,
}: {
  /** The person may change the skill: theirs, or the workspace's for its managers. */
  readonly editable: boolean;
  readonly onDelete: () => Promise<void>;
  readonly skill: UsableSkill;
  readonly chatHref: string;
}) => {
  const t = useTranslations("AgentSkills");
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("menu.label")}
            />
          }
        >
          <EllipsisIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem
            onClick={() => {
              router.push(chatHref);
            }}
          >
            <MessageSquarePlusIcon aria-hidden />
            {t("menu.useInChat")}
          </DropdownMenuItem>
          {editable ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() => {
                  setDeleting(true);
                }}
              >
                <Trash2Icon aria-hidden />
                {t("menu.delete")}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("menu.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("menu.deleteLine", { name: skill.name })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("menu.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                void onDelete();
              }}
            >
              {t("menu.deleteConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

/** A skill's form, saved as a new skill or as changes to `skill`. */
const SkillForm = ({
  mayShare,
  skill,
  userId,
  workspaceId,
}: {
  readonly mayShare: boolean;
  /** The skill to change; none for a new one. */
  readonly skill: UsableSkill | null;
  readonly userId: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("AgentSkills");
  const router = useRouter();
  const hrefs = useSkillHrefs(workspaceId);
  const create = useAtomSet(createSkill, { mode: "promiseExit" });
  const update = useAtomSet(saveSkill, { mode: "promiseExit" });
  const remove = useAtomSet(deleteSkillAtom, { mode: "promiseExit" });
  // A new skill's id, made once for the form, so a retry makes one.
  const newId = useRef<string | null>(null);

  const [draft, setDraft] = useState<SkillDraft>(() =>
    skill === null ? emptySkillDraft : draftOf(skill)
  );

  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<SkillProblem | null>(null);
  // Theirs, or the workspace's for those who manage the assistant.
  const editable = skill === null || skill.scope === "personal" || mayShare;
  const owner = { userId, workspaceId };

  const save = async () => {
    setTried(true);

    if (!isSavable(draft)) {
      return;
    }

    if (
      skill !== null &&
      draft.name.trim() === skill.name &&
      draft.instructions === skill.instructions &&
      draft.scope === skill.scope
    ) {
      router.push(hrefs.list);

      return;
    }

    setBusy(true);

    const exit: Exit.Exit<unknown, unknown> =
      skill === null
        ? await create({
            ...owner,
            draft,
            skillId: (newId.current ??= newSkillId()),
          })
        : await update({ ...owner, draft, skill });

    setBusy(false);
    setProblem(skillProblemOf(exit));

    if (Exit.isSuccess(exit)) {
      toast.success(skill === null ? t("created") : t("saved"));
      router.push(hrefs.list);
    }
  };

  const deleteSkill = async () => {
    if (skill === null) {
      return;
    }

    const exit = await remove({ ...owner, skillId: skill.skillId });

    const failed = skillProblemOf(exit);

    if (failed === null) {
      toast.success(t("deleted"));
      router.push(hrefs.list);
    } else {
      toast.error(
        failed === "unexpected"
          ? t("errors.deleteFailed")
          : skillProblemText(t, failed)
      );
    }
  };

  return (
    <>
      {skill === null ? null : (
        <>
          <PageTitle>{skill.name}</PageTitle>
          <PageActions>
            <SkillMenu
              skill={skill}
              chatHref={hrefs.chatWith(skill.skillId)}
              editable={editable}
              onDelete={deleteSkill}
            />
          </PageActions>
        </>
      )}
      <SkillFormView
        busy={busy}
        draft={draft}
        editable={editable}
        mayShare={mayShare}
        problem={problem}
        tried={tried}
        cancel={
          editable ? (
            <AppLink
              href={hrefs.list}
              className={buttonVariants({ variant: "outline" })}
            >
              {t("form.cancel")}
            </AppLink>
          ) : null
        }
        onChange={(changed) => {
          setDraft(changed);
          setProblem(null);
        }}
        onSave={() => {
          void save();
        }}
      />
    </>
  );
};

/**
 * A skill's page (`…/settings/agent/skills/<id>`, or `…/new` for a new
 * one): its form, and, for an existing one, its **…** in the header.
 * Who can use it is offered to those who may share a skill with the
 * workspace (`mayShare`, `assistant:configure`) only.
 */
export const SkillScreen = ({
  mayShare,
  skillId,
  userId,
  workspaceId,
}: {
  readonly mayShare: boolean;
  /** The skill to open; null for a new one. */
  readonly skillId: string | null;
  readonly userId: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("AgentSkills");
  const hrefs = useSkillHrefs(workspaceId);
  const { mounted, refresh, skills } = useSkillList(workspaceId, userId);

  if (skillId === null) {
    return (
      <SkillForm
        mayShare={mayShare}
        skill={null}
        userId={userId}
        workspaceId={workspaceId}
      />
    );
  }

  if (!mounted || skills === null) {
    return null;
  }

  if (skills === "failed") {
    return <ListFailed onRetry={refresh} />;
  }

  const skill = skills.find((each) => each.skillId === skillId);

  if (skill === undefined) {
    return (
      <SettingsCard>
        <SettingsRow>
          <SettingsRowDescription>{t("gone")}</SettingsRowDescription>
          <SettingsRowControl>
            <AppLink
              href={hrefs.list}
              className="text-brand-text text-sm underline-offset-2 hover:underline"
            >
              {t("backToList")}
            </AppLink>
          </SettingsRowControl>
        </SettingsRow>
      </SettingsCard>
    );
  }

  return (
    <SkillForm
      // A skill changed elsewhere starts the form again from it.
      key={`${skill.skillId}:${skill.scope}:${skill.name}:${skill.instructions}`}
      mayShare={mayShare}
      skill={skill}
      userId={userId}
      workspaceId={workspaceId}
    />
  );
};
