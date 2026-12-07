import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import { type McpPath, mcpPath, mcpPaths } from "./Auth/OAuth.ts";

const publicPath = mcpPaths[1];

/** The MCP endpoint path the client originally addressed (`/api/mcp` or `/mcp`), preserved across internal path rewriting. */
export const McpResourcePath = Context.Reference<McpPath>("Peal/Mcp/ResourcePath", {
  defaultValue: () => mcpPath,
});

/**
 * The MCP endpoint's public address, `/api/mcp`, answered by the one MCP
 * server at `/mcp`: a request to it is routed as one to `/mcp`, its query
 * kept, so both addresses share the server's sessions. The guards that
 * judge MCP requests (`McpOriginGuard`, `ProtocolRateLimit`) read either
 * path (`isMcpPath`), and each address is its own OAuth resource
 * (`mcpResourcesOf`).
 */
export const McpPublicAddress = HttpRouter.middleware(
  (httpEffect) =>
    Effect.flatMap(HttpServerRequest, (request) => {
      const url = request.url;
      const atPublic =
        url === publicPath || url.startsWith(`${publicPath}/`) || url.startsWith(`${publicPath}?`);
      return atPublic
        ? httpEffect.pipe(
            Effect.provideService(McpResourcePath, publicPath),
            Effect.provideService(
              HttpServerRequest,
              request.modify({ url: `${mcpPath}${url.slice(publicPath.length)}` }),
            ),
          )
        : httpEffect;
    }),
  { global: true },
);
