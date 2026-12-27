import { PealCallout, PealSettingsGroup, PealSettingsGroupRow } from "@peal/ui/app";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { SectionStatus } from "../../state/WorkspaceSections.ts";
import { AppMessage } from "../handlers/shared.ts";
import { NotLoaded, NotLoadedPlaceholder } from "./NotLoaded.ts";

/** What a page shows where its content would go, or `null` once that content has loaded. */
export type SectionNoticeContent<M> = View.Content<M, never> | null;

interface SectionNoticeOptions {
  /** Who may see it. Only for data that some roles can't read. */
  readonly forbidden?: string;
  /** Whether the toast about it is up. It already says what went wrong and has the button. */
  readonly loadFailureShown: boolean;
  readonly status: SectionStatus;
  /** What is missing, as it reads after "Loading" and before "didn't load". */
  readonly subject: string;
}

/** Says that a page's data is loading, didn't load, or is for other roles. */
export const SectionNotice = (
  h: Html.H<AppMessage>,
  { forbidden, loadFailureShown, status, subject }: SectionNoticeOptions,
): SectionNoticeContent<AppMessage> => {
  const key = `section-notice-${subject}`;
  const label = `${subject.charAt(0).toUpperCase()}${subject.slice(1)}`;
  const noticeByStatus: Readonly<Record<SectionStatus, () => SectionNoticeContent<AppMessage>>> = {
    failed: () =>
      PealSettingsGroup(h, {
        children: [
          PealSettingsGroupRow(h, {
            children: [
              loadFailureShown
                ? NotLoadedPlaceholder(h, label)
                : NotLoaded(h, {
                    label: `${label} didn't load`,
                    onRetry: AppMessage.RetriedWorkspaceLoad(),
                  }),
            ],
          }),
        ],
        key,
      }),
    forbidden: () => PealCallout(h, { key, title: forbidden ?? `Your role can't see ${subject}` }),
    loaded: () => null,
    loading: () =>
      PealSettingsGroup(h, {
        children: [
          PealSettingsGroupRow(h, {
            children: [
              h.p
                .attr("role", "status")
                .class("text-sm text-gray-500 dark:text-obsidian-400")
                .children(`Loading ${subject}…`),
            ],
          }),
        ],
        key,
      }),
  };

  return noticeByStatus[status]();
};
