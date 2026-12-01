"use client";

import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Cause, Exit, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { SparklesIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "peal-ui/components/button";
import { Dialog, DialogContent } from "peal-ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "peal-ui/components/dropdown-menu";
import { toast } from "peal-ui/components/toast";
import { useId, useRef, useState } from "react";

import { newCommandId } from "#api/atoms.ts";
import { workspaceProviders } from "#assistant/atoms.ts";
import {
  acceptedText,
  AssistantToneSchema,
  assistantBlockedBy,
  languageLabel,
  maxAssistantTextLength,
  shortenablePlatforms,
  shortenAction,
  TranslationLanguageSchema,
  writablePlatforms,
} from "#assistant/suggestion.ts";
import type {
  AssistantAction,
  AssistantFailure,
  Platform,
  Suggestion,
} from "#assistant/suggestion.ts";
import { SuggestionFailed, suggestChange } from "#assistant/suggestions.ts";
import { AssistantPreview } from "#components/assistant/assistant-preview.tsx";
import type { PreviewState } from "#components/assistant/assistant-preview.tsx";
import { AssistantWriteForm } from "#components/assistant/assistant-write-form.tsx";

export interface AssistantMenuProps {
  /** Whether the text can be changed now. */
  readonly disabled: boolean;
  /** Replaces the text for all channels with the accepted one. */
  readonly onAccept: (text: string) => void;
  readonly permissions: readonly string[];
  /** The platforms of the channels the post goes to. */
  readonly platforms: readonly Platform[];
  /**
   * Whether the post shows images or videos, so a shortened or written
   * text keeps to a caption's limit where the platform sets one.
   */
  readonly showsMedia: boolean;
  /** The text for all channels, which the assistant works on. */
  readonly text: string;
  readonly workspaceId: string;
}

/** A request the person made, and where it stands. */
interface Asked {
  readonly action: AssistantAction;
  /** The counted request's id, the same when the person asks again. */
  readonly requestId: string;
  readonly state: PreviewState;
  /** The text the assistant was given. */
  readonly text: string;
}

// The failure a suggestion's exit carries, the unexpected one otherwise.
const failureOf = <A, E>(exit: Exit.Exit<A, E>): AssistantFailure => {
  const failure = Exit.isFailure(exit)
    ? Option.getOrNull(Cause.findErrorOption(exit.cause))
    : null;

  return failure instanceof SuggestionFailed
    ? failure.failure
    : { _tag: "Unexpected" };
};

interface ActionsProps {
  readonly locale: string;
  readonly names: Intl.DisplayNames;
  readonly onAction: (action: AssistantAction) => void;
  readonly platforms: readonly Platform[];
  readonly showsMedia: boolean;
}

// What the assistant can do, each tone, platform or language in a submenu.
const Actions = ({
  locale,
  names,
  onAction,
  platforms,
  showsMedia,
}: ActionsProps) => {
  const t = useTranslations("Assistant");
  const tPosts = useTranslations("Posts");

  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>{t("rewrite")}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {AssistantToneSchema.literals.map((tone) => (
            <DropdownMenuItem
              key={tone}
              onSelect={() => {
                onAction({ _tag: "rewrite", tone });
              }}
            >
              {t("tone", { tone })}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>{t("shorten")}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {shortenablePlatforms(platforms).map((platform) => (
            <DropdownMenuItem
              key={platform}
              onSelect={() => {
                onAction(shortenAction(platform, showsMedia));
              }}
            >
              {tPosts("platform", { platform })}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>{t("translate")}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {TranslationLanguageSchema.literals.map((language) => (
            <DropdownMenuItem
              key={language}
              onSelect={() => {
                onAction({ _tag: "translate", language });
              }}
            >
              {languageLabel(names, locale, language)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuItem
        onSelect={() => {
          onAction({ _tag: "hashtags" });
        }}
      >
        {t("hashtags")}
      </DropdownMenuItem>
    </>
  );
};

// The same actions, listed but out of reach, while the label above says
// why.
const DisabledActions = () => {
  const t = useTranslations("Assistant");

  return (
    <>
      <DropdownMenuItem disabled>{t("rewrite")}</DropdownMenuItem>
      <DropdownMenuItem disabled>{t("shorten")}</DropdownMenuItem>
      <DropdownMenuItem disabled>{t("translate")}</DropdownMenuItem>
      <DropdownMenuItem disabled>{t("hashtags")}</DropdownMenuItem>
    </>
  );
};

const Controls = ({
  disabled,
  onAccept,
  platforms,
  showsMedia,
  ownProvider,
  text,
  workspaceId,
}: Omit<AssistantMenuProps, "permissions"> & {
  /** Whether the workspace's own text provider writes, when the person may read it. */
  readonly ownProvider: boolean;
}) => {
  const t = useTranslations("Assistant");
  const locale = useLocale();
  const hintId = useId();
  const suggest = useAtomSet(suggestChange, { mode: "promiseExit" });
  const [asked, setAsked] = useState<Asked | null>(null);
  // Whether the person is writing the subject of a post to write.
  const [composing, setComposing] = useState(false);

  // Each request has a number: an answer that comes after the person closed
  // the dialog, or asked again, is dropped.
  const latest = useRef(0);

  const names = new Intl.DisplayNames([locale], { type: "language" });
  const blocked = assistantBlockedBy(text);

  // A new intent gets a new request id; trying again after a failure that
  // may have been counted keeps it, so the server counts it once.
  const ask = async (
    action: AssistantAction,
    from: string,
    requestId: string = newCommandId()
  ) => {
    latest.current += 1;

    const request = latest.current;

    setAsked({ action, requestId, state: { _tag: "asking" }, text: from });

    const exit = await suggest({ action, requestId, text: from, workspaceId });

    if (request !== latest.current) {
      return;
    }

    setAsked({
      action,
      requestId,
      state: Exit.isSuccess(exit)
        ? { _tag: "ready", suggestion: exit.value }
        : { _tag: "failed", failure: failureOf(exit) },
      text: from,
    });
  };

  const run = (action: AssistantAction) => {
    void ask(action, text);
  };

  const close = () => {
    latest.current += 1;
    setAsked(null);
    setComposing(false);
  };

  const accept = (suggestion: Suggestion, from: string) => {
    onAccept(acceptedText(from, suggestion));
    close();
    toast.success(t("accepted"));
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <p id={hintId} className="sr-only">
        {t("worksOn")}
      </p>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              focusableWhenDisabled
            />
          }
          aria-describedby={hintId}
        >
          <SparklesIcon data-icon="inline-start" aria-hidden />
          {t("trigger")}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {ownProvider ? (
            <>
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t("ownProvider")}</DropdownMenuLabel>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuItem
            onSelect={() => {
              setComposing(true);
            }}
          >
            {t("writePost")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {blocked === "needsText" ? (
            <DropdownMenuGroup>
              <DropdownMenuLabel>{t("needsText")}</DropdownMenuLabel>
            </DropdownMenuGroup>
          ) : null}
          {blocked === "textTooLong" ? (
            <DropdownMenuGroup>
              <DropdownMenuLabel>
                {t("textTooLong", { maxLength: maxAssistantTextLength })}
              </DropdownMenuLabel>
            </DropdownMenuGroup>
          ) : null}
          {blocked === null ? (
            <Actions
              locale={locale}
              names={names}
              platforms={platforms}
              showsMedia={showsMedia}
              onAction={run}
            />
          ) : (
            <DisabledActions />
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog
        open={asked !== null || composing}
        onOpenChange={(open) => {
          if (!open) {
            close();
          }
        }}
      >
        <DialogContent closeLabel={t("close")}>
          {asked === null && composing ? (
            <AssistantWriteForm
              maxLength={maxAssistantTextLength}
              platforms={writablePlatforms(platforms)}
              showsMedia={showsMedia}
              onCancel={close}
              onWrite={(action, subject) => {
                setComposing(false);
                void ask(action, subject);
              }}
            />
          ) : null}
          {asked === null ? null : (
            <AssistantPreview
              action={asked.action}
              state={asked.state}
              onAccept={(suggestion) => {
                accept(suggestion, asked.text);
              }}
              onDiscard={close}
              onRetry={() => {
                void ask(asked.action, asked.text, asked.requestId);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

// Whether the workspace's own text provider writes: the assistant model's
// `Providers` view, which owners and admins read; anyone else's menu
// leaves it unsaid.
const WithProviders = (props: Omit<AssistantMenuProps, "permissions">) => {
  const providers = AsyncResult.value(
    useAtomValue(workspaceProviders(props.workspaceId))
  );

  return (
    <Controls
      disabled={props.disabled}
      ownProvider={Option.match(providers, {
        onNone: () => false,
        onSome: (setup) => setup?.choices["text"] !== undefined,
      })}
      platforms={props.platforms}
      showsMedia={props.showsMedia}
      text={props.text}
      workspaceId={props.workspaceId}
      onAccept={props.onAccept}
    />
  );
};

/**
 * The writing assistant, in the composer: a menu of what it can do with the
 * text for all channels, and a preview of its suggestion, which the person
 * uses or discards. Hidden from members who may not use it. Whether a
 * model answers is the server's to say, request by request: a server with
 * none, for a workspace that brought none, refuses each with words that
 * say so (`AssistantUnavailable`).
 */
export const AssistantMenu = ({
  permissions,
  ...props
}: AssistantMenuProps) => {
  if (!permissions.includes("assistant:use")) {
    return null;
  }

  return permissions.includes("assistant:configure") ? (
    <WithProviders {...props} />
  ) : (
    <Controls {...props} ownProvider={false} />
  );
};
