export const isHostOrSubdomain = (url: URL, domain: string): boolean =>
  url.hostname === domain || url.hostname.endsWith(`.${domain}`);

export const matchesRoute = (
  url: URL,
  { host, pathFragment }: { readonly host: string; readonly pathFragment: string },
): boolean => url.hostname === host && url.pathname.includes(pathFragment);

export const matchesRoutePrefix = (
  url: URL,
  { host, pathPrefix }: { readonly host: string; readonly pathPrefix: string },
): boolean => url.hostname === host && url.pathname.startsWith(pathPrefix);
