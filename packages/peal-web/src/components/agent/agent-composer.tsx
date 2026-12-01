"use client";

import { useAtomValue } from "@effect/atom-react";
import { TriggerMenu, textFieldAdapter } from "@ui-sdk/react/trigger-menu";
import type {
  TextEditorAdapter,
  TriggerDefinition,
} from "@ui-sdk/react/trigger-menu";
import { AsyncResult } from "effect/reactivity";
import { maxSkillName } from "peal-domain-agent/Limits";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ComponentProps, RefObject } from "react";

import {
  offeredSkills,
  pickSkill,
  slashSkillsOf,
} from "#agent/skill-picker.ts";
import {
  personalSkillsAtom,
  skillsKey,
  usableSkillsOf,
  workspaceSkillsAtom,
} from "#agent/skills.ts";
import type { UsableSkill } from "#agent/skills.ts";
import type { PickedSkill } from "#agent/timeline.ts";
import { ComposerView } from "#components/agent/chat-views.tsx";
import { ComposerAddMenu } from "#components/agent/composer-add-menu.tsx";
import {
  SkillChipsView,
  SlashMenuView,
  createSkillValue,
} from "#components/agent/skill-picker-views.tsx";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { useRouter } from "#i18n/navigation.ts";

const noSkills: readonly UsableSkill[] = [];

/** The skills the person may use in the workspace, or none while read. */
export const useSkills = (
  workspaceId: string,
  userId: string
): readonly UsableSkill[] => {
  const personal = useAtomValue(
    personalSkillsAtom(skillsKey(workspaceId, userId))
  );

  const shared = useAtomValue(workspaceSkillsAtom(workspaceId));

  return usableSkillsOf(
    AsyncResult.getOrElse(personal, () => null),
    AsyncResult.getOrElse(shared, () => null)
  );
};

// "/" at the start of the text or of a word, followed by a skill's name
// as it is typed, spaces and all; the composer lists the skills itself.
const slashTrigger: TriggerDefinition = {
  boundary: "word",
  char: "/",
  filter: false,
  maxLength: maxSkillName,
  pattern: /\S/u,
  spaces: true,
};

const slashTriggers = [slashTrigger];

/**
 * The trigger menu's hold on the composer's field, made once the field
 * is drawn, and the ref that draws it, which also fills `fieldRef`, the
 * field the page and the panel focus.
 */
const useFieldEditor = (fieldRef: RefObject<HTMLTextAreaElement | null>) => {
  const [editor, setEditor] = useState<TextEditorAdapter>();

  const attach = useCallback(
    (field: HTMLTextAreaElement | null) => {
      fieldRef.current = field;

      if (field !== null) {
        setEditor((held) =>
          held?.element === field ? held : textFieldAdapter(field)
        );
      }
    },
    [fieldRef]
  );

  return { attach, editor };
};

/**
 * The "/" menu, ui-sdk's trigger menu on the composer's field, apart from
 * the composer: what it lists and whether it is open are its own state,
 * so typing "/" re-renders it alone. Re-rendering the composer from the
 * field's own input listener, before React reads the field, would put
 * the text back without the "/". `openRef` tells the composer's keys
 * whether it is open.
 */
const SlashSkillMenu = ({
  disabled,
  editor,
  offered,
  onCreate,
  onPick,
  openRef,
  skills,
}: {
  readonly disabled: boolean;
  readonly editor: TextEditorAdapter | undefined;
  /** The skills the message may still pick. */
  readonly offered: readonly UsableSkill[];
  readonly onCreate: () => void;
  readonly onPick: (skill: UsableSkill) => void;
  readonly openRef: RefObject<boolean>;
  /** Every skill the person may use. */
  readonly skills: readonly UsableSkill[];
}) => {
  const [wanted, setWanted] = useState(false);
  const [query, setQuery] = useState("");
  const listed = slashSkillsOf(query, offered);
  const open = wanted && listed !== null && !disabled;

  useEffect(() => {
    if (open) {
      openRef.current = true;
    }

    // Picking with Enter closes the menu, and React may render that
    // before the composer's own handler reads the same key, which would
    // then send the message: the menu reads as open until the key's event
    // is over.
    const later = window.setTimeout(() => {
      openRef.current = open;
    }, 0);

    return () => {
      window.clearTimeout(later);
    };
  }, [open, openRef]);

  return (
    <TriggerMenu
      {...(editor === undefined ? {} : { editor })}
      open={open}
      triggers={slashTriggers}
      onOpenChange={(next) => {
        setWanted(next);
      }}
      onQueryChange={(next) => {
        setQuery(next);
      }}
      onSelect={(value, details) => {
        // The "/" and what follows it leave the text: the skill is a chip.
        details.insert("");

        const skill = skills.find(({ skillId }) => skillId === value);

        if (skill !== undefined) {
          onPick(skill);
        } else if (value === createSkillValue) {
          onCreate();
        }
      }}
    >
      <SlashMenuView skills={listed ?? noSkills} />
    </TriggerMenu>
  );
};

/**
 * The agent's composer with its **+**, its "/" menu and its chips: the
 * skills picked for the message (three at most). `onSend` gets the text
 * as written and the skills; the chat empties both.
 */
export const AgentComposer = ({
  inputRef,
  onSend,
  onSkills,
  skills: picked,
  userId,
  workspaceId,
  ...composer
}: Omit<
  ComponentProps<typeof ComposerView>,
  | "addMenu"
  | "attachments"
  | "inputRef"
  | "isMenuOpen"
  | "menu"
  | "onSend"
  | "picked"
> & {
  readonly inputRef?: RefObject<HTMLTextAreaElement | null> | undefined;
  readonly onSend: (text: string, skills: readonly PickedSkill[]) => void;
  /** The skills picked once one is added or taken off. */
  readonly onSkills: (skills: readonly PickedSkill[]) => void;
  /** The skills picked for this message. */
  readonly skills: readonly PickedSkill[];
  readonly userId: string;
  readonly workspaceId: string;
}) => {
  const router = useRouter();
  const workspaceHref = useWorkspaceHref();
  const ownInputRef = useRef<HTMLTextAreaElement>(null);
  const fieldRef = inputRef ?? ownInputRef;
  const { attach, editor } = useFieldEditor(fieldRef);
  const skills = useSkills(workspaceId, userId);
  const offered = offeredSkills(skills, picked);
  const menuOpenRef = useRef(false);

  const createSkill = () => {
    router.push(workspaceHref(workspaceId, "/settings/agent/skills/new"));
  };

  return (
    <ComposerView
      {...composer}
      inputRef={attach}
      menu={
        <SlashSkillMenu
          disabled={composer.disabled}
          editor={editor}
          offered={offered}
          openRef={menuOpenRef}
          skills={skills}
          onCreate={createSkill}
          onPick={(skill) => {
            onSkills(pickSkill(picked, skill));
          }}
        />
      }
      isMenuOpen={() => menuOpenRef.current}
      picked={picked.length > 0}
      attachments={
        <SkillChipsView
          skills={picked}
          onRemove={(skillId) => {
            onSkills(picked.filter((skill) => skill.skillId !== skillId));
          }}
        />
      }
      addMenu={
        <ComposerAddMenu
          disabled={composer.disabled || composer.sending}
          skills={offered}
          onCreateSkill={createSkill}
          onSkill={(skill) => {
            onSkills(pickSkill(picked, skill));
            fieldRef.current?.focus();
          }}
        />
      }
      onSend={() => {
        onSend(composer.value, picked);
      }}
    />
  );
};
