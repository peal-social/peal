/**
 * The header that names a version of the API: the server sends it on every
 * answer of `/api/v1`, and a client sends the one it was written against.
 */
export const apiVersionHeader = "peal-version";

/**
 * The versions of the API, newest first: the day each was released. The
 * path's `v1` changes only for a break that cannot be added beside what
 * exists; inside it, the API only grows, and a version names the day of the
 * contract a client was written against.
 */
export const apiVersions: readonly [string, ...string[]] = ["2026-12-08", "2026-12-01"];

/**
 * The version the server speaks: the newest. A client that sends an older
 * one is answered as every client is, since the API only grows; the server
 * counts who sends which (`peal.api.versions`), for the day a break needs
 * versions it translates. A value that is no version is counted as
 * `unknown` and answered alike.
 */
export const apiVersion: string = apiVersions[0];
