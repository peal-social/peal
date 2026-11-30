"use client";

import { useAtomValue } from "@effect/atom-react";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useMemo } from "react";

import { useMounted } from "#posts/use-mounted.ts";
import { workspaceCardsAtom } from "#workspaces/atoms.ts";
import type { WorkspaceCard } from "#workspaces/atoms.ts";
import {
  forgetIds,
  knownIds,
  rememberIds,
  uniqueIds,
} from "#workspaces/known.ts";

/**
 * The workspaces this browser knows a person in (`#workspaces/known.ts`),
 * `seeds` first: the one open, the session's active one. Each is read from
 * the access model once the page has hydrated; the seeds alone show before,
 * as `fallback` gives them, and one the model no longer reads to them is
 * forgotten.
 */
export const useKnownWorkspaces = (
  userId: string,
  seeds: readonly string[],
  fallback: readonly WorkspaceCard[] = []
): readonly WorkspaceCard[] => {
  const seedKey = seeds.join(" ");
  // The browser's list is read once the page runs there: the server
  // renders the seeds alone.
  const mounted = useMounted();

  const ids = mounted
    ? uniqueIds([...seedKey.split(" "), ...knownIds(userId)]).join(" ")
    : seedKey;

  useEffect(() => {
    rememberIds(userId, seedKey.split(" "));
  }, [seedKey, userId]);

  const result = useAtomValue(workspaceCardsAtom(ids));

  const cards = useMemo(
    () => Option.getOrUndefined(AsyncResult.value(result)),
    [result]
  );

  useEffect(() => {
    if (cards === undefined) {
      return;
    }

    const found = new Set(cards.map(({ id }) => id));

    forgetIds(
      userId,
      ids.split(" ").filter((id) => id !== "" && !found.has(id))
    );
  }, [cards, ids, userId]);

  return cards ?? fallback;
};
