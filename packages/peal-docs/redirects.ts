// Exact URL redirects for moved or retired docs pages: exact
// `{ from, to, status }` entries, no wildcards.
export interface DocsRedirect {
  readonly from: string;
  readonly to: string;
  readonly status?: 301 | 302 | 307 | 308;
}

// The ad rules' tag was renamed from "Automated Ad Rules" to `adRules`,
// which moved its reference pages.
const adRulesPages = [
  "list",
  "create",
  "list-activity",
  "undo-activity",
  "get",
  "update",
  "remove",
  "activate",
  "pause",
];

export const redirects: DocsRedirect[] = adRulesPages.map((page) => ({
  from: `/reference/automated-ad-rules/ad-rules-${page}`,
  to: `/reference/ad-rules/ad-rules-${page}`,
  status: 301,
}));
