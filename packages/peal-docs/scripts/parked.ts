// The docs' checks parked during the migration to Alchemy (the root
// AGENTS.md): the docs' redirects point at the former API's reference
// pages, and the new contract names its operations otherwise
// (`/reference/posts/posts-create`). Each returns once the redirects are
// rewritten for the new reference, which `main` keeps until then.

/**
 * Tests of scripts/, by their full name as `bun test` reports it: it
 * expects the former API's reference pages (more than 200), which the
 * redirects lead to.
 */
export const parkedTests: readonly string[] = [
  "the docs' redirects send every old address to a page the docs serve, and hide none",
];

/**
 * Diagnostics of `blume validate --strict`, by code and message: the
 * redirects to the former API's reference pages, which the new
 * contract's document no longer has.
 */
export const parkedDiagnostics: readonly {
  readonly code: string;
  readonly message: RegExp;
}[] = [
  {
    code: "BLUME_BROKEN_REDIRECT",
    message: /sends readers to (?:\/fr)?\/reference\//u,
  },
];
