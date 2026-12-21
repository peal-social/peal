export const isHostOrSubdomain = (url: URL, domain: string): boolean =>
  url.hostname === domain || url.hostname.endsWith(`.${domain}`);

export const matchesRoute = (url: URL, host: string, pathFragment: string): boolean =>
  url.hostname === host && url.pathname.includes(pathFragment);

export const matchesRoutePrefix = (url: URL, host: string, pathPrefix: string): boolean =>
  url.hostname === host && url.pathname.startsWith(pathPrefix);
