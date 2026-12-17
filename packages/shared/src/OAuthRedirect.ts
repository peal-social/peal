/**
 * Canonical OAuth 2.1 redirect URI validation shared across `@peal/server` and `@peal/app`:
 * requires `https:` (any non-empty host) or loopback `http:` (`localhost`, `127.0.0.1`, `[::1]`),
 * and rejects embedded credentials (`username`/`password`) and URL fragments (`#hash`).
 */
export const isValidOAuthRedirectUri = (rawUri: string): boolean => {
  let parsed: URL;

  try {
    parsed = new URL(rawUri);
  } catch {
    return false;
  }

  if (parsed.username.length > 0 || parsed.password.length > 0 || parsed.hash.length > 0) {
    return false;
  }

  const normalizedHost = parsed.hostname.toLowerCase().replace(/\.+$/u, "");

  if (parsed.protocol === "https:") {
    return normalizedHost.length > 0;
  }

  if (parsed.protocol === "http:") {
    return (
      normalizedHost === "localhost" || normalizedHost === "127.0.0.1" || normalizedHost === "[::1]"
    );
  }

  return false;
};
