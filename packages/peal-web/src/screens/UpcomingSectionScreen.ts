import * as Schema from "effect/Schema";
import { Html } from "effect/ui/html";
import { CollectionHeader } from "#collection/CollectionHeader";
import { t, type MessageKey } from "#lib/i18n";
import { icon } from "#lib/icons";
import { sectionHref } from "#routes";
import { NotificationsPopover } from "#shell/NotificationsPopover";
import { sectionSpecById } from "#shell/sections";
import { buttonVariants } from "#ui/button";
import { Empty } from "#ui/empty";

const UpcomingKindSchema = Schema.Literals(["home", "blogs", "ads", "automations"]);
type UpcomingKind = typeof UpcomingKindSchema.Type;

const descriptionKeyByKind: Readonly<Record<UpcomingKind, MessageKey>> = {
  home: "upcoming.home.description",
  blogs: "upcoming.blogs.description",
  ads: "upcoming.ads.description",
  automations: "upcoming.automations.description",
};

/**
 * Lightweight placeholder screen for sections arriving in upcoming milestones
 * so every navigation destination renders cleanly inside `AppShell` without 404s.
 */
export const UpcomingSectionScreen = Html.component({
  name: "UpcomingSectionScreen",
  restore: false,
  props: Schema.Struct({
    workspace: Schema.String,
    kind: UpcomingKindSchema,
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const spec = sectionSpecById[h.props.kind];
    const title = t(spec.labelKey);

    return h.div.class("flex min-h-0 flex-1 flex-col overflow-hidden").children(
      CollectionHeader(h, {
        title,
        notificationsControl: NotificationsPopover(h, {
          key: "upcoming-notifications",
          props: { workspace: h.props.workspace },
        }),
      }),
      h.div.class("flex min-h-0 flex-1 items-center justify-center p-6").children(
        Empty(h, {
          illustration: h.div
            .class(
              "flex size-10 items-center justify-center rounded-full border-[0.5px] border-hairline bg-surface-subtle",
            )
            .children(icon(h, spec.iconNode, { class: "size-5 text-ink-tertiary" })),
          title,
          description: t(descriptionKeyByKind[h.props.kind]),
          action: h.a
            .attrs({ href: sectionHref(h.props.workspace, "posts") })
            .class(buttonVariants({ variant: "pill", size: "pill", class: "text-ink-primary" }))
            .children(t("upcoming.openPosts")),
        }),
      ),
    );
  },
});
