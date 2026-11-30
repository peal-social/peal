// The docs' checks parked during the migration to Alchemy (the root
// AGENTS.md): the docs describe the former API, and the new contract has
// five operations so far. Each returns once the docs are rewritten for the
// contexts ported to the new server, which `main` keeps until then.

/**
 * Tests of scripts/, by their full name as `bun test` reports it: they
 * expect the former API's reference pages and its links to the docs.
 */
export const parkedTests: readonly string[] = [
  "the docs' redirects send every old address to a page the docs serve, and hide none",
  "the reference's links to the docs each name a page the docs serve",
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
