import { useTranslations } from "next-intl";
import type { Origin } from "peal-domain-publishing/Post/Origin";

import type { Post } from "#posts/shapes.ts";

// The catalogues' name for how an origin reached Peal.
const viaOf = (origin: Origin): "web" | "apiKey" | "application" => {
  if (origin._tag === "Web") {
    return "web";
  }

  return origin._tag === "ApiKey" ? "apiKey" : "application";
};

// What the catalogues need to tell an origin: through what, and whether
// the reader is the member behind it. The model keeps a key's or an
// application's id, never its name, so neither is named.
const told = (
  origin: Origin,
  memberId: string | null,
  viewerId: string | null
) => ({
  name: "",
  named: "no",
  via: viaOf(origin),
  who: memberId !== null && memberId === viewerId ? "you" : "other",
});

/**
 * How a post came to be, in a line or two: created in the web app, with an
 * API key or by an application, and scheduled likewise (the publishing
 * model's `createdVia`, `scheduledBy` and `scheduledVia`). Nothing for a
 * post with none known. It names the reader when they are the member
 * behind it, and nobody else: the page holds no list of members.
 */
export const PostOrigins = ({
  post,
  viewerId,
}: {
  readonly post: Pick<Post, "authorId" | "origin">;
  /** The signed-in user, when the page knows them. */
  readonly viewerId: string | null;
}) => {
  const t = useTranslations("Posts.Origin");
  const { createdVia, scheduledBy, scheduledVia } = post.origin;

  if (createdVia === null && scheduledVia === null) {
    return null;
  }

  return (
    <div className="text-muted-foreground flex flex-col gap-1 text-xs">
      {createdVia === null ? null : (
        <p>{t("created", told(createdVia, post.authorId, viewerId))}</p>
      )}
      {scheduledVia === null ? null : (
        <p>{t("scheduled", told(scheduledVia, scheduledBy, viewerId))}</p>
      )}
    </div>
  );
};
