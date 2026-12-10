import type { APIRoute } from "astro";

import { markdownPostResponse } from "../markdown-route.ts";

export const GET: APIRoute = async ({ params }) =>
  await markdownPostResponse(params["slug"], "en", import.meta.env.BASE_URL);
