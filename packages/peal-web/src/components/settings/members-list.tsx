"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Exit, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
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
  AlertDialogTrigger,
} from "peal-ui/components/alert-dialog";
import { Badge } from "peal-ui/components/badge";
import { Button } from "peal-ui/components/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "peal-ui/components/select";
import {
  SettingsCard,
  SettingsSection,
  SettingsSectionDescription,
  SettingsSectionHeader,
  SettingsSectionTitle,
} from "peal-ui/components/settings";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";

import { useHydrated } from "#components/media/use-hydrated.ts";
import { useRefusalText } from "#components/refusal-line.tsx";
import {
  mayRemove,
  ownersAmong,
  RoleSchema,
  rolesFor,
} from "#settings/member-rules.ts";
import type { Manager, Role } from "#settings/member-rules.ts";
import {
  changeRole as changeRoleOf,
  removeMember,
  rosterAtom,
} from "#workspaces/atoms.ts";

import { SettingsLoadFailed, SettingsLoading } from "./settings-status.tsx";

const isRole = Schema.is(RoleSchema);

/**
 * A member as the list shows them. The access model knows a member by
 * their user id and role; their name and address are the sign-in's,
 * which the server answers for nobody but the person themself yet, so
 * another member shows by their id (MIGRATION.md in this folder).
 */
export interface WorkspaceMember {
  readonly id: string;
  readonly role: string;
  readonly user: { readonly email: string; readonly name: string };
  readonly userId: string;
}

interface MemberRowProps {
  readonly manager: Manager;
  readonly member: WorkspaceMember;
  readonly onChanged: () => void;
  readonly owners: number;
  readonly workspaceId: string;
}

// One member: who they are, their role, which the manager may change, and
// removing them, once confirmed. A role that would revoke API keys they
// made is confirmed first.
const MemberRow = ({
  manager,
  member,
  onChanged,
  owners,
  workspaceId,
}: MemberRowProps) => {
  const t = useTranslations("WorkspaceSettings.members");
  const roleLabel = useTranslations("WorkspaceSettings");
  const settings = useTranslations("Settings");
  const refusalText = useRefusalText();
  const sendRole = useAtomSet(changeRoleOf, { mode: "promiseExit" });
  const sendRemoval = useAtomSet(removeMember, { mode: "promiseExit" });
  const roleId = useId();
  const [isChanging, startChange] = useTransition();
  const [isRemoving, startRemove] = useTransition();
  const [pendingRole, setPendingRole] = useState<Role | null>(null);
  const roles = rolesFor(manager, member, owners);
  const removable = mayRemove(manager, member, owners);
  const { email, name } = member.user;

  const changeRole = (role: Role) => {
    startChange(async () => {
      const result = await sendRole({
        role,
        userId: member.userId,
        workspaceId,
      });

      if (Exit.isSuccess(result)) {
        toast.success(
          t("roleChanged", { name, role: roleLabel("role", { role }) })
        );
        onChanged();
      } else {
        toast.error(refusalText(result));
      }
    });
  };

  // A lower role withdraws what the member's API keys may do (a key holds
  // at most its maker's role), so it waits for the manager's confirmation.
  const handleRole = (role: string | null) => {
    if (role === null || !isRole(role) || role === member.role) {
      return;
    }

    setPendingRole(role);
  };

  const handleConfirmRole = () => {
    if (pendingRole !== null) {
      changeRole(pendingRole);
    }

    setPendingRole(null);
  };

  const handleRoleDialog = (open: boolean) => {
    if (!open) {
      setPendingRole(null);
    }
  };

  const handleRemove = () => {
    startRemove(async () => {
      const result = await sendRemoval({ userId: member.userId, workspaceId });

      if (Exit.isSuccess(result)) {
        toast.success(t("removed", { name }));
        onChanged();
      } else {
        toast.error(refusalText(result));
      }
    });
  };

  return (
    <li className="flex flex-wrap items-center gap-4 px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {name}
          {member.userId === manager.userId ? (
            <Badge variant="secondary">{t("you")}</Badge>
          ) : null}
        </span>
        <span className="text-muted-foreground truncate text-sm">{email}</span>
      </div>
      {roles.length === 0 || !isRole(member.role) ? (
        <Badge variant="outline">
          {roleLabel("role", { role: member.role })}
        </Badge>
      ) : (
        <>
          <span id={roleId} className="sr-only">
            {t("roleOf", { name })}
          </span>
          <Select
            value={member.role}
            disabled={isChanging}
            onValueChange={handleRole}
          >
            <SelectTrigger aria-labelledby={roleId}>
              <SelectValue>
                {roleLabel("role", { role: member.role })}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {roles.map((role) => (
                <SelectItem key={role} value={role}>
                  {roleLabel("role", { role })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <AlertDialog
            open={pendingRole !== null}
            onOpenChange={handleRoleDialog}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {pendingRole === null
                    ? null
                    : t("roleTitle", {
                        name,
                        role: roleLabel("role", { role: pendingRole }),
                      })}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t("roleKeysWithdrawn")}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{settings("cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  onClick={handleConfirmRole}
                >
                  {t("changeRole")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
      {removable ? (
        <AlertDialog>
          <AlertDialogTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                disabled={isRemoving}
                focusableWhenDisabled
                aria-label={
                  isRemoving ? undefined : t("removeMember", { name })
                }
              />
            }
          >
            {isRemoving ? t("removing") : t("remove")}
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("removeTitle", { name })}</AlertDialogTitle>
              <AlertDialogDescription>
                {t("removeDescription", { email: email === "" ? name : email })}
                <span className="mt-2 block font-medium">
                  {t("keysOnRemovalAny")}
                </span>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{settings("cancel")}</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={handleRemove}>
                {t("remove")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </li>
  );
};

/** The members, as the list shows them once loaded. */
export const MembersView = ({
  manager,
  members,
  onChanged,
  workspaceId,
}: {
  readonly manager: Manager;
  readonly members: readonly WorkspaceMember[];
  readonly onChanged: () => void;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("WorkspaceSettings.members");
  const owners = ownersAmong(members);

  return (
    <SettingsSection aria-labelledby="members-title">
      <SettingsSectionHeader>
        <div>
          <SettingsSectionTitle id="members-title">
            {t("listTitle", { count: members.length })}
          </SettingsSectionTitle>
          <SettingsSectionDescription>
            {t("description")}
          </SettingsSectionDescription>
        </div>
      </SettingsSectionHeader>
      <SettingsCard>
        <ul className="divide-y">
          {members.map((member) => (
            <MemberRow
              key={member.id}
              manager={manager}
              member={member}
              owners={owners}
              workspaceId={workspaceId}
              onChanged={onChanged}
            />
          ))}
        </ul>
      </SettingsCard>
    </SettingsSection>
  );
};

/** The person signed in, whom the list names by their own name. */
interface Self {
  readonly email: string;
  readonly name: string;
}

/** The roster's members as the list shows them, owners first. */
export const membersOf = (
  members: Readonly<Record<string, string>>,
  self: Self & { readonly userId: string }
): readonly WorkspaceMember[] =>
  Object.entries(members)
    .map(([userId, role]) => ({
      id: userId,
      role,
      user:
        userId === self.userId
          ? { email: self.email, name: self.name }
          : { email: "", name: userId },
      userId,
    }))
    .toSorted(
      (a, b) =>
        Number(b.role === "owner") - Number(a.role === "owner") ||
        a.userId.localeCompare(b.userId)
    );

const LoadedMembers = ({
  manager,
  self,
  workspaceId,
}: {
  readonly manager: Manager;
  readonly self: Self;
  readonly workspaceId: string;
}) => {
  const atom = rosterAtom(workspaceId);
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);

  return AsyncResult.match(result, {
    onFailure: () => <SettingsLoadFailed onRetry={reload} />,
    onInitial: () => <SettingsLoading />,
    onSuccess: ({ value }) => (
      <MembersView
        manager={manager}
        members={membersOf(value?.members ?? {}, {
          ...self,
          userId: manager.userId,
        })}
        workspaceId={workspaceId}
        onChanged={reload}
      />
    ),
  });
};

/**
 * The workspace's members, read live from the access model once the page
 * runs, with what the manager may change.
 */
export const MembersList = ({
  manager,
  self,
  workspaceId,
}: {
  readonly manager: Manager;
  readonly self: Self;
  readonly workspaceId: string;
}) =>
  useHydrated() ? (
    <LoadedMembers manager={manager} self={self} workspaceId={workspaceId} />
  ) : (
    <SettingsLoading />
  );
