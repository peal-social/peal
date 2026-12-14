import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Folder, Send, Tag } from "lucide";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { SiteStatus } from "peal-domain-blogs/Article/Content";
import { rulesOf, SitePlatform } from "peal-domain-blogs/Article/SiteRules";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import {
  articleBodyWordCount,
  decodeArticleBodyJson,
  EMPTY_ARTICLE_BODY,
  encodeArticleBodyJson,
} from "#editor/body-codec";
import { ComposerDialogShell } from "#editor/ComposerDialogShell";
import { LazyRichEditor } from "#editor/lazy";
import { PlatformLogo } from "#lib/brand-logos";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { sectionHref } from "#routes";
import { BlogsUI } from "#sync/domain";
import { DenialTagSchema, extractDenialTagFromFailure } from "#sync/refusals";
import { Alert } from "#ui/alert";
import { Button, buttonVariants } from "#ui/button";
import { Input } from "#ui/input";
import { Select, SelectItem, SelectPopup, SelectPositioner, SelectTrigger } from "#ui/select";
import { Textarea } from "#ui/textarea";
import { ToastProvider, toastSuccess } from "#ui/toast";
import {
  buildArticleContent,
  decodeBlogDomainFailure,
  formatBlogDomainError,
  localBlogTimeZone,
  makeArticleId,
  parseTermList,
} from "./shared.ts";

export const BlogSiteOptionSchema = Schema.Struct({
  accountId: SocialAccountId,
  platform: SitePlatform,
  label: Schema.String,
});
export type BlogSiteOption = typeof BlogSiteOptionSchema.Type;

const isString = Schema.is(Schema.String);
const isSiteStatus = Schema.is(SiteStatus);
const emptyBodyJson = encodeArticleBodyJson(EMPTY_ARTICLE_BODY);

const NewArticleDialogProps = Schema.Struct({
  open: Schema.Boolean,
  openSeq: Schema.Int,
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  sites: Schema.Array(BlogSiteOptionSchema),
});

const NewArticleDialogModel = Schema.Struct({
  expanded: Schema.Boolean,
  selectedSiteId: Schema.NullOr(SocialAccountId),
  siteSelectOpen: Schema.Boolean,
  title: Schema.String,
  excerpt: Schema.String,
  bodyJson: Schema.String,
  tagsRaw: Schema.String,
  categoriesRaw: Schema.String,
  metaOpen: Schema.Boolean,
  siteStatus: SiteStatus,
  siteStatusSelectOpen: Schema.Boolean,
  submittingMode: Schema.NullOr(Schema.Literals(["draft", "publish"])),
  error: Schema.NullOr(Schema.String),
});

const NewArticleDialogMsg = UiSchema.TaggedEnum({
  ToggledExpand: {},
  ToggledMeta: {},
  SetSiteSelectOpen: { open: Schema.Boolean },
  SelectedSite: { id: SocialAccountId },
  ChangedTitle: { value: Schema.String },
  ChangedExcerpt: { value: Schema.String },
  ChangedBodyJson: { value: Schema.String },
  ChangedTags: { value: Schema.String },
  ChangedCategories: { value: Schema.String },
  SetSiteStatusSelectOpen: { open: Schema.Boolean },
  ChangedSiteStatus: { value: SiteStatus },
  Submitted: { publishNow: Schema.Boolean },
  CreatedDraftForPublish: { articleId: ArticleId },
  Succeeded: { articleId: ArticleId, publishNow: Schema.Boolean },
  Failed: {
    message: Schema.String,
    denial: Schema.NullOr(DenialTagSchema),
  },
  Closed: {},
});

const NewArticleDialogEvents = UiSchema.TaggedEnum({
  Closed: {},
  Created: { articleId: ArticleId },
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

const emptyModel = (sites: ReadonlyArray<BlogSiteOption>): typeof NewArticleDialogModel.Type => ({
  expanded: false,
  selectedSiteId: sites[0]?.accountId ?? null,
  siteSelectOpen: false,
  title: "",
  excerpt: "",
  bodyJson: emptyBodyJson,
  tagsRaw: "",
  categoriesRaw: "",
  metaOpen: false,
  siteStatus: "publish",
  siteStatusSelectOpen: false,
  submittingMode: null,
  error: null,
});

/**
 * Calm modal composer for creating a new long-form blog article on any connected
 * WordPress, WordPress.com, DEV, or Hashnode site. Shares `ComposerDialogShell`
 * and `LazyRichEditor` with `+ New post`.
 */
export const NewArticleDialog = Html.component({
  name: "NewArticleDialog",
  restore: false,
  props: NewArticleDialogProps,
  model: NewArticleDialogModel,
  message: NewArticleDialogMsg,
  events: NewArticleDialogEvents,
}).make({
  init: ({ props }) => emptyModel(props.sites),
  update: {
    ToggledExpand: ($) => $.evolve({ expanded: (expanded) => !expanded }),

    ToggledMeta: ($) => $.evolve({ metaOpen: (open) => !open }),

    SetSiteSelectOpen: ($, { open }) => $.evolve({ siteSelectOpen: open }),

    SelectedSite: ($, { id }) =>
      $.evolve({ selectedSiteId: id, siteSelectOpen: false, error: null }),

    ChangedTitle: ($, { value }) => $.evolve({ title: value, error: null }),

    ChangedExcerpt: ($, { value }) => $.evolve({ excerpt: value, error: null }),

    ChangedBodyJson: ($, { value }) => $.evolve({ bodyJson: value, error: null }),

    ChangedTags: ($, { value }) => $.evolve({ tagsRaw: value, error: null }),

    ChangedCategories: ($, { value }) => $.evolve({ categoriesRaw: value, error: null }),

    SetSiteStatusSelectOpen: ($, { open }) => $.evolve({ siteStatusSelectOpen: open }),

    ChangedSiteStatus: ($, { value }) =>
      $.evolve({ siteStatus: value, siteStatusSelectOpen: false }),

    Submitted: ($, { publishNow }) => {
      if ($.model.submittingMode !== null) {
        return $.model;
      }
      const site =
        $.props.sites.find((item) => item.accountId === $.model.selectedSiteId) ?? $.props.sites[0];
      if (site === undefined) {
        return $.evolve({ error: t("blogs.dialog.noSites") });
      }
      if ($.model.title.trim() === "") {
        return $.evolve({ error: t("blogs.error.rejected") });
      }
      const articleId = ArticleId.make(makeArticleId());
      const content = buildArticleContent({
        title: $.model.title,
        excerpt: $.model.excerpt,
        body: decodeArticleBodyJson($.model.bodyJson),
        tagsRaw: $.model.tagsRaw,
        categoriesRaw: $.model.categoriesRaw,
        siteStatus: $.model.siteStatus,
        platform: site.platform,
      });
      return $.evolve({ submittingMode: publishNow ? "publish" : "draft", error: null }).run(
        Command.match(
          BlogsUI.CreateArticle.make({
            input: {
              articleId,
              workspaceId: $.props.workspaceId,
              socialAccountId: site.accountId,
              content,
            },
          }),
          {
            onSuccess: () =>
              publishNow
                ? NewArticleDialogMsg.CreatedDraftForPublish({ articleId })
                : NewArticleDialogMsg.Succeeded({ articleId, publishNow: false }),
            onFailure: (failure) => {
              const denial = extractDenialTagFromFailure(failure);
              return NewArticleDialogMsg.Failed({
                message: formatBlogDomainError(denial, decodeBlogDomainFailure(failure)),
                denial,
              });
            },
          },
        ),
      );
    },

    CreatedDraftForPublish: ($, { articleId }) =>
      $.run(
        Command.match(
          BlogsUI.ScheduleArticle.make({
            input: {
              articleId,
              when: { _tag: "Now", timeZone: localBlogTimeZone() },
            },
          }),
          {
            onSuccess: () => NewArticleDialogMsg.Succeeded({ articleId, publishNow: true }),
            onFailure: (failure) => {
              const denial = extractDenialTagFromFailure(failure);
              return NewArticleDialogMsg.Failed({
                message: formatBlogDomainError(denial, decodeBlogDomainFailure(failure)),
                denial,
              });
            },
          },
        ),
      ),

    Succeeded: ($, { articleId, publishNow }) =>
      $.set(emptyModel($.props.sites))
        .send(
          ToastProvider,
          toastSuccess(
            `blog-create-${articleId}`,
            publishNow ? t("blogs.toast.published") : t("blogs.toast.created"),
          ),
        )
        .emit(NewArticleDialogEvents.Created({ articleId }))
        .emit(NewArticleDialogEvents.Closed()),

    Failed: ($, { message, denial }) => {
      const next = $.evolve({ submittingMode: null, error: message });
      if (denial === "Unauthorized") {
        return next.send(AuthProvider, AuthMessage.SignOutRequested());
      }
      if (denial === "WorkspaceNotFound") {
        return next.emit(
          NewArticleDialogEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }),
        );
      }
      return next;
    },

    Closed: ($) => $.set(emptyModel($.props.sites)).emit(NewArticleDialogEvents.Closed()),
  },
  view: (h, model) => {
    const selectedSite =
      h.props.sites.find((item) => item.accountId === model.selectedSiteId) ?? h.props.sites[0];
    const rules = selectedSite !== undefined ? rulesOf[selectedSite.platform] : null;
    const busy = model.submittingMode !== null;
    const parsedTags = parseTermList(model.tagsRaw);
    const parsedCategories = parseTermList(model.categoriesRaw);
    const wordCount = articleBodyWordCount(decodeArticleBodyJson(model.bodyJson));
    const supportsCategories = rules !== null && rules.maxCategories > 0;

    const siteItems = h.props.sites.map((site) => ({
      value: site.accountId,
      label: site.label,
    }));

    const siteStatusItems = [
      { value: "publish", label: t("blogs.inspector.siteStatus.publish") },
      { value: "draft", label: t("blogs.inspector.siteStatus.draft") },
      ...(rules?.takesFuture === true
        ? [{ value: "future", label: t("blogs.inspector.siteStatus.future") }]
        : []),
    ];

    let tagsPillLabel = t("blogs.inspector.field.tags");
    if (parsedTags.length === 1) {
      tagsPillLabel = t("blogs.editor.tagOne");
    } else if (parsedTags.length > 1) {
      tagsPillLabel = t("blogs.editor.tagsCount", { count: parsedTags.length });
    }

    let catsPillLabel = t("blogs.inspector.field.categories");
    if (parsedCategories.length === 1) {
      catsPillLabel = t("blogs.editor.categoryOne");
    } else if (parsedCategories.length > 1) {
      catsPillLabel = t("blogs.editor.categoriesCount", { count: parsedCategories.length });
    }

    const wordsLabel =
      wordCount === 1 ? t("composer.wordOne") : t("composer.wordCount", { count: wordCount });

    return ComposerDialogShell(h, {
      key: `new-article-shell-${h.props.openSeq}`,
      props: {
        open: h.props.open,
        openSeq: h.props.openSeq,
        expanded: model.expanded,
        busy,
        kind: "article",
        title: t("blogs.dialog.title"),
      },
      onEmit: {
        RequestedClose: () => NewArticleDialogMsg.Closed(),
        ToggledExpand: () => NewArticleDialogMsg.ToggledExpand(),
      },
      slots: {
        body:
          h.props.sites.length === 0
            ? h.div
                .key("new-article-no-sites")
                .class("flex flex-col items-start gap-3 py-6")
                .children(
                  h.p.class("m-0 text-sm text-ink-secondary").children(t("blogs.dialog.noSites")),
                  h.p
                    .class("m-0 text-xs text-ink-tertiary")
                    .children(t("blogs.empty.noSitesDescription")),
                  h.a
                    .attr("href", sectionHref(h.props.workspace, "channels"))
                    .class(buttonVariants({ variant: "default", size: "pill" }))
                    .children(t("blogs.empty.connectSite")),
                )
            : h.div
                .key("new-article-canvas")
                .class("flex flex-1 flex-col gap-1.5")
                .children(
                  model.error !== null &&
                    Alert(h, { variant: "danger" })
                      .key("new-article-error")
                      .class("mb-2")
                      .children(model.error),

                  // Borderless large title input
                  h.div.class("flex items-center gap-2").children(
                    Input(h, {
                      props: { value: model.title, disabled: busy },
                      onUpdate: ({ value }) => NewArticleDialogMsg.ChangedTitle({ value }),
                      class:
                        "h-auto flex-1 border-0 bg-transparent px-0 py-0.5 text-[18px] font-semibold " +
                        "leading-[28px] tracking-tight text-ink-primary shadow-none " +
                        "placeholder:text-ink-tertiary focus-visible:border-0 focus-visible:outline-none",
                    }).attrs({
                      id: "new-article-title",
                      name: "title",
                      placeholder: t("blogs.inspector.field.titlePlaceholder"),
                      "aria-label": t("blogs.inspector.field.title"),
                      autofocus: "",
                    }),
                    rules !== null &&
                      model.title.length > Math.floor(rules.maxTitleLength * 0.75) &&
                      h.span
                        .key("new-article-title-count")
                        .class(
                          cn(
                            "shrink-0 text-[11px] tabular-nums",
                            model.title.length > rules.maxTitleLength
                              ? "text-danger-text"
                              : "text-ink-tertiary",
                          ),
                        )
                        .children(`${model.title.length}/${rules.maxTitleLength}`),
                  ),

                  // Subtle borderless excerpt
                  Input(h, {
                    props: { value: model.excerpt, disabled: busy },
                    onUpdate: ({ value }) => NewArticleDialogMsg.ChangedExcerpt({ value }),
                    class:
                      "h-auto border-0 bg-transparent px-0 py-0.5 text-[13px] leading-[20px] " +
                      "text-ink-secondary shadow-none placeholder:text-ink-tertiary/80 " +
                      "focus-visible:border-0 focus-visible:outline-none",
                  }).attrs({
                    id: "new-article-excerpt",
                    name: "excerpt",
                    placeholder: t("blogs.editor.excerptPlaceholder"),
                    "aria-label": t("blogs.inspector.field.excerpt"),
                  }),

                  // Rich TipTap ProseMirror body canvas
                  LazyRichEditor(h, {
                    key: `new-article-rich-editor-${h.props.openSeq}`,
                    props: {
                      inputId: "new-article-body",
                      mode: "rich",
                      variant: "borderless",
                      label: t("blogs.inspector.field.body"),
                      value: model.bodyJson,
                      placeholder: t("blogs.editor.placeholder"),
                      disabled: busy,
                      invalid: false,
                      minHeightClass: model.expanded ? "min-h-[380px]" : "min-h-[160px]",
                    },
                    onEmit: {
                      Changed: ({ value }) => NewArticleDialogMsg.ChangedBodyJson({ value }),
                      Submitted: () => NewArticleDialogMsg.Submitted({ publishNow: false }),
                    },
                    fallback: () =>
                      Textarea(h, {
                        variant: "embedded",
                        value: "",
                        rows: 6,
                        placeholder: t("blogs.editor.placeholder"),
                        label: t("blogs.inspector.field.body"),
                        class:
                          "min-h-[160px] border-0 bg-transparent px-0 text-[15px] leading-[24px]",
                        onUpdate: ({ value }) => NewArticleDialogMsg.ChangedBodyJson({ value }),
                      }).attrs({ id: "new-article-body", name: "body" }),
                  }),

                  // Optional compact inline Tags / Categories drawer when toggled via pills
                  model.metaOpen &&
                    h.div
                      .key("new-article-meta-row")
                      .class(
                        "mt-2 grid grid-cols-1 gap-2 rounded-[10px] border-[0.5px] border-hairline " +
                          "bg-canvas/60 p-2.5 tablet:grid-cols-2",
                      )
                      .children(
                        h.div.class("flex flex-col gap-1").children(
                          h.div
                            .class("flex items-center justify-between text-[11px]")
                            .children(
                              h.label
                                .attr("for", "new-article-tags")
                                .class("font-medium text-ink-secondary")
                                .children(t("blogs.inspector.field.tags")),
                              rules !== null &&
                                h.span
                                  .class(
                                    cn(
                                      "tabular-nums",
                                      parsedTags.length > rules.maxTags
                                        ? "text-danger-text"
                                        : "text-ink-tertiary",
                                    ),
                                  )
                                  .children(`${parsedTags.length}/${rules.maxTags}`),
                            ),
                          Input(h, {
                            props: { value: model.tagsRaw, disabled: busy },
                            onUpdate: ({ value }) => NewArticleDialogMsg.ChangedTags({ value }),
                            class: "h-7 text-xs",
                          }).attrs({
                            id: "new-article-tags",
                            name: "tags",
                            placeholder: t("blogs.inspector.field.tagsPlaceholder"),
                            "aria-label": t("blogs.inspector.field.tags"),
                          }),
                        ),
                        supportsCategories &&
                          h.div
                            .key("new-article-cats")
                            .class("flex flex-col gap-1")
                            .children(
                              h.div
                                .class("flex items-center justify-between text-[11px]")
                                .children(
                                  h.label
                                    .attr("for", "new-article-categories")
                                    .class("font-medium text-ink-secondary")
                                    .children(t("blogs.inspector.field.categories")),
                                  h.span
                                    .class(
                                      cn(
                                        "tabular-nums",
                                        parsedCategories.length > rules.maxCategories
                                          ? "text-danger-text"
                                          : "text-ink-tertiary",
                                      ),
                                    )
                                    .children(`${parsedCategories.length}/${rules.maxCategories}`),
                                ),
                              Input(h, {
                                props: { value: model.categoriesRaw, disabled: busy },
                                onUpdate: ({ value }) =>
                                  NewArticleDialogMsg.ChangedCategories({ value }),
                                class: "h-7 text-xs",
                              }).attrs({
                                id: "new-article-categories",
                                name: "categories",
                                placeholder: t("blogs.inspector.field.categoriesPlaceholder"),
                                "aria-label": t("blogs.inspector.field.categories"),
                              }),
                            ),
                      ),
                ),

        properties:
          h.props.sites.length === 0
            ? undefined
            : h.div.class("flex flex-wrap items-center gap-1.5").children(
                Select(h, {
                  key: "new-article-site-select",
                  props: {
                    open: model.siteSelectOpen,
                    value: selectedSite?.accountId ?? "",
                    side: "top",
                    align: "start",
                    sideOffset: 4,
                    items: siteItems,
                  },
                  onEmit: {
                    RequestedOpen: () => NewArticleDialogMsg.SetSiteSelectOpen({ open: true }),
                    RequestedClose: () => NewArticleDialogMsg.SetSiteSelectOpen({ open: false }),
                    Picked: ({ value }) =>
                      isString(value)
                        ? NewArticleDialogMsg.SelectedSite({
                            id: SocialAccountId.make(value),
                          })
                        : undefined,
                    Settled: () => undefined,
                  },
                  view: (select) =>
                    h.div.class("inline-flex").children(
                      SelectTrigger(h, select, {
                        variant: "field",
                        size: "xs",
                        label: t("blogs.inspector.field.site"),
                        class:
                          "h-7 rounded-full border-0 bg-surface-control px-2.5 text-xs " +
                          "shadow-pill-ring hover:bg-surface-active",
                        leading:
                          selectedSite !== undefined
                            ? PlatformLogo(h, selectedSite.platform, { class: "size-3 shrink-0" })
                            : undefined,
                      }),
                      select.mounted &&
                        SelectPositioner(h, select).children(
                          SelectPopup(h, select, {
                            label: t("blogs.inspector.field.site"),
                          }).children(
                            ...h.props.sites.map((site) =>
                              SelectItem(h, select, {
                                value: site.accountId,
                                label: site.label,
                                leading: PlatformLogo(h, site.platform, {
                                  class: "size-3.5 shrink-0",
                                }),
                              }),
                            ),
                          ),
                        ),
                    ),
                }),

                Select(h, {
                  key: "new-article-status-select",
                  props: {
                    open: model.siteStatusSelectOpen,
                    value: model.siteStatus,
                    side: "top",
                    align: "start",
                    sideOffset: 4,
                    items: siteStatusItems,
                  },
                  onEmit: {
                    RequestedOpen: () =>
                      NewArticleDialogMsg.SetSiteStatusSelectOpen({ open: true }),
                    RequestedClose: () =>
                      NewArticleDialogMsg.SetSiteStatusSelectOpen({ open: false }),
                    Picked: ({ value }) =>
                      isSiteStatus(value)
                        ? NewArticleDialogMsg.ChangedSiteStatus({ value })
                        : undefined,
                    Settled: () => undefined,
                  },
                  view: (select) =>
                    h.div.class("inline-flex").children(
                      SelectTrigger(h, select, {
                        variant: "field",
                        size: "xs",
                        label: t("blogs.inspector.field.siteStatus"),
                        class:
                          "h-7 rounded-full border-0 bg-surface-control px-2.5 text-xs " +
                          "shadow-pill-ring hover:bg-surface-active",
                      }),
                      select.mounted &&
                        SelectPositioner(h, select).children(
                          SelectPopup(h, select, {
                            label: t("blogs.inspector.field.siteStatus"),
                          }).children(
                            ...siteStatusItems.map((item) =>
                              SelectItem(h, select, {
                                value: item.value,
                                label: item.label,
                              }),
                            ),
                          ),
                        ),
                    ),
                }),

                Button(h, {
                  variant: model.metaOpen || parsedTags.length > 0 ? "pill-active" : "pill",
                  size: "pill",
                  onPress: NewArticleDialogMsg.ToggledMeta(),
                })
                  .attr("aria-expanded", model.metaOpen ? "true" : "false")
                  .children(icon(h, Tag, { class: "size-3 text-ink-tertiary" }), tagsPillLabel),

                supportsCategories &&
                  Button(h, {
                    variant: model.metaOpen || parsedCategories.length > 0 ? "pill-active" : "pill",
                    size: "pill",
                    onPress: NewArticleDialogMsg.ToggledMeta(),
                  })
                    .key("new-article-cats-pill")
                    .attr("aria-expanded", model.metaOpen ? "true" : "false")
                    .children(
                      icon(h, Folder, { class: "size-3 text-ink-tertiary" }),
                      catsPillLabel,
                    ),
              ),

        footerLeft: h.span.class("text-[11px] text-ink-tertiary tabular-nums").children(wordsLabel),

        footerActions:
          h.props.sites.length === 0
            ? Button(h, {
                variant: "pill-ghost",
                size: "pill",
                onPress: NewArticleDialogMsg.Closed(),
              }).children(t("common.close"))
            : h.div.class("flex items-center gap-1.5").children(
                Button(h, {
                  variant: "pill-ghost",
                  size: "pill",
                  loading: model.submittingMode === "draft",
                  props: { disabled: busy },
                  onPress: NewArticleDialogMsg.Submitted({ publishNow: false }),
                }).children(t("blogs.dialog.createDraft")),
                Button(h, {
                  variant: "default",
                  size: "pill",
                  loading: model.submittingMode === "publish",
                  props: { disabled: busy },
                  onPress: NewArticleDialogMsg.Submitted({ publishNow: true }),
                }).children(icon(h, Send, { class: "size-3" }), t("blogs.dialog.createAndPublish")),
              ),
      },
    });
  },
});
