import { type DocsStaticEnv, handleDocsStatic } from "./DocsWorker.ts";

export default {
  fetch: (request: Request, env: DocsStaticEnv): Promise<Response> =>
    handleDocsStatic(request, env),
};
