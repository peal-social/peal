/**
 * Whether a request's path is written in a way Peal refuses before it routes
 * it: with an encoded slash or backslash (`%2F`, `%5C`, in any case), a
 * backslash, a semicolon, or a dot segment, raw or encoded (`.`, `..`,
 * `%2e%2e`, `.%2E`). The server answers such a path 400.
 *
 * The proxy in front of Peal decodes a path and resolves its dot segments
 * before it picks the rule that guards it, then forwards the path as sent,
 * while the server's router keeps `%2F` inside a segment: the two would read
 * one path as two different ones. No route of Peal takes a slash, a
 * backslash, a semicolon or a lone dot in a path parameter, so refusing them
 * costs nothing. Only the path counts: its query may hold anything.
 */
export const isRefusedPath = (url: string): boolean => {
  const [path = url] = url.split(/[?#]/u, 1);
  return (
    /%2f|%5c|\\|;/iu.test(path) ||
    path.split("/").some((segment) => /^(?:\.|%2e){1,2}$/iu.test(segment))
  );
};
