import { CalendarDays, MessageSquare, PenLine } from "lucide";
import type { IconNode } from "lucide";
import type { Translator } from "#i18n/translator.ts";

/** A suggestion under the agent's composer: pressing it fills the composer with `prompt`. */
export interface AgentSuggestion {
  readonly key: "comments" | "draft" | "plan";
  readonly icon: IconNode;
  readonly title: string;
  readonly description: string;
  readonly prompt: string;
}

const icons = { comments: MessageSquare, draft: PenLine, plan: CalendarDays } as const;

/** The agent's suggestions in the reader's language, in the order they show. */
export const agentSuggestionsOf = (tr: Translator): readonly AgentSuggestion[] =>
  (["plan", "draft", "comments"] as const).map((key) => ({
    description: tr.t(`Agent.examples.${key}.line`),
    icon: icons[key],
    key,
    prompt: tr.t(`Agent.examples.${key}.prompt`),
    title: tr.t(`Agent.examples.${key}.title`),
  }));
