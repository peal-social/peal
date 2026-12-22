import type { APIRoute } from "astro";

import type { ApiReferenceEndpoint } from "../../../../lib/api-reference.ts";
import { listApiEndpoints } from "../../../../lib/api-reference.ts";
import { renderEndpointPage } from "../../../../lib/docs-markdown.ts";
import { markdownResponse } from "../../../../lib/text-response.ts";

interface EndpointProps {
  readonly endpoint: ApiReferenceEndpoint;
}

export const getStaticPaths = () =>
  listApiEndpoints().map((endpoint) => ({
    params: { group: endpoint.groupSlug, method: endpoint.slug },
    props: { endpoint },
  }));

export const GET: APIRoute<EndpointProps> = ({ props }) =>
  markdownResponse(renderEndpointPage(props.endpoint));
