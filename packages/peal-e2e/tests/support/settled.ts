import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";

/**
 * Whether the page's main region has hydrated (React has taken its element
 * over) and holds nothing still loading, for `browser.evaluate`: what a
 * page reads in the browser shows only after hydration, so a page that has
 * its data has hydrated, and reported any mismatch. Never `networkidle`,
 * which a page that keeps a connection open never reaches.
 */
export const settled = `(() => {
  const main = document.querySelector("main");

  return (
    main !== null &&
    Object.keys(main).some((key) => key.startsWith("__reactFiber$")) &&
    main.querySelector('[aria-busy="true"]') === null
  );
})()`;

/**
 * Waits until the page has settled (`settled`): a page loaded anew (after
 * a sign-out, or Sign in again) loses what is typed into its form before
 * React takes it over.
 */
export const untilSettled = async (browser: Browser): Promise<void> => {
  await expect
    .poll(async () => await browser.evaluate<boolean>(settled), {
      timeout: 20_000,
    })
    .toBe(true);
};
