// Exact URL redirects for moved or retired docs pages.
// Currently empty; add exact `{ from, to, status }` entries (no wildcards)
// once public routes need backwards-compatible forwarding.
export interface DocsRedirect {
  readonly from: string;
  readonly to: string;
  readonly status?: 301 | 302 | 307 | 308;
}

export const redirects: DocsRedirect[] = [];
