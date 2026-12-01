"use client";

import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { unreadAtom } from "#notices/atoms.ts";
import { useRefreshWhileVisible } from "#notices/use-refresh-while-visible.ts";

import { announcementOf } from "./unread-announcement.ts";

// How often the count is asked for while the page is visible. Polling a
// count the model answers from an index is cheap, works through any proxy
// a self-hoster runs, and needs nothing shared between servers; notices
// are not urgent to the second, and the count is also asked for as soon
// as the tab is shown again.
const refreshEvery = 30_000;

/** The unread count, once read, and the sentence announcing new ones. */
export interface UnreadNotices {
  readonly announcement: string;
  readonly unread: Option.Option<number>;
}

/**
 * The person's unread notices, polled while the tab is visible, and the
 * sentence that announces new ones ("2 new notifications") once they
 * arrive. Call it only once the page has hydrated: the count is read with
 * the visitor's cookie, which only the browser sends.
 */
export const useUnreadNotices = (userId: string): UnreadNotices => {
  const t = useTranslations("Notices.bell");
  const atom = unreadAtom(userId);
  const unread = AsyncResult.value(useAtomValue(atom));
  const refresh = useAtomRefresh(atom);

  // The count shown last, to tell how many arrived since. Kept in state and
  // updated while rendering, as React does for values that follow a prop.
  const [shown, setShown] = useState<Option.Option<number>>(unread);
  const [announcement, setAnnouncement] = useState("");
  const next = announcementOf(shown, unread);

  if (next.changed) {
    if (next.arrived > 0) {
      setAnnouncement(t("arrived", { count: next.arrived }));
    }

    setShown(unread);
  }

  useRefreshWhileVisible(refresh, refreshEvery);

  return { announcement, unread };
};
