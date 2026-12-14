import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Send, X } from "lucide";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { SiteStatus } from "peal-domain-blogs/Article/Content";
import { rulesOf, SitePlatform } from "peal-domain-blogs/Article/SiteRules";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { PlatformLogo } from "#lib/brand-logos";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { sectionHref } from "#routes";
import { BlogsUI } from "#sync/domain";
import { DenialTagSchema, extractDenialTagFromFailure } from "#sync/refusals";
import { Alert } from "#ui/alert";
import { Button, buttonVariants } from "#ui/button";
import {
  Dialog,
  DialogBackdrop,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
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
} from "./shared.ts";

export const BlogSiteOptionSchema = Schema.Struct({
  accountId: SocialAccountId,
  platform: SitePlatform,
  label: Schema.String,
});
export type BlogSiteOption = typeof BlogSiteOptionSchema.Type;

const isString = Schema.is(Schema.String);
const isSiteStatus = Schema.is(SiteStatus);

const NewArticleDialogProps = Schema.Struct({
  open: Schema.Boolean,
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  sites: Schema.Array(BlogSiteOptionSchema),
});

const NewArticleDialogModel = Schema.Struct({
  selectedSiteId: Schema.NullOr(SocialAccountId),
  siteSelectOpen: Schema.Boolean,
  title: Schema.String,
  excerpt: Schema.String,
  bodyMarkdown: Schema.String,
  tagsRaw: Schema.String,
  categoriesRaw: Schema.String,
  siteStatus: SiteStatus,
  siteStatusSelectOpen: Schema.Boolean,
  submittingMode: Schema.NullOr(Schema.Literals(["draft", "publish"])),
  error: Schema.NullOr(Schema.String),
});

const NewArticleDialogMsg = UiSchema.TaggedEnum({
  SetSiteSelectOpen: { open: Schema.Boolean },
  SelectedSite: { id: SocialAccountId },
  ChangedTitle: { value: Schema.String },
  ChangedExcerpt: { value: Schema.String },
  ChangedBody: { value: Schema.String },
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

/**
 * Focused modal dialog for creating a new long-form blog article on any connected
 * WordPress, WordPress.com, DEV, or Hashnode site.
 */
export const NewArticleDialog = Html.component({
  name: "NewArticleDialog",
  restore: false,
  props: NewArticleDialogProps,
  model: NewArticleDialogModel,
  message: NewArticleDialogMsg,
  events: NewArticleDialogEvents,
}).make({
  init: () => ({
    selectedSiteId: null,
    siteSelectOpen: false,
    title: "",
    excerpt: "",
    bodyMarkdown: "",
    tagsRaw: "",
    categoriesRaw: "",
    siteStatus: "publish" as const,
    siteStatusSelectOpen: false,
    submittingMode: null,
    error: null,
  }),
  update: {
    SetSiteSelectOpen: ($, { open }) => $.evolve({ siteSelectOpen: open }),

    SelectedSite: ($, { id }) =>
      $.evolve({ selectedSiteId: id, siteSelectOpen: false, error: null }),

    ChangedTitle: ($, { value }) => $.evolve({ title: value, error: null }),

    ChangedExcerpt: ($, { value }) => $.evolve({ excerpt: value, error: null }),

    ChangedBody: ($, { value }) => $.evolve({ bodyMarkdown: value, error: null }),

    ChangedTags: ($, { value }) => $.evolve({ tagsRaw: value, error: null }),

    ChangedCategories: ($, { value }) => $.evolve({ categoriesRaw: value, error: null }),

    SetSiteStatusSelectOpen: ($, { open }) => $.evolve({ siteStatusSelectOpen: open }),

    ChangedSiteStatus: ($, { value }) =>
      $.evolve({ siteStatus: value, siteStatusSelectOpen: false, error: null }),

    Closed: ($) =>
      $.evolve({
        siteSelectOpen: false,
        siteStatusSelectOpen: false,
        error: null,
      }).emit(NewArticleDialogEvents.Closed()),

    Submitted: ($, { publishNow }) => {
      if ($.model.submittingMode !== null) {
        return $.model;
      }
      const chosen =
        $.props.sites.find((s) => s.accountId === $.model.selectedSiteId) ?? $.props.sites[0];
      if (chosen === undefined) {
        return $.evolve({ error: t("blogs.dialog.noSites") });
      }
      const articleId = ArticleId.make(makeArticleId());
      const content = buildArticleContent({
        title: $.model.title,
        excerpt: $.model.excerpt,
        bodyMarkdown: $.model.bodyMarkdown,
        tagsRaw: $.model.tagsRaw,
        categoriesRaw: $.model.categoriesRaw,
        siteStatus: $.model.siteStatus,
        platform: chosen.platform,
      });

      const createCmd = BlogsUI.CreateArticle.make({
        input: {
          articleId,
          workspaceId: $.props.workspaceId,
          socialAccountId: chosen.accountId,
          content,
        },
      });

      return $.evolve({ submittingMode: publishNow ? "publish" : "draft", error: null }).run(
        Command.match(createCmd, {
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
        }),
      );
    },

    CreatedDraftForPublish: ($, { articleId }) =>
      $.run(
        Command.match(
          BlogsUI.ScheduleArticle.make({
            input: { articleId, when: { _tag: "Now", timeZone: localBlogTimeZone() } },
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
      $.evolve({
        title: "",
        excerpt: "",
        bodyMarkdown: "",
        tagsRaw: "",
        categoriesRaw: "",
        siteStatus: "publish" as const,
        submittingMode: null,
        error: null,
      })
        .emit(NewArticleDialogEvents.Created({ articleId }))
        .send(
          ToastProvider,
          toastSuccess(
            `blog-created-${articleId}`,
            publishNow ? t("blogs.toast.published") : t("blogs.toast.created"),
          ),
        ),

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
  },
  view: (h, model) => {
    const activeSite =
      h.props.sites.find((s) => s.accountId === model.selectedSiteId) ?? h.props.sites[0];
    const rules = activeSite === undefined ? null : rulesOf[activeSite.platform];
    const busy = model.submittingMode !== null;

    const siteStatusItems = [
      { value: "publish", label: t("blogs.inspector.siteStatus.publish") },
      { value: "draft", label: t("blogs.inspector.siteStatus.draft") },
      ...(rules?.takesFuture === true
        ? [{ value: "future", label: t("blogs.inspector.siteStatus.future") }]
        : []),
    ];

    return Dialog(h, {
      key: "new-article-dialog",
      props: { open: h.props.open },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => NewArticleDialogMsg.Closed(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        DialogPortal(h, dialog)?.children(
          DialogBackdrop(h, dialog),
          DialogViewport(h, dialog).children(
            DialogPopup(h, dialog, { class: "max-w-[580px] p-0" }).children(
              h.div
                .class(
                  "flex items-center justify-between gap-2 border-b-[0.5px] border-hairline px-5 py-3.5",
                )
                .children(
                  DialogTitle(h, dialog, { class: "text-sm" }).children(t("blogs.dialog.title")),
                  Button(h, {
                    variant: "ghost",
                    size: "icon-xs",
                    onPress: NewArticleDialogMsg.Closed(),
                  })
                    .attr("aria-label", t("common.close"))
                    .children(icon(h, X, { class: "size-3.5" })),
                ),

              h.div.class("flex max-h-[76dvh] flex-col gap-3.5 overflow-y-auto p-5").children(
                model.error !== null &&
                  Alert(h, { variant: "danger" }).key("new-article-err").children(model.error),

                activeSite === undefined
                  ? h.div
                      .key("no-sites-box")
                      .class(
                        "flex flex-col items-start gap-2.5 rounded-control border-[0.5px] border-hairline bg-canvas p-4",
                      )
                      .children(
                        h.p
                          .class("m-0 text-xs font-medium text-ink-primary")
                          .children(t("blogs.empty.noSitesTitle")),
                        h.p
                          .class("m-0 text-xs text-ink-tertiary")
                          .children(t("blogs.empty.noSitesDescription")),
                        h.a
                          .attrs({ href: sectionHref(h.props.workspace, "channels") })
                          .class(buttonVariants({ variant: "pill", size: "pill" }))
                          .children(t("blogs.empty.connectSite")),
                      )
                  : h.div
                      .key("new-article-fields")
                      .class("flex flex-col gap-3")
                      .children(
                        h.div.class("grid grid-cols-1 gap-3 tablet:grid-cols-2").children(
                          h.div.class("flex flex-col gap-1").children(
                            h.span
                              .class("text-[11px] font-medium text-ink-secondary")
                              .children(t("blogs.inspector.field.site")),
                            Select(h, {
                              key: "new-article-site-select",
                              props: {
                                open: model.siteSelectOpen,
                                value: activeSite.accountId,
                                side: "bottom",
                                align: "start",
                                sideOffset: 4,
                                items: h.props.sites.map((site) => ({
                                  value: site.accountId,
                                  label: site.label,
                                })),
                              },
                              onEmit: {
                                RequestedOpen: () =>
                                  NewArticleDialogMsg.SetSiteSelectOpen({ open: true }),
                                RequestedClose: () =>
                                  NewArticleDialogMsg.SetSiteSelectOpen({ open: false }),
                                Picked: ({ value }) =>
                                  isString(value)
                                    ? NewArticleDialogMsg.SelectedSite({
                                        id: SocialAccountId.make(value),
                                      })
                                    : undefined,
                                Settled: () => undefined,
                              },
                              view: (select) =>
                                h.div.class("inline-flex w-full").children(
                                  SelectTrigger(h, select, {
                                    variant: "field",
                                    size: "sm",
                                    label: t("blogs.inspector.field.site"),
                                    leading: PlatformLogo(h, activeSite.platform, {
                                      class: "size-3.5 shrink-0",
                                    }),
                                    class: "w-full justify-between",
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
                          ),
                          h.div.class("flex flex-col gap-1").children(
                            h.span
                              .class("text-[11px] font-medium text-ink-secondary")
                              .children(t("blogs.inspector.field.siteStatus")),
                            Select(h, {
                              key: "new-article-status-select",
                              props: {
                                open: model.siteStatusSelectOpen,
                                value: model.siteStatus,
                                side: "bottom",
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
                                h.div.class("inline-flex w-full").children(
                                  SelectTrigger(h, select, {
                                    variant: "field",
                                    size: "sm",
                                    label: t("blogs.inspector.field.siteStatus"),
                                    class: "w-full justify-between",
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
                          ),
                        ),

                        h.div.class("flex flex-col gap-1").children(
                          h.label
                            .attr("for", "new-article-title")
                            .class("text-[11px] font-medium text-ink-secondary")
                            .children(t("blogs.inspector.field.title")),
                          Input(h, {
                            props: { value: model.title },
                            onUpdate: ({ value }) => NewArticleDialogMsg.ChangedTitle({ value }),
                          }).attrs({
                            id: "new-article-title",
                            name: "title",
                            placeholder: t("blogs.inspector.field.titlePlaceholder"),
                            "aria-label": t("blogs.inspector.field.title"),
                          }),
                        ),

                        h.div.class("flex flex-col gap-1").children(
                          h.label
                            .attr("for", "new-article-excerpt")
                            .class("text-[11px] font-medium text-ink-secondary")
                            .children(t("blogs.inspector.field.excerpt")),
                          Textarea(h, {
                            value: model.excerpt,
                            rows: 2,
                            placeholder: t("blogs.inspector.field.excerptPlaceholder"),
                            label: t("blogs.inspector.field.excerpt"),
                            onUpdate: ({ value }) => NewArticleDialogMsg.ChangedExcerpt({ value }),
                          }).attrs({ id: "new-article-excerpt", name: "excerpt" }),
                        ),

                        h.div.class("flex flex-col gap-1").children(
                          h.label
                            .attr("for", "new-article-body")
                            .class("text-[11px] font-medium text-ink-secondary")
                            .children(t("blogs.inspector.field.body")),
                          Textarea(h, {
                            value: model.bodyMarkdown,
                            rows: 7,
                            placeholder: t("blogs.inspector.field.bodyPlaceholder"),
                            label: t("blogs.inspector.field.body"),
                            class: "font-mono text-xs leading-relaxed",
                            onUpdate: ({ value }) => NewArticleDialogMsg.ChangedBody({ value }),
                          }).attrs({ id: "new-article-body", name: "body" }),
                        ),

                        h.div.class("grid grid-cols-1 gap-3 tablet:grid-cols-2").children(
                          h.div.class("flex flex-col gap-1").children(
                            h.label
                              .attr("for", "new-article-tags")
                              .class("text-[11px] font-medium text-ink-secondary")
                              .children(t("blogs.inspector.field.tags")),
                            Input(h, {
                              props: { value: model.tagsRaw },
                              onUpdate: ({ value }) => NewArticleDialogMsg.ChangedTags({ value }),
                            }).attrs({
                              id: "new-article-tags",
                              name: "tags",
                              placeholder: t("blogs.inspector.field.tagsPlaceholder"),
                              "aria-label": t("blogs.inspector.field.tags"),
                            }),
                          ),
                          rules !== null &&
                            rules.maxCategories > 0 &&
                            h.div
                              .key("new-article-cats")
                              .class("flex flex-col gap-1")
                              .children(
                                h.label
                                  .attr("for", "new-article-categories")
                                  .class("text-[11px] font-medium text-ink-secondary")
                                  .children(t("blogs.inspector.field.categories")),
                                Input(h, {
                                  props: { value: model.categoriesRaw },
                                  onUpdate: ({ value }) =>
                                    NewArticleDialogMsg.ChangedCategories({ value }),
                                }).attrs({
                                  id: "new-article-categories",
                                  name: "categories",
                                  placeholder: t("blogs.inspector.field.categoriesPlaceholder"),
                                  "aria-label": t("blogs.inspector.field.categories"),
                                }),
                              ),
                        ),

                        h.div
                          .class(
                            "flex items-center justify-end gap-2 border-t-[0.5px] border-hairline pt-3",
                          )
                          .children(
                            Button(h, {
                              variant: "secondary",
                              size: "sm",
                              loading: model.submittingMode === "draft",
                              onPress: NewArticleDialogMsg.Submitted({ publishNow: false }),
                            })
                              .attr("disabled", busy ? "" : undefined)
                              .children(t("blogs.dialog.createDraft")),
                            Button(h, {
                              variant: "default",
                              size: "sm",
                              loading: model.submittingMode === "publish",
                              onPress: NewArticleDialogMsg.Submitted({ publishNow: true }),
                            })
                              .attr("disabled", busy ? "" : undefined)
                              .children(
                                icon(h, Send, { class: "size-3" }),
                                t("blogs.dialog.createAndPublish"),
                              ),
                          ),
                      ),
              ),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});
