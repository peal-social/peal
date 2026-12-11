/**
 * A post's short code, as the list's identifier column and the post page's
 * heading show it: "POST-" and the last four characters of its id.
 */
export const shortPostCode = (postId: string): string => {
  const tail = postId
    .replace(/^post_/u, "")
    .slice(-4)
    .toUpperCase();

  return `POST-${tail || postId.slice(0, 4).toUpperCase()}`;
};
