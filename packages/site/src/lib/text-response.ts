export const markdownResponse = (content: string): Response =>
  new Response(content, {
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
  });

export const plainTextResponse = (content: string): Response =>
  new Response(content, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
