import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { assetsOf } from "peal-domain-blogs/Article/Body";
import { SiteStatus } from "peal-domain-blogs/Article/Content";
import { rulesOf, SitePlatform } from "peal-domain-blogs/Article/SiteRules";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import {
  applyMarkdownAction,
  applyPickedBlogMedia,
  applyTextAttachmentAction,
  applyUploadedBlogFile,
  ArticleAssetUrlResolver,
  BlogAttachFilePopover,
  BlogAttachmentList,
  BlogCoverBanner,
  BlogFileUploader,
  BlogMediaStateFields,
  buildPendingBlogUpload,
  classifyBlogFile,
  initialBlogMediaState,
  MarkdownActionSchema,
  MarkdownAttachmentDialog,
  ReadLocalTextFileCommand,
  ReleaseBlogFileHandleCommand,
} from "#editor/BlogMediaKit";
import {
  articleBodyPlainText,
  articleBodyWordCount,
  decodeArticleBodyJson,
  EMPTY_ARTICLE_BODY,
  encodeArticleBodyJson,
  plainTextToTiptapDoc,
  tiptapDocToArticleBody,
} from "#editor/body-codec";
import { evaluateBlogGuidance } from "#editor/composer-rules";
import { ComposerDialogShell } from "#editor/ComposerDialogShell";
import { ComposerMediaPicker } from "#editor/ComposerMediaPicker";
import { ComposerPillPicker } from "#editor/ComposerPillPicker";
import { ComposerRulesPopover, type ComposerRuleItem } from "#editor/ComposerRulesPopover";
import { LazyRichEditor } from "#editor/lazy";
import { ScheduleDateTimePicker } from "#editor/ScheduleDateTimePicker";
import { pad2 } from "#lib/calendar";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { platformMeta } from "#lib/platforms";
import { sectionHref } from "#routes";
import { BlogsUI } from "#sync/domain";
import { DenialTagSchema, extractDenialTagFromFailure } from "#sync/refusals";
import { Alert } from "#ui/alert";
import { Button, buttonVariants } from "#ui/button";
import { Input } from "#ui/input";
import { Textarea } from "#ui/textarea";
import { ToastProvider, toastError, toastSuccess } from "#ui/toast";
import {
  buildArticleContent,
  decodeBlogDomainFailure,
  formatBlogDomainError,
  formatTermList,
  localBlogTimeZone,
  makeArticleId,
} from "./shared.ts";

export const BlogSiteOptionSchema = Schema.Struct({
  accountId: SocialAccountId,
  platform: SitePlatform,
  label: Schema.String,
});
export type BlogSiteOption = typeof BlogSiteOptionSchema.Type;

const isSiteStatus = Schema.is(SiteStatus);
const emptyBodyJson = encodeArticleBodyJson(EMPTY_ARTICLE_BODY);

const defaultArticleScheduleAt = (): string => {
  const target = DateTime.setZone(
    DateTime.add(DateTime.nowUnsafe(), { days: 1 }),
    DateTime.zoneMakeLocal(),
  );
  const parts = DateTime.toParts(target);
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}T09:00`;
};

const SUGGESTED_TAGS: ReadonlyArray<string> = [
  "engineering",
  "release",
  "changelog",
  "product",
  "tutorial",
  "design",
];

const SUGGESTED_CATEGORIES: ReadonlyArray<string> = [
  "Product",
  "Engineering",
  "Changelog",
  "Playbooks",
];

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
  sitePickerOpen: Schema.Boolean,
  deliveryPickerOpen: Schema.Boolean,
  schedulePickerOpen: Schema.Boolean,
  tagsPickerOpen: Schema.Boolean,
  categoriesPickerOpen: Schema.Boolean,
  ...BlogMediaStateFields,
  rulesOpen: Schema.Boolean,
  title: Schema.String,
  excerpt: Schema.String,
  bodyJson: Schema.String,
  tags: Schema.Array(Schema.String),
  categories: Schema.Array(Schema.String),
  coverId: Schema.NullOr(MediaAssetId),
  siteStatus: SiteStatus,
  scheduleAt: Schema.String,
  submittingMode: Schema.NullOr(Schema.Literals(["draft", "publish"])),
  error: Schema.NullOr(Schema.String),
});

const NewArticleDialogMsg = UiSchema.TaggedEnum({
  ToggledExpand: {},
  SetSitePickerOpen: { open: Schema.Boolean },
  SelectedSite: { id: SocialAccountId },
  SetDeliveryPickerOpen: { open: Schema.Boolean },
  ChangedSiteStatus: { value: SiteStatus },
  SetSchedulePickerOpen: { open: Schema.Boolean },
  ChangedScheduleAt: { value: Schema.String },
  SetTagsPickerOpen: { open: Schema.Boolean },
  ToggledTag: { tag: Schema.String },
  AddedTag: { tag: Schema.String },
  SetCategoriesPickerOpen: { open: Schema.Boolean },
  ToggledCategory: { category: Schema.String },
  AddedCategory: { category: Schema.String },
  SetMediaPickerOpen: {
    open: Schema.Boolean,
    intent: Schema.optionalKey(Schema.Literals(["cover", "inline"])),
  },
  SetAttachPickerOpen: { open: Schema.Boolean },
  RequestedReplaceImage: { pos: Schema.Int },
  ResolvedMediaUrl: { assetId: MediaAssetId, url: Schema.String },
  PickedCover: { assetId: MediaAssetId },
  ClearedCover: {},
  ReceivedLocalFile: {
    handle: Schema.String,
    fileName: Schema.String,
    contentType: Schema.String,
    byteSize: Schema.Int,
  },
  MarkdownFileRead: {
    fileName: Schema.String,
    contentType: Schema.String,
    byteSize: Schema.Int,
    textContent: Schema.String,
  },
  MarkdownFileFailed: { message: Schema.String },
  ChoseMarkdownAction: { action: MarkdownActionSchema },
  DismissedMarkdownDialog: {},
  InsertedTextAttachment: { id: Schema.String },
  ReplacedWithTextAttachment: { id: Schema.String },
  RemovedAttachment: { id: Schema.String },
  FileUploadCompleted: {
    assetId: MediaAssetId,
    kind: Schema.Literals(["image", "file"]),
    fileName: Schema.String,
    byteSize: Schema.Int,
    contentType: Schema.String,
    replacePos: Schema.NullOr(Schema.Int),
  },
  FileUploadFailed: { message: Schema.String },
  SetRulesOpen: { open: Schema.Boolean },
  ChangedTitle: { value: Schema.String },
  ChangedExcerpt: { value: Schema.String },
  ChangedBodyJson: { value: Schema.String },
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
  sitePickerOpen: false,
  deliveryPickerOpen: false,
  schedulePickerOpen: false,
  tagsPickerOpen: false,
  categoriesPickerOpen: false,
  ...initialBlogMediaState,
  rulesOpen: false,
  title: "",
  excerpt: "",
  bodyJson: emptyBodyJson,
  tags: [],
  categories: [],
  coverId: null,
  siteStatus: sites.length > 0 ? "publish" : "draft",
  scheduleAt: "",
  submittingMode: null,
  error: null,
});

const toggleTerm = (list: ReadonlyArray<string>, term: string): Array<string> =>
  list.includes(term) ? list.filter((item) => item !== term) : [...list, term];

const addUniqueTerm = (list: ReadonlyArray<string>, term: string): Array<string> => {
  const clean = term.trim();
  if (clean === "" || list.some((item) => item.toLowerCase() === clean.toLowerCase())) {
    return [...list];
  }
  return [...list, clean];
};

/**
 * Double-frame modal composer for creating a new long-form blog article on any
 * connected WordPress, WordPress.com, DEV, or Hashnode site. Shares
 * `ComposerDialogShell`, `ComposerPillPicker`, `ComposerMediaPicker`,
 * `ComposerRulesPopover`, and `LazyRichEditor` with `+ New post`.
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

    SetSitePickerOpen: ($, { open }) =>
      $.evolve({
        sitePickerOpen: open,
        ...(open
          ? {
              deliveryPickerOpen: false,
              schedulePickerOpen: false,
              tagsPickerOpen: false,
              categoriesPickerOpen: false,
              mediaPickerOpen: false,
              rulesOpen: false,
            }
          : {}),
      }),

    SelectedSite: ($, { id }) => {
      const nextSite = $.props.sites.find((item) => item.accountId === id);
      const nextTakesFuture =
        nextSite !== undefined ? rulesOf[nextSite.platform].takesFuture : true;
      return $.evolve({
        selectedSiteId: id,
        sitePickerOpen: false,
        siteStatus:
          !nextTakesFuture && $.model.siteStatus === "future" ? "publish" : $.model.siteStatus,
        error: null,
      });
    },

    SetDeliveryPickerOpen: ($, { open }) =>
      $.evolve({
        deliveryPickerOpen: open,
        ...(open
          ? {
              sitePickerOpen: false,
              schedulePickerOpen: false,
              tagsPickerOpen: false,
              categoriesPickerOpen: false,
              mediaPickerOpen: false,
              rulesOpen: false,
            }
          : {}),
      }),

    ChangedSiteStatus: ($, { value }) =>
      $.evolve({
        siteStatus: value,
        deliveryPickerOpen: false,
        scheduleAt:
          value === "future" && $.model.scheduleAt === ""
            ? defaultArticleScheduleAt()
            : $.model.scheduleAt,
        error: null,
      }),

    SetSchedulePickerOpen: ($, { open }) =>
      $.evolve({
        schedulePickerOpen: open,
        ...(open
          ? {
              sitePickerOpen: false,
              deliveryPickerOpen: false,
              tagsPickerOpen: false,
              categoriesPickerOpen: false,
              mediaPickerOpen: false,
              rulesOpen: false,
            }
          : {}),
      }),

    ChangedScheduleAt: ($, { value }) => $.evolve({ scheduleAt: value, error: null }),

    SetTagsPickerOpen: ($, { open }) =>
      $.evolve({
        tagsPickerOpen: open,
        ...(open
          ? {
              sitePickerOpen: false,
              deliveryPickerOpen: false,
              schedulePickerOpen: false,
              categoriesPickerOpen: false,
              mediaPickerOpen: false,
              rulesOpen: false,
            }
          : {}),
      }),

    ToggledTag: ($, { tag }) =>
      $.evolve({ tags: (current) => toggleTerm(current, tag), error: null }),

    AddedTag: ($, { tag }) =>
      $.evolve({ tags: (current) => addUniqueTerm(current, tag), error: null }),

    SetCategoriesPickerOpen: ($, { open }) =>
      $.evolve({
        categoriesPickerOpen: open,
        ...(open
          ? {
              sitePickerOpen: false,
              deliveryPickerOpen: false,
              schedulePickerOpen: false,
              tagsPickerOpen: false,
              mediaPickerOpen: false,
              rulesOpen: false,
            }
          : {}),
      }),

    ToggledCategory: ($, { category }) =>
      $.evolve({ categories: (current) => toggleTerm(current, category), error: null }),

    AddedCategory: ($, { category }) =>
      $.evolve({ categories: (current) => addUniqueTerm(current, category), error: null }),

    SetMediaPickerOpen: ($, { open, intent }) =>
      $.evolve({
        mediaPickerOpen: open,
        mediaPickerIntent: open ? (intent ?? "cover") : "cover",
        replaceImagePos: open ? $.model.replaceImagePos : null,
        ...(open
          ? {
              sitePickerOpen: false,
              deliveryPickerOpen: false,
              schedulePickerOpen: false,
              tagsPickerOpen: false,
              categoriesPickerOpen: false,
              rulesOpen: false,
              attachPickerOpen: false,
            }
          : {}),
      }),

    SetAttachPickerOpen: ($, { open }) =>
      $.evolve({
        attachPickerOpen: open,
        ...(open
          ? {
              sitePickerOpen: false,
              deliveryPickerOpen: false,
              schedulePickerOpen: false,
              tagsPickerOpen: false,
              categoriesPickerOpen: false,
              mediaPickerOpen: false,
              rulesOpen: false,
            }
          : {}),
      }),

    RequestedReplaceImage: ($, { pos }) =>
      $.evolve({
        mediaPickerOpen: true,
        mediaPickerIntent: "inline",
        replaceImagePos: pos,
        sitePickerOpen: false,
        deliveryPickerOpen: false,
        schedulePickerOpen: false,
        tagsPickerOpen: false,
        categoriesPickerOpen: false,
        rulesOpen: false,
        attachPickerOpen: false,
      }),

    ResolvedMediaUrl: ($, { assetId, url }) =>
      $.model.resolvedMediaUrls[assetId] === url
        ? $.model
        : $.evolve({
            resolvedMediaUrls: (current) => ({ ...current, [assetId]: url }),
          }),

    PickedCover: ($, { assetId }) => $.evolve(applyPickedBlogMedia($.model, assetId)),

    ClearedCover: ($) => $.evolve({ coverId: null, mediaPickerOpen: false }),

    ReceivedLocalFile: ($, { handle, fileName, contentType, byteSize }) => {
      const classification = classifyBlogFile(fileName, contentType);
      if (classification === "markdown") {
        return $.evolve({ attachPickerOpen: false }).run(
          ReadLocalTextFileCommand.make({ handle }).pipe(
            Command.map((res) =>
              res._tag === "Read"
                ? NewArticleDialogMsg.MarkdownFileRead({
                    fileName,
                    contentType,
                    byteSize,
                    textContent: res.textContent,
                  })
                : NewArticleDialogMsg.MarkdownFileFailed({ message: res.message }),
            ),
          ),
        );
      }
      if (classification === "unsupported") {
        return $.evolve({ attachPickerOpen: false })
          .run(ReleaseBlogFileHandleCommand.make({ handle }).pipe(Command.asNoop))
          .send(
            ToastProvider,
            toastError(`new-art-unsupported-${handle}`, t("composer.attach.unsupported")),
          );
      }
      return $.evolve(
        buildPendingBlogUpload($.model, {
          handle,
          fileName,
          contentType,
          byteSize,
          kind: classification === "image" ? "image" : "file",
        }),
      );
    },

    MarkdownFileRead: ($, payload) => $.evolve({ pendingMarkdownFile: payload }),

    MarkdownFileFailed: ($, { message }) =>
      $.send(ToastProvider, toastError("new-art-md-err", message)),

    ChoseMarkdownAction: ($, { action }) => {
      const pending = $.model.pendingMarkdownFile;
      if (pending === null) {
        return $.model;
      }
      const outcome = applyMarkdownAction($.model, pending, action);
      return $.evolve(outcome.patch).send(
        ToastProvider,
        toastSuccess(outcome.toastId, outcome.toastMessage),
      );
    },

    DismissedMarkdownDialog: ($) => $.evolve({ pendingMarkdownFile: null }),

    InsertedTextAttachment: ($, { id }) => {
      const outcome = applyTextAttachmentAction($.model, id, "insert");
      return outcome === null
        ? $.model
        : $.evolve(outcome.patch).send(
            ToastProvider,
            toastSuccess(outcome.toastId, outcome.toastMessage),
          );
    },

    ReplacedWithTextAttachment: ($, { id }) => {
      const outcome = applyTextAttachmentAction($.model, id, "replace");
      return outcome === null
        ? $.model
        : $.evolve(outcome.patch).send(
            ToastProvider,
            toastSuccess(outcome.toastId, outcome.toastMessage),
          );
    },

    RemovedAttachment: ($, { id }) =>
      $.evolve({ attachments: (current) => current.filter((item) => item.id !== id) }),

    FileUploadCompleted: ($, detail) => {
      const outcome = applyUploadedBlogFile($.model, detail);
      const next = $.evolve(outcome.patch);
      return outcome.toast === null
        ? next
        : next.send(ToastProvider, toastSuccess(outcome.toast.id, outcome.toast.message));
    },

    FileUploadFailed: ($, { message }) =>
      $.evolve({ pendingUpload: null }).send(
        ToastProvider,
        toastError("new-art-upload-err", message),
      ),

    SetRulesOpen: ($, { open }) =>
      $.evolve({
        rulesOpen: open,
        ...(open
          ? {
              sitePickerOpen: false,
              deliveryPickerOpen: false,
              schedulePickerOpen: false,
              tagsPickerOpen: false,
              categoriesPickerOpen: false,
              mediaPickerOpen: false,
            }
          : {}),
      }),

    ChangedTitle: ($, { value }) => $.evolve({ title: value, error: null }),

    ChangedExcerpt: ($, { value }) => $.evolve({ excerpt: value, error: null }),

    ChangedBodyJson: ($, { value }) => $.evolve({ bodyJson: value, error: null }),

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
      if (publishNow) {
        const guidance = evaluateBlogGuidance({
          platform: site.platform,
          title: $.model.title,
          excerpt: $.model.excerpt,
          tags: $.model.tags,
          categories: $.model.categories,
        });
        const firstError = guidance.notices.find((n) => n.severity === "error");
        if (firstError !== undefined) {
          return $.evolve({ error: firstError.message, rulesOpen: true });
        }
        if ($.model.siteStatus === "future") {
          const parsedMs = Date.parse($.model.scheduleAt);
          const nowMs = DateTime.toEpochMillis(DateTime.nowUnsafe());
          if (!Number.isFinite(parsedMs) || parsedMs <= nowMs) {
            return $.evolve({ error: t("blogs.error.scheduleRequired") });
          }
        }
      }
      const articleId = ArticleId.make(makeArticleId());
      const content = buildArticleContent({
        title: $.model.title,
        excerpt: $.model.excerpt,
        body: decodeArticleBodyJson($.model.bodyJson),
        tagsRaw: formatTermList($.model.tags),
        categoriesRaw: formatTermList($.model.categories),
        coverId: $.model.coverId,
        siteStatus: publishNow ? $.model.siteStatus : "draft",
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

    CreatedDraftForPublish: ($, { articleId }) => {
      const timeZone = localBlogTimeZone();
      const parsedMs =
        $.model.siteStatus === "future" ? Date.parse($.model.scheduleAt) : Number.NaN;
      const when =
        $.model.siteStatus === "future" && Number.isFinite(parsedMs)
          ? ({ _tag: "Instant", at: DateTime.makeUnsafe(parsedMs), timeZone } as const)
          : ({ _tag: "Now", timeZone } as const);
      return $.run(
        Command.match(
          BlogsUI.ScheduleArticle.make({
            input: {
              articleId,
              when,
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
      );
    },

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
    const guidance =
      selectedSite !== undefined
        ? evaluateBlogGuidance({
            platform: selectedSite.platform,
            title: model.title,
            excerpt: model.excerpt,
            tags: model.tags,
            categories: model.categories,
          })
        : null;
    const busy = model.submittingMode !== null;
    const decodedBody = decodeArticleBodyJson(model.bodyJson);
    const bodyAssetIds = assetsOf(decodedBody);
    const wordCount = articleBodyWordCount(decodedBody);
    const supportsCategories = rules !== null && rules.maxCategories > 0;
    const schedulingFuture = model.siteStatus === "future" && rules?.takesFuture === true;
    const publishOnSubmit = model.siteStatus !== "draft";

    const blogRuleItems: Array<ComposerRuleItem> = [];
    if (selectedSite !== undefined && guidance !== null) {
      const titleOver = model.title.length > guidance.maxTitleLength;
      blogRuleItems.push({
        id: "blog-title",
        platform: selectedSite.platform,
        title: t("composer.rules.titleLabel"),
        metric: `${model.title.length}/${guidance.maxTitleLength}`,
        status: titleOver ? "error" : "ok",
      });
      const excerptOver = model.excerpt.length > guidance.maxExcerptLength;
      blogRuleItems.push({
        id: "blog-excerpt",
        platform: null,
        title: t("composer.rules.excerptLabel"),
        metric: `${model.excerpt.length}/${guidance.maxExcerptLength}`,
        status: excerptOver ? "error" : "ok",
      });
      const tagsOver = model.tags.length > guidance.maxTags;
      const hasInvalidTags = guidance.invalidTags.length > 0;
      let tagsDetail = guidance.tagHint;
      if (hasInvalidTags) {
        tagsDetail =
          selectedSite.platform === "devto"
            ? t("composer.rule.devtoTagInvalid", { tags: guidance.invalidTags.join(", ") })
            : t("composer.rule.blogTagInvalid", {
                platform: platformMeta[selectedSite.platform].label,
                tags: guidance.invalidTags.join(", "),
              });
      }
      blogRuleItems.push({
        id: "blog-tags",
        platform: null,
        title: t("composer.rules.tagsLabel"),
        metric: `${model.tags.length}/${guidance.maxTags}`,
        ...(tagsDetail !== undefined ? { detail: tagsDetail } : {}),
        status: tagsOver || hasInvalidTags ? "error" : "ok",
      });
      if (guidance.maxCategories > 0) {
        const categoriesOver = model.categories.length > guidance.maxCategories;
        blogRuleItems.push({
          id: "blog-categories",
          platform: null,
          title: t("composer.rules.categoriesLabel"),
          metric: `${model.categories.length}/${guidance.maxCategories}`,
          status: categoriesOver ? "error" : "ok",
        });
      }
      blogRuleItems.push({
        id: "blog-scheduling",
        platform: null,
        title: t("composer.rules.schedulingLabel"),
        metric: guidance.takesFuture
          ? t("composer.rules.schedulingSupported")
          : t("blogs.inspector.siteStatus.draft"),
        ...(guidance.takesFuture ? {} : { detail: t("composer.rules.schedulingUnsupported") }),
        status: "ok",
      });
    }
    const blogRuleErrors = blogRuleItems.filter((item) => item.status === "error").length;
    const blogRulesStatus: "ok" | "warning" | "error" = blogRuleErrors > 0 ? "error" : "ok";

    const wordsLabel =
      wordCount === 1 ? t("composer.wordOne") : t("composer.wordCount", { count: wordCount });
    let rulesTriggerText = platformMeta[selectedSite?.platform ?? "wordpress"].label;
    if (blogRuleErrors > 0) {
      rulesTriggerText = t("composer.rules.issueCount", { count: blogRuleErrors });
    } else if (wordCount > 0) {
      rulesTriggerText = wordsLabel;
    }

    let primaryCtaLabel = t("blogs.dialog.createDraft");
    if (schedulingFuture) {
      primaryCtaLabel = t("composer.schedule.articleCta");
    } else if (model.siteStatus === "publish") {
      primaryCtaLabel = t("blogs.dialog.createAndPublish");
    }

    const siteOptions = h.props.sites.map((site) => ({
      id: site.accountId,
      label: site.label,
      sublabel: platformMeta[site.platform].label,
      platform: site.platform,
    }));

    const deliveryOptions = [
      { id: "draft", label: t("composer.delivery.draft") },
      { id: "publish", label: t("composer.delivery.publish") },
      ...(rules?.takesFuture === true
        ? [{ id: "future", label: t("composer.delivery.schedule") }]
        : []),
    ];
    const deliveryLabel =
      deliveryOptions.find((opt) => opt.id === model.siteStatus)?.label ??
      t("composer.delivery.draft");

    const allTagTerms = [...new Set([...model.tags, ...SUGGESTED_TAGS])];
    const tagOptions = allTagTerms.map((term) => ({ id: term, label: term }));
    let tagsTriggerLabel = t("blogs.inspector.field.tags");
    if (model.tags.length === 1 && model.tags[0] !== undefined) {
      tagsTriggerLabel = model.tags[0];
    } else if (model.tags.length > 1) {
      tagsTriggerLabel = t("blogs.editor.tagsCount", { count: model.tags.length });
    }

    const allCategoryTerms = [...new Set([...model.categories, ...SUGGESTED_CATEGORIES])];
    const categoryOptions = allCategoryTerms.map((term) => ({ id: term, label: term }));
    let categoriesTriggerLabel = t("blogs.inspector.field.categories");
    if (model.categories.length === 1 && model.categories[0] !== undefined) {
      categoriesTriggerLabel = model.categories[0];
    } else if (model.categories.length > 1) {
      categoriesTriggerLabel = t("blogs.editor.categoriesCount", {
        count: model.categories.length,
      });
    }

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
        headerRightExtra:
          selectedSite !== undefined &&
          ComposerRulesPopover(h, {
            key: "new-article-rules-popover",
            props: {
              open: model.rulesOpen,
              triggerPlatform: selectedSite.platform,
              triggerText: rulesTriggerText,
              triggerVariant: "icon",
              side: "bottom",
              status: blogRulesStatus,
              heading: t("composer.rules.blogHeading"),
              items: blogRuleItems,
            },
            onEmit: {
              RequestedOpen: () => NewArticleDialogMsg.SetRulesOpen({ open: true }),
              RequestedClose: () => NewArticleDialogMsg.SetRulesOpen({ open: false }),
            },
          }),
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
                  // Zero-DOM signed URL resolvers for WYSIWYG inline body images
                  ...bodyAssetIds.map((assetId) =>
                    ArticleAssetUrlResolver(h, {
                      key: `new-art-asset-url-${assetId}`,
                      props: { assetId },
                      onEmit: {
                        Resolved: ({ assetId: id, url }) =>
                          NewArticleDialogMsg.ResolvedMediaUrl({ assetId: id, url }),
                      },
                    }),
                  ),

                  model.pendingUpload !== null &&
                    BlogFileUploader(h, {
                      key: `new-art-file-upload-${model.pendingUpload.seq}`,
                      props: {
                        workspaceId: h.props.workspaceId,
                        upload: model.pendingUpload,
                      },
                      onEmit: {
                        Completed: (detail) => NewArticleDialogMsg.FileUploadCompleted(detail),
                        Failed: ({ message }) => NewArticleDialogMsg.FileUploadFailed({ message }),
                      },
                    }),

                  MarkdownAttachmentDialog(h, {
                    key: `new-art-md-dialog-${h.props.openSeq}`,
                    props: {
                      file: model.pendingMarkdownFile,
                      documentTitle: model.title.trim() || t("blogs.untitled"),
                    },
                    onEmit: {
                      Chosen: ({ action }) => NewArticleDialogMsg.ChoseMarkdownAction({ action }),
                      Dismissed: () => NewArticleDialogMsg.DismissedMarkdownDialog(),
                    },
                  }),

                  model.error !== null &&
                    Alert(h, { variant: "danger" })
                      .key("new-article-error")
                      .class("mb-2")
                      .children(model.error),

                  model.coverId !== null &&
                    BlogCoverBanner(h, {
                      key: `new-art-cover-${model.coverId}`,
                      props: { assetId: model.coverId, editable: !busy, compact: !model.expanded },
                      onEmit: {
                        RequestedReplace: () =>
                          NewArticleDialogMsg.SetMediaPickerOpen({ open: true, intent: "cover" }),
                        RequestedRemove: () => NewArticleDialogMsg.ClearedCover(),
                      },
                    }),

                  // Borderless large title input
                  h.div.class("flex items-center gap-2").children(
                    Input(h, {
                      props: { value: model.title, disabled: busy },
                      onUpdate: ({ value }) => NewArticleDialogMsg.ChangedTitle({ value }),
                      class:
                        "h-auto flex-1 border-0 bg-transparent px-0 py-0.5 text-[18px] leading-[28px] " +
                        "font-semibold tracking-tight text-ink-primary placeholder:text-ink-tertiary shadow-none " +
                        "focus-visible:border-0 focus-visible:outline-none",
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
                  h.div.class("flex items-center gap-2").children(
                    Input(h, {
                      props: { value: model.excerpt, disabled: busy },
                      onUpdate: ({ value }) => NewArticleDialogMsg.ChangedExcerpt({ value }),
                      class:
                        "h-auto flex-1 border-0 bg-transparent px-0 py-0.5 text-[13px] leading-[20px] " +
                        "text-ink-secondary placeholder:text-ink-tertiary/80 shadow-none " +
                        "focus-visible:border-0 focus-visible:outline-none",
                    }).attrs({
                      id: "new-article-excerpt",
                      name: "excerpt",
                      placeholder: t("blogs.editor.excerptPlaceholder"),
                      "aria-label": t("blogs.inspector.field.excerpt"),
                    }),
                    guidance !== null &&
                      model.excerpt.length > Math.floor(guidance.maxExcerptLength * 0.75) &&
                      h.span
                        .key("new-article-excerpt-count")
                        .class(
                          cn(
                            "shrink-0 text-[11px] tabular-nums",
                            model.excerpt.length > guidance.maxExcerptLength
                              ? "text-danger-text"
                              : "text-ink-tertiary",
                          ),
                        )
                        .children(`${model.excerpt.length}/${guidance.maxExcerptLength}`),
                  ),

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
                      minHeightClass: model.expanded ? "min-h-[380px]" : "min-h-[112px]",
                      mediaUrls: model.resolvedMediaUrls,
                      pendingImage: model.pendingInsertImage,
                      pendingContent: model.pendingContent,
                    },
                    onEmit: {
                      Changed: ({ value }) => NewArticleDialogMsg.ChangedBodyJson({ value }),
                      Submitted: () =>
                        NewArticleDialogMsg.Submitted({ publishNow: publishOnSubmit }),
                      RequestedMedia: ({ kind }) =>
                        kind === "media"
                          ? NewArticleDialogMsg.SetMediaPickerOpen({ open: true, intent: "inline" })
                          : NewArticleDialogMsg.SetAttachPickerOpen({ open: true }),
                      RequestedReplaceImage: ({ pos }) =>
                        NewArticleDialogMsg.RequestedReplaceImage({ pos }),
                      DroppedFile: (detail) => NewArticleDialogMsg.ReceivedLocalFile(detail),
                    },
                    fallback: () =>
                      Textarea(h, {
                        variant: "embedded",
                        value: articleBodyPlainText(decodedBody),
                        rows: 5,
                        placeholder: t("blogs.editor.placeholder"),
                        label: t("blogs.inspector.field.body"),
                        class:
                          "min-h-[112px] border-0 bg-transparent px-0 text-[15px] leading-[24px]",
                        onUpdate: ({ value }) =>
                          NewArticleDialogMsg.ChangedBodyJson({
                            value: encodeArticleBodyJson(
                              tiptapDocToArticleBody(plainTextToTiptapDoc(value)),
                            ),
                          }),
                      }).attrs({ id: "new-article-body", name: "body" }),
                  }),

                  BlogAttachmentList(h, {
                    attachments: model.attachments,
                    uploading: model.pendingUpload,
                    disabled: busy,
                    onInsertTextAttachment: (id) =>
                      NewArticleDialogMsg.InsertedTextAttachment({ id }),
                    onReplaceWithTextAttachment: (id) =>
                      NewArticleDialogMsg.ReplacedWithTextAttachment({ id }),
                    onRemove: (id) => NewArticleDialogMsg.RemovedAttachment({ id }),
                  }),
                ),

        properties:
          h.props.sites.length === 0
            ? undefined
            : h.div.class("flex flex-wrap items-center gap-1.5").children(
                ComposerPillPicker(h, {
                  key: "new-article-site-picker",
                  props: {
                    open: model.sitePickerOpen,
                    mode: "single",
                    iconKind: "site",
                    label: t("blogs.inspector.field.site"),
                    triggerLabel: selectedSite?.label ?? t("blogs.inspector.field.site"),
                    searchPlaceholder: t("composer.sitesSearch"),
                    options: siteOptions,
                    selectedIds: selectedSite !== undefined ? [selectedSite.accountId] : [],
                    disabled: busy,
                  },
                  onEmit: {
                    RequestedOpen: () => NewArticleDialogMsg.SetSitePickerOpen({ open: true }),
                    RequestedClose: () => NewArticleDialogMsg.SetSitePickerOpen({ open: false }),
                    Picked: ({ id }) =>
                      NewArticleDialogMsg.SelectedSite({ id: SocialAccountId.make(id) }),
                    Toggled: () => undefined,
                    AddedTerm: () => undefined,
                  },
                }),

                ComposerPillPicker(h, {
                  key: "new-article-delivery-picker",
                  props: {
                    open: model.deliveryPickerOpen,
                    mode: "single",
                    iconKind: "delivery",
                    label: t("blogs.inspector.field.siteStatus"),
                    triggerLabel: deliveryLabel,
                    searchPlaceholder: t("composer.deliverySearch"),
                    ...(selectedSite?.platform === "hashnode"
                      ? { hint: t("composer.rule.hashnodeNoFuture") }
                      : {}),
                    options: deliveryOptions,
                    selectedIds: [model.siteStatus],
                    disabled: busy,
                  },
                  onEmit: {
                    RequestedOpen: () => NewArticleDialogMsg.SetDeliveryPickerOpen({ open: true }),
                    RequestedClose: () =>
                      NewArticleDialogMsg.SetDeliveryPickerOpen({ open: false }),
                    Picked: ({ id }) =>
                      isSiteStatus(id)
                        ? NewArticleDialogMsg.ChangedSiteStatus({ value: id })
                        : undefined,
                    Toggled: () => undefined,
                    AddedTerm: () => undefined,
                  },
                }),

                schedulingFuture &&
                  ScheduleDateTimePicker(h, {
                    key: "new-article-schedule-picker",
                    props: {
                      id: "new-article-schedule-at",
                      open: model.schedulePickerOpen,
                      value: model.scheduleAt,
                      label: t("blogs.inspector.scheduleAt"),
                      variant: "pill",
                      disabled: busy,
                      timeZoneLabel: localBlogTimeZone(),
                    },
                    onEmit: {
                      RequestedOpen: () =>
                        NewArticleDialogMsg.SetSchedulePickerOpen({ open: true }),
                      RequestedClose: () =>
                        NewArticleDialogMsg.SetSchedulePickerOpen({ open: false }),
                      Changed: ({ value }) => NewArticleDialogMsg.ChangedScheduleAt({ value }),
                    },
                  }),

                ComposerPillPicker(h, {
                  key: "new-article-tags-picker",
                  props: {
                    open: model.tagsPickerOpen,
                    mode: "tags",
                    iconKind: "tags",
                    label: t("blogs.inspector.field.tags"),
                    triggerLabel: tagsTriggerLabel,
                    searchPlaceholder: t("composer.tagsSearch"),
                    shortcutHint: "L",
                    options: tagOptions,
                    selectedIds: [...model.tags],
                    ...(guidance !== null && guidance.invalidTags.length > 0
                      ? { invalidIds: [...guidance.invalidTags] }
                      : {}),
                    ...(guidance?.tagHint !== undefined ? { hint: guidance.tagHint } : {}),
                    ...(rules !== null ? { maxSelected: rules.maxTags } : {}),
                    disabled: busy,
                  },
                  onEmit: {
                    RequestedOpen: () => NewArticleDialogMsg.SetTagsPickerOpen({ open: true }),
                    RequestedClose: () => NewArticleDialogMsg.SetTagsPickerOpen({ open: false }),
                    Toggled: ({ id }) => NewArticleDialogMsg.ToggledTag({ tag: id }),
                    AddedTerm: ({ term }) => NewArticleDialogMsg.AddedTag({ tag: term }),
                    Picked: () => undefined,
                  },
                }),

                supportsCategories &&
                  ComposerPillPicker(h, {
                    key: "new-article-categories-picker",
                    props: {
                      open: model.categoriesPickerOpen,
                      mode: "tags",
                      iconKind: "categories",
                      label: t("blogs.inspector.field.categories"),
                      triggerLabel: categoriesTriggerLabel,
                      searchPlaceholder: t("composer.categoriesSearch"),
                      options: categoryOptions,
                      selectedIds: [...model.categories],
                      maxSelected: rules.maxCategories,
                      disabled: busy,
                    },
                    onEmit: {
                      RequestedOpen: () =>
                        NewArticleDialogMsg.SetCategoriesPickerOpen({ open: true }),
                      RequestedClose: () =>
                        NewArticleDialogMsg.SetCategoriesPickerOpen({ open: false }),
                      Toggled: ({ id }) => NewArticleDialogMsg.ToggledCategory({ category: id }),
                      AddedTerm: ({ term }) =>
                        NewArticleDialogMsg.AddedCategory({ category: term }),
                      Picked: () => undefined,
                    },
                  }),
              ),

        actions:
          h.props.sites.length === 0
            ? Button(h, {
                variant: "pill-ghost",
                size: "pill-compact",
                onPress: NewArticleDialogMsg.Closed(),
              }).children(t("common.close"))
            : h.div.class("flex items-center gap-1.5").children(
                ComposerMediaPicker(h, {
                  key: "new-article-cover-picker",
                  props: {
                    open: model.mediaPickerOpen,
                    workspaceId: h.props.workspaceId,
                    mode: "single",
                    triggerVariant: "icon",
                    selectedIds: model.coverId !== null ? [model.coverId] : [],
                    disabled: busy,
                  },
                  onEmit: {
                    RequestedOpen: () =>
                      NewArticleDialogMsg.SetMediaPickerOpen({ open: true, intent: "cover" }),
                    RequestedClose: () => NewArticleDialogMsg.SetMediaPickerOpen({ open: false }),
                    Picked: ({ assetId }) => NewArticleDialogMsg.PickedCover({ assetId }),
                    Cleared: () => NewArticleDialogMsg.ClearedCover(),
                    Toggled: () => undefined,
                  },
                }),
                BlogAttachFilePopover(h, {
                  key: "new-article-attach-popover",
                  props: {
                    open: model.attachPickerOpen,
                    inputId: `new-article-attach-${h.props.openSeq}`,
                    disabled: busy,
                  },
                  onEmit: {
                    RequestedOpen: () => NewArticleDialogMsg.SetAttachPickerOpen({ open: true }),
                    RequestedClose: () => NewArticleDialogMsg.SetAttachPickerOpen({ open: false }),
                    PickedFile: (detail) => NewArticleDialogMsg.ReceivedLocalFile(detail),
                  },
                }),
                Button(h, {
                  variant: "default",
                  size: "pill-compact",
                  class: "rounded-full px-3",
                  loading: busy,
                  props: { disabled: busy },
                  onPress: NewArticleDialogMsg.Submitted({ publishNow: publishOnSubmit }),
                }).children(primaryCtaLabel),
              ),
      },
    });
  },
});
