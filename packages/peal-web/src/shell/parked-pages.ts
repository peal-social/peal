import { parkedPages, parkedRootPages } from "../../parked.ts";

/**
 * Whether a workspace's address (its segments after the workspace) is a
 * page not ported yet, or under one: `posts/new` is under `posts`, `[]`
 * is the workspace's home.
 */
export const isParkedPage = (segments: readonly string[]): boolean => {
  const path = segments.join("/");

  return parkedPages.some((page) =>
    page === "" ? path === "" : path === page || path.startsWith(`${page}/`)
  );
};

/** Whether an address outside any workspace is a page not ported yet. */
export const isParkedRootPage = (segments: readonly string[]): boolean => {
  const [first = ""] = segments;

  return parkedRootPages.some((page) => page === first);
};
