"use client";

import { BoxIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "peal-ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "peal-ui/components/dropdown-menu";

import type { UsableSkill } from "#agent/skills.ts";

/**
 * The composer's **+**: **Skill**, the person's skills the message may
 * still pick, then "Create skill…". Files come back with the media
 * model's uploads in the agent's composer.
 */
export const ComposerAddMenu = ({
  disabled,
  onCreateSkill,
  onSkill,
  skills,
}: {
  readonly disabled: boolean;
  readonly onCreateSkill: () => void;
  readonly onSkill: (skill: UsableSkill) => void;
  /** The skills the message may still pick. */
  readonly skills: readonly UsableSkill[];
}) => {
  const t = useTranslations("Agent");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            corners="round"
            disabled={disabled}
            aria-label={t("add.label")}
          />
        }
      >
        <PlusIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="w-52">
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <BoxIcon aria-hidden />
            {t("add.skill")}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-80 max-w-[calc(100vw-2rem)]">
            {skills.map((skill) => (
              <DropdownMenuItem
                key={skill.skillId}
                onClick={() => {
                  onSkill(skill);
                }}
              >
                <BoxIcon aria-hidden />
                <span className="min-w-0 truncate">{skill.name}</span>
                {skill.scope === "workspace" ? (
                  <span className="text-muted-foreground ms-auto shrink-0 ps-2 text-xs whitespace-nowrap">
                    {t("add.workspaceSkill")}
                  </span>
                ) : null}
              </DropdownMenuItem>
            ))}
            {skills.length === 0 ? null : <DropdownMenuSeparator />}
            <DropdownMenuItem onClick={onCreateSkill}>
              <PlusIcon aria-hidden />
              {t("add.createSkill")}
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
