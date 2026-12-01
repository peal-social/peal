// Where a blog's pages are, under /<workspace>: the website's articles,
// and each article in its website's blog. A website is a social account
// of the workspace, on a site platform.

/** A website's blog: its articles. */
export const blogPathOf = (site: string): string => `/blogs/${site}`;

/** An article, in its website's blog. */
export const articlePathOf = ({
  id,
  socialAccountId,
}: {
  readonly id: string;
  readonly socialAccountId: string;
}): string => `${blogPathOf(socialAccountId)}/${id}`;
