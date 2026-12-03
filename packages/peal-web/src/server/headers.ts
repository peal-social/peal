// Security headers sent on every response (DESIGN.md / AGENTS.md).

const contentSecurityPolicy = [
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join("; ");

export const hstsValue = "max-age=63072000; includeSubDomains";

export const baseSecurityHeaders: readonly (readonly [string, string])[] = [
  ["Content-Security-Policy", contentSecurityPolicy],
  ["Permissions-Policy", "camera=(), microphone=(), geolocation=()"],
  ["Referrer-Policy", "strict-origin-when-cross-origin"],
  ["X-Content-Type-Options", "nosniff"],
  ["X-Frame-Options", "DENY"],
  ["X-Robots-Tag", "noindex, nofollow"],
];

// A connect link's page holds the link's token in its address, and the
// confirmation page holds the token an address's confirmation posts.
export const hostedLinkHeaders: readonly (readonly [string, string])[] = [
  ["Cache-Control", "no-store"],
  ["Referrer-Policy", "no-referrer"],
  ["X-Robots-Tag", "noindex, nofollow"],
];

const hostedLinkPaths: ReadonlySet<string> = new Set([
  "/connect/link",
  "/en/connect/link",
  "/fr/connect/link",
  "/verify-email",
  "/en/verify-email",
  "/fr/verify-email",
  "/confirm-email",
  "/en/confirm-email",
  "/fr/confirm-email",
]);

export const isHostedLinkPath = (pathname: string): boolean => hostedLinkPaths.has(pathname);

export const securityHeadersFor = (pathname: string, production: boolean): Headers => {
  const headers = new Headers();

  for (const [key, value] of baseSecurityHeaders) {
    headers.set(key, value);
  }

  if (production) {
    headers.set("Strict-Transport-Security", hstsValue);
  }

  if (isHostedLinkPath(pathname)) {
    for (const [key, value] of hostedLinkHeaders) {
      headers.set(key, value);
    }
  }

  return headers;
};

export const applySecurityHeaders = (
  response: Response,
  pathname: string,
  production: boolean,
): Response => {
  const headers = new Headers(response.headers);
  const security = securityHeadersFor(pathname, production);

  for (const [key, value] of security.entries()) {
    // Preserve route-specific CSP (e.g. studio-assets SVG sandbox) or Cache-Control.
    if (key === "content-security-policy" && headers.has(key)) {
      continue;
    }

    headers.set(key, value);
  }

  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
};
