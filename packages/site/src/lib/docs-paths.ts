import { getCollection } from "astro:content";

/** One path per docs page. The introduction has its own route at `/docs`. */
export const getStaticPaths = async () => {
  const entries = await getCollection("docs", (entry) => entry.id !== "index");

  return entries.map((entry) => ({
    params: { slug: entry.id },
    props: { entry },
  }));
};
