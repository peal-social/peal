import { DateTime, Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  ImagePlus,
  Link2,
  ListChecks,
  Plus,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide";
import { PlatformName } from "peal-domain-publishing/Rules/PlatformName";
import { maxFollowUps } from "peal-domain-publishing/Rules/PostText";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
import { uiSelect } from "peal-ui/effect/overlays";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiCheckbox,
  uiFileInput,
  uiInput,
  uiSearchField,
  uiTextarea,
} from "peal-ui/effect/primitives";
import { PublishingUI, SocialAccountsUI, UploadMediaFileCommand } from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { commandFailureAlert } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import {
  AiQuotaExhaustedDialog,
  UsageRefusedReasonSchema,
} from "#assistant/quota-exhausted-dialog.ts";
import {
  AssistantToneSchema,
  SuggestionSchema,
  TranslationLanguageSchema,
} from "#assistant/suggestion.ts";
import { createTranslator } from "#i18n/translator.ts";
import {
  acceptedText,
  AssistantModeSchema,
  renderAssistantPanel,
  RequestAssistantSuggestionCmd,
} from "#pages/posts/composer-assistant.ts";
import {
  initialValues,
  renderAiLabelsBanner,
  renderChannelOptionsSection,
  renderChannelPreviews,
} from "#pages/posts/composer-options.ts";
import { abilityOf, takesParts } from "#posts/abilities.ts";
import { labelledFor, presetAiLabels } from "#posts/ai-labels.ts";
import {
  attach,
  describe,
  detach,
  lacksAltText,
  move as moveAttachment,
  roomLeft,
} from "#posts/attachments.ts";
import {
  answersSearch,
  groupChoiceOf,
  offersSearch,
  platformGroupsOf,
  withGroup,
} from "#posts/channel-groups.ts";
import {
  isUnwritten,
  mediaWaitingForText,
  overridesFrom,
  withChannelMedia,
} from "#posts/channel-media.ts";
import { everyChannel } from "#posts/channel-selection.ts";
import { capabilitiesOf } from "#posts/composer-capabilities.ts";
import { readPhrase } from "#posts/date-phrase.ts";
import { suspiciousLinks } from "#posts/link-check.ts";
import type { AttachedMedia } from "#posts/media-fit.ts";
import { copiedOptions } from "#posts/option-rows.ts";
import {
  addPart,
  delayChoices,
  followUpsOf,
  movePart,
  partsFitOn,
  partsTaken,
  partTextOn,
  removePart,
  roomForParts,
  updatePart,
  withPartOverride,
} from "#posts/parts.ts";
import type { PartDraft } from "#posts/parts.ts";
import { pasteOf } from "#posts/paste.ts";
import {
  addChoice,
  changeChoice,
  durationChoices,
  newPoll,
  pollContentOf,
  pollFitsOn,
  pollProblemsOn,
  removeChoice,
} from "#posts/poll.ts";
import type { PollDraft } from "#posts/poll.ts";
import { previewAnswerOf } from "#posts/post-preview.ts";
import { publishNowOf, whereItGoes } from "#posts/publish-now.ts";
import {
  awaitsApprovalOf,
  committedTitleOf,
  scheduleBoundsOf,
  scheduledWhenOf,
  submittedWhenOf,
} from "#posts/scheduled-at.ts";
import type { Committed } from "#posts/scheduled-at.ts";
import { contentOfPost } from "#posts/shapes.ts";
import type {
  MediaAttachment,
  Platform,
  PostContent,
  SocialChannel,
  TextOverride,
} from "#posts/shapes.ts";
import { isAhead, startAtOf, startChoiceOf, startTimeOn } from "#posts/start-time.ts";
import { channelOptionsOf, mediaKindsOf, withValue } from "#posts/target-options.ts";
import { browserTimeZone, instantOf, wallClockOf } from "#posts/zoned-time.ts";
import { countsOf, postableAccounts, problemsOf, readyFiles } from "#publishing/draft.ts";
import type { Draft as PublishingDraft } from "#publishing/draft.ts";
import { withWrites, writtenOf } from "#publishing/written.ts";
import type { Write } from "#publishing/written.ts";
import { AppRoute, localizedRouteOf } from "#routes.ts";
import { shortenedCount } from "#short-links/count.ts";
import { withSignatureUnderLastPart } from "#signatures/insert.ts";

// ---------------------------------------------------------------------------
// Schemas & Pure Helpers
// ---------------------------------------------------------------------------

const ComposerActionKind = Schema.Literals(["draft", "publishNow", "schedule"]);

const OptionValueSchema = Schema.Union([Schema.Boolean, Schema.String]);

const PendingTarget = Schema.Struct({
  platform: Schema.NullOr(PlatformName),
  socialAccountId: Schema.String,
  targetId: Schema.String,
});

const AttachmentSchema = Schema.Struct({
  altText: Schema.String,
  mediaId: Schema.String,
});

const TextOverrideSchema = Schema.Struct({
  channelId: Schema.String,
  media: Schema.Array(AttachmentSchema).pipe(Schema.optionalKey),
  text: Schema.String,
});

const PartDraftSchema = Schema.Struct({
  delaySeconds: Schema.Int,
  key: Schema.String,
  media: Schema.Array(AttachmentSchema),
  overrides: Schema.Array(TextOverrideSchema),
  text: Schema.String,
});

const PollDraftSchema = Schema.Struct({
  choices: Schema.Array(Schema.String),
  durationMinutes: Schema.Int,
  multipleChoice: Schema.Boolean,
});

const ComposerAttachmentSchema = Schema.Struct({
  altText: Schema.String,
  assetId: Schema.NullOr(Schema.String),
  contentType: Schema.String,
  error: Schema.NullOr(Schema.String),
  fileName: Schema.String,
  localId: Schema.String,
  status: Schema.Literals(["uploading", "ready", "failed"]),
  target: Schema.Union([
    Schema.TaggedStruct("Main", {}),
    Schema.TaggedStruct("Channel", { channelId: Schema.String }),
    Schema.TaggedStruct("Part", { partKey: Schema.String }),
  ]),
});

const WriteSchema = Schema.Struct({
  stream: Schema.String,
  version: Schema.Finite,
});

const PendingSubmit = Schema.Struct({
  action: ComposerActionKind,
  aiLabelSettled: Schema.Array(Schema.String),
  channelMedia: Schema.Record(Schema.String, Schema.Array(AttachmentSchema)),
  channelOverrides: Schema.Record(Schema.String, Schema.String),
  commandId: Schema.NullOr(Schema.String),
  defaultSignatures: Schema.Boolean,
  mainMedia: Schema.Array(AttachmentSchema),
  optionValues: Schema.Record(Schema.String, Schema.Record(Schema.String, OptionValueSchema)),
  parts: Schema.Array(PartDraftSchema),
  poll: Schema.NullOr(PollDraftSchema),
  postId: Schema.String,
  scheduledAt: Schema.String,
  shortenLinks: Schema.Boolean,
  targets: Schema.Array(PendingTarget),
  text: Schema.String,
  // The zone the time was chosen on: a retry sends it again unchanged.
  timeZone: Schema.String,
  title: Schema.String,
});

const ComposerFailure = Schema.Union([PublishingUI.CreatePost.error, PublishingUI.SendPost.error]);

const isPlatform = Schema.is(PlatformName);

const shortAddressesBase = (): string => {
  if (typeof globalThis.window !== "undefined" && globalThis.window.location?.origin) {
    return `${globalThis.window.location.origin}/l/`;
  }

  return "https://peal.social/l/";
};

const scheduleProblemId = "composer-schedule-problem";

const scheduledWhen = (raw: string) => scheduledWhenOf(raw, browserTimeZone());

const normalizeInitialDate = (raw: string | null | undefined): string => {
  if (raw === null || raw === undefined) {
    return "";
  }

  const trimmed = raw.trim();

  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) {
    return `${trimmed}T09:00`;
  }

  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u.test(trimmed)) {
    const choice = startChoiceOf(trimmed.slice(0, 16), browserTimeZone(), DateTime.nowUnsafe());

    return Option.match(choice, {
      onNone: () => trimmed.slice(0, 16),
      onSome: ({ date, time }) =>
        `${String(date.year).padStart(4, "0")}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}T${time}`,
    });
  }

  return "";
};

const combinedComposerText = (title: string, text: string): string => {
  const trimmedTitle = title.trim();

  if (trimmedTitle === "") {
    return text;
  }

  if (text.trim() === "") {
    return trimmedTitle;
  }

  return `${trimmedTitle}\n\n${text}`;
};

const toPostContent = (snapshot: {
  readonly channelMedia: Readonly<Record<string, readonly MediaAttachment[]>>;
  readonly channelOverrides: Readonly<Record<string, string>>;
  readonly mainMedia: readonly MediaAttachment[];
  readonly parts: readonly PartDraft[];
  readonly poll: PollDraft | null;
  readonly selectedChannels: readonly string[];
  readonly text: string;
  readonly title: string;
}): PostContent => {
  const text = combinedComposerText(snapshot.title, snapshot.text);
  const overrides = overridesFrom({
    channelIds: snapshot.selectedChannels,
    channelMedia: snapshot.channelMedia,
    overrides: snapshot.channelOverrides,
    text,
  });
  const followUps = followUpsOf(snapshot.parts, snapshot.selectedChannels);
  const pollPart = pollContentOf(snapshot.poll ?? undefined);

  return {
    ...(followUps.length > 0 ? { followUps } : {}),
    media: snapshot.mainMedia,
    overrides,
    ...(pollPart.poll !== undefined ? { poll: pollPart.poll } : {}),
    text,
  };
};

const snapshotFingerprint = (snapshot: {
  readonly action: typeof ComposerActionKind.Type;
  readonly channelMedia: Readonly<Record<string, readonly MediaAttachment[]>>;
  readonly channelOverrides: Readonly<Record<string, string>>;
  readonly mainMedia: readonly MediaAttachment[];
  readonly parts: readonly PartDraft[];
  readonly poll: PollDraft | null;
  readonly scheduledAt: string;
  readonly selectedChannels: readonly string[];
  readonly shortenLinks: boolean;
  readonly text: string;
  readonly title: string;
}): string =>
  JSON.stringify({
    action: snapshot.action,
    content: contentOfPost(toPostContent(snapshot)),
    scheduledAt: snapshot.action === "schedule" ? snapshot.scheduledAt : "",
    selectedChannels: snapshot.selectedChannels,
    shortenLinks: snapshot.shortenLinks,
  });

const matchesPendingSubmit = (
  action: typeof ComposerActionKind.Type,
  model: {
    readonly channelMedia: Readonly<Record<string, readonly MediaAttachment[]>>;
    readonly channelOverrides: Readonly<Record<string, string>>;
    readonly mainMedia: readonly MediaAttachment[];
    readonly parts: readonly PartDraft[];
    readonly poll: PollDraft | null;
    readonly scheduledAt: string;
    readonly selectedChannels: readonly string[];
    readonly shortenLinks: boolean;
    readonly text: string;
    readonly title: string;
  },
  pending: typeof PendingSubmit.Type,
): boolean =>
  snapshotFingerprint({ ...model, action }) ===
  snapshotFingerprint({
    action: pending.action,
    channelMedia: pending.channelMedia,
    channelOverrides: pending.channelOverrides,
    mainMedia: pending.mainMedia,
    parts: pending.parts,
    poll: pending.poll,
    scheduledAt: pending.scheduledAt,
    selectedChannels: pending.targets.map((t) => t.socialAccountId),
    shortenLinks: pending.shortenLinks,
    text: pending.text,
    title: pending.title,
  });

const isUnknownComposerFailure = (failure: typeof ComposerFailure.Type | null): boolean =>
  failure !== null && failure._tag === "Unknown";

// ---------------------------------------------------------------------------
// Messages & Commands
// ---------------------------------------------------------------------------

const ComposerMsg = UiSchema.TaggedEnum({
  AcceptedAssistantSuggestion: {},
  AddedPart: {},
  AddedPoll: {},
  AddedPollChoice: {},
  Allocated: {
    action: ComposerActionKind,
    postId: Schema.String,
    targets: Schema.Array(PendingTarget),
  },
  AppliedDatePhrase: { value: Schema.String },
  AppliedSignatureText: { signature: Schema.String },
  AssistantFailed: {
    reason: Schema.String,
    usageRefusal: Schema.NullOr(UsageRefusedReasonSchema),
  },
  AssistantQuotaCapSavedAndRetry: {},
  AssistantQuotaDialogClosed: {},
  AssistantSuggested: { suggestion: SuggestionSchema },
  ChangedAssistantLanguage: { language: TranslationLanguageSchema },
  ChangedAssistantMode: { mode: AssistantModeSchema },
  ChangedAssistantPlatform: { platform: Schema.NullOr(PlatformName) },
  ChangedAssistantSubject: { subject: Schema.String },
  ChangedAssistantTone: { tone: AssistantToneSchema },
  ChangedAttachmentAlt: {
    channelId: Schema.NullOr(Schema.String),
    mediaId: Schema.String,
    partKey: Schema.NullOr(Schema.String),
    value: Schema.String,
  },
  ChangedChannelOverride: { channelId: Schema.String, value: Schema.String },
  ChangedChannelSearch: { value: Schema.String },
  ChangedDatePhrase: { value: Schema.String },
  ChangedOptionValue: {
    channelId: Schema.String,
    name: Schema.String,
    platform: PlatformName,
    value: Schema.NullOr(OptionValueSchema),
  },
  ChangedPartDelay: { delaySeconds: Schema.Int, key: Schema.String },
  ChangedPartOverride: { channelId: Schema.String, key: Schema.String, value: Schema.String },
  ChangedPartText: { key: Schema.String, value: Schema.String },
  ChangedPollChoice: { index: Schema.Int, value: Schema.String },
  ChangedPollDuration: { durationMinutes: Schema.Int },
  ChangedScheduledAt: { value: Schema.String },
  ChangedText: { value: Schema.String },
  ChangedTitle: { value: Schema.String },
  ChoseMediaFiles: {
    channelId: Schema.NullOr(Schema.String),
    files: Schema.Array(Schema.instanceOf(File)),
    partKey: Schema.NullOr(Schema.String),
  },
  ClearedChannels: {},
  ClickedPublishNow: {},
  ClickedRemoveAttachment: {
    channelId: Schema.NullOr(Schema.String),
    localId: Schema.NullOr(Schema.String),
    mediaId: Schema.NullOr(Schema.String),
    partKey: Schema.NullOr(Schema.String),
  },
  ClickedRetry: { commandId: Schema.String },
  ClickedRunAssistant: {},
  ClickedSaveDraft: {},
  ClickedSchedule: {},
  ClosedSelect: { id: Schema.String },
  CopiedOptionsToSiblings: {
    fromChannelId: Schema.String,
    platform: PlatformName,
    targetIds: Schema.Array(Schema.String),
  },
  DiscardedAssistantSuggestion: {},
  DroppedPartOverride: { channelId: Schema.String, key: Schema.String },
  Failed: { failure: ComposerFailure },
  MediaUploaded: { assetId: Schema.String, localId: Schema.String },
  MediaUploadFailed: { localId: Schema.String, message: Schema.String },
  MovedAttachment: {
    channelId: Schema.NullOr(Schema.String),
    mediaId: Schema.String,
    offset: Schema.Int,
    partKey: Schema.NullOr(Schema.String),
  },
  MovedPart: { key: Schema.String, offset: Schema.Int },
  OpenedSelect: { id: Schema.String },
  RemovedPart: { key: Schema.String },
  RemovedPoll: {},
  RemovedPollChoice: { index: Schema.Int },
  ResetChannelOverride: { channelId: Schema.String },
  Saved: {
    awaitsApproval: Schema.Boolean,
    postId: Schema.String,
    writes: Schema.Array(WriteSchema),
  },
  ScheduleRefused: {},
  SelectedAllChannels: { ids: Schema.Array(Schema.String) },
  ToggledAssistant: {},
  ToggledChannel: { accountId: Schema.String, checked: Schema.Boolean },
  ToggledChannelOwnMedia: { channelId: Schema.String, enabled: Schema.Boolean },
  ToggledDefaultSignatures: { enabled: Schema.Boolean },
  ToggledPlatformGroup: { ids: Schema.Array(Schema.String) },
  ToggledPollMultiple: { multipleChoice: Schema.Boolean },
  ToggledPreviews: {},
  ToggledShortenLinks: { enabled: Schema.Boolean },
});

const allocatePostIdsCmd = Command.make(
  "PostComposer/AllocateIds",
  {
    args: Schema.Struct({
      action: ComposerActionKind,
      channels: Schema.Array(
        Schema.Struct({
          platform: Schema.NullOr(PlatformName),
          socialAccountId: Schema.String,
        }),
      ),
    }),
  },
  ({ action, channels }) =>
    Effect.gen(function* allocate() {
      const next = yield* NewEntitySuffix;
      const postSuffix = yield* next;
      const targets: (typeof PendingTarget.Type)[] = [];

      for (const ch of channels) {
        const suffix = yield* next;

        targets.push({
          platform: ch.platform,
          socialAccountId: ch.socialAccountId,
          targetId: `tgt_${suffix}`,
        });
      }

      return ComposerMsg.Allocated({
        action,
        postId: `post_${postSuffix}`,
        targets,
      });
    }),
);

// A schedule whose time the composer cannot read is refused here, before
// anything is sent: it never turns into publishing now.
const refuseScheduleCmd = Command.make("PostComposer/RefuseSchedule", {}, () =>
  Effect.succeed(ComposerMsg.ScheduleRefused()),
);

// What the model answered: where it wrote, and whether the post now waits
// for an approval.
const savedOf = (postId: string, reply: unknown) =>
  ComposerMsg.Saved({
    awaitsApproval: awaitsApprovalOf(reply),
    postId,
    writes: [...writtenOf(reply)],
  });

const issueComposerCommand = (snapshot: typeof PendingSubmit.Type, workspaceId: string) => {
  const typedPostId = PostId.make(snapshot.postId);
  const typedWorkspaceId = WorkspaceId.make(workspaceId);
  const resolvedOptions = channelOptionsOf(
    snapshot.targets.flatMap((t) =>
      t.platform !== null ? [{ id: t.socialAccountId, platform: t.platform }] : [],
    ),
    snapshot.optionValues,
    undefined,
    new Set(snapshot.aiLabelSettled),
  ).options;
  const typedTargets = snapshot.targets.map((t) => {
    const options = resolvedOptions[t.socialAccountId];

    return {
      ...(options !== undefined ? { options } : {}),
      socialAccountId: SocialAccountId.make(t.socialAccountId),
      targetId: PostTargetId.make(t.targetId),
    };
  });
  const content = contentOfPost(
    toPostContent({
      channelMedia: snapshot.channelMedia,
      channelOverrides: snapshot.channelOverrides,
      mainMedia: snapshot.mainMedia,
      parts: snapshot.parts,
      poll: snapshot.poll,
      selectedChannels: snapshot.targets.map((t) => t.socialAccountId),
      text: snapshot.text,
      title: snapshot.title,
    }),
  );
  const commandId = snapshot.commandId ?? undefined;

  if (snapshot.action === "draft") {
    return PublishingUI.CreatePost.make({
      commandId,
      input: {
        content,
        defaultSignatures: snapshot.defaultSignatures,
        postId: typedPostId,
        shortenLinks: snapshot.shortenLinks,
        targets: typedTargets,
        workspaceId: typedWorkspaceId,
      },
    }).pipe(
      Command.match({
        onFailure: (failure) => ComposerMsg.Failed({ failure }),
        onSuccess: (reply) => savedOf(snapshot.postId, reply),
      }),
    );
  }

  const when = submittedWhenOf(snapshot.action, snapshot.scheduledAt, snapshot.timeZone);

  if (Option.isNone(when)) {
    return refuseScheduleCmd.make({});
  }

  return PublishingUI.SendPost.make({
    commandId,
    input: {
      allowDuplicate: false,
      content,
      defaultSignatures: snapshot.defaultSignatures,
      postId: typedPostId,
      queueId: null,
      shortenLinks: snapshot.shortenLinks,
      targets: typedTargets,
      when: when.value,
      workspaceId: typedWorkspaceId,
    },
  }).pipe(
    Command.match({
      onFailure: (failure) => ComposerMsg.Failed({ failure }),
      onSuccess: (reply) => savedOf(snapshot.postId, reply),
    }),
  );
};

const finishCommittedPost = (
  locale: "en" | "fr",
  workspaceId: string,
  postId: string,
  committed: Committed,
) => {
  const tr = createTranslator(locale);

  return [
    ShowToastCommand.make({
      id: `post-committed-${postId}`,
      title: committedTitleOf(tr, committed),
      type: "success",
    }).pipe(Command.asNoop),
    Router.push(
      AppRoute,
      localizedRouteOf(
        AppRoute.WorkspacePostDetail({
          params: { postId, workspaceId },
        }),
        locale,
      ),
    ).pipe(Command.asNoop),
  ] as const;
};

const mediaStubOf = (assetId: string, altText = "") => ({
  aiGenerated: false,
  altText: altText === "" ? null : altText,
  byteSize: 0,
  contentType: "image/jpeg" as const,
  createdAt: DateTime.makeUnsafe(0),
  dimensions: null,
  durationMs: null,
  fileName: null,
  id: assetId,
  kind: "image" as const,
  pageCount: null,
  status: "ready" as const,
  url: null,
});

const PostTextRef = Html.ref("PostComposer/Text", "textarea");

/**
 * Whether the composer holds unsaved user content (text, title, media, uploads,
 * parts, poll, or per-channel overrides/media). Used by the modal composer to
 * decide between instant close and discard confirmation.
 */
export const isComposerDirty = (model: {
  readonly channelMedia: Readonly<Record<string, readonly MediaAttachment[]>>;
  readonly channelOverrides: Readonly<Record<string, string>>;
  readonly mainMedia: readonly MediaAttachment[];
  readonly parts: readonly PartDraft[];
  readonly poll: PollDraft | null;
  readonly text: string;
  readonly title: string;
  readonly uploads: readonly (typeof ComposerAttachmentSchema.Type)[];
}): boolean =>
  model.text.trim() !== "" ||
  model.title.trim() !== "" ||
  model.mainMedia.length > 0 ||
  model.uploads.length > 0 ||
  model.parts.length > 0 ||
  model.poll !== null ||
  Object.values(model.channelOverrides).some((value) => value.trim() !== "") ||
  Object.values(model.channelMedia).some((attachments) => attachments.length > 0);

/** Events emitted by `PostComposerPage` for modal hosts (`WorkspaceArea`). */
export const PostComposerEvent = UiSchema.TaggedEnum({
  Committed: { postId: Schema.String, toastTitle: Schema.String },
  DirtyChanged: { dirty: Schema.Boolean },
  SubmittingChanged: { submitting: Schema.Boolean },
});

// ---------------------------------------------------------------------------
// PostComposerPage Component
// ---------------------------------------------------------------------------

export const PostComposerPage = Html.component({
  events: PostComposerEvent,
  message: ComposerMsg,
  model: Schema.Struct({
    aiLabelPresetBy: Schema.Array(Schema.String),
    aiLabelSettled: Schema.Array(Schema.String),
    assistantBusy: Schema.Boolean,
    assistantError: Schema.NullOr(Schema.String),
    assistantLanguage: TranslationLanguageSchema,
    assistantMode: AssistantModeSchema,
    assistantOpen: Schema.Boolean,
    assistantPlatform: Schema.NullOr(PlatformName),
    assistantQuotaRefusal: Schema.NullOr(UsageRefusedReasonSchema),
    assistantSubject: Schema.String,
    assistantSuggestion: Schema.NullOr(SuggestionSchema),
    assistantTone: AssistantToneSchema,
    channelMedia: Schema.Record(Schema.String, Schema.Array(AttachmentSchema)),
    channelOverrides: Schema.Record(Schema.String, Schema.String),
    channelSearch: Schema.String,
    datePhrase: Schema.String,
    defaultSignatures: Schema.Boolean,
    failure: Schema.NullOr(ComposerFailure),
    mainMedia: Schema.Array(AttachmentSchema),
    nextLocalSeq: Schema.Int,
    openSelect: Schema.NullOr(Schema.String),
    optionValues: Schema.Record(Schema.String, Schema.Record(Schema.String, OptionValueSchema)),
    parts: Schema.Array(PartDraftSchema),
    pendingSubmit: Schema.NullOr(PendingSubmit),
    poll: Schema.NullOr(PollDraftSchema),
    recentWrites: Schema.Array(WriteSchema),
    scheduledAt: Schema.String,
    scheduleRefused: Schema.Boolean,
    selectedChannels: Schema.Array(Schema.String),
    shortenLinks: Schema.Boolean,
    showPreviews: Schema.Boolean,
    submitting: Schema.Boolean,
    text: Schema.String,
    title: Schema.String,
    uploads: Schema.Array(ComposerAttachmentSchema),
  }),
  name: "PostComposerPage",
  props: Schema.Struct({
    initialChannel: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialDate: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialMedia: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    locale: Schema.Literals(["en", "fr"]),
    permissions: Schema.Array(Schema.String).pipe(Schema.optionalKey),
    presentation: Schema.Literals(["modal", "page"]).pipe(Schema.optionalKey),
    userId: Schema.String.pipe(Schema.optionalKey),
    workspaceId: Schema.String,
  }),
  queries: {
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
  restore: (model) => ({
    ...model,
    assistantBusy: false,
    assistantQuotaRefusal: null,
    openSelect: null,
    submitting: false,
    uploads: model.uploads.filter((att) => att.status !== "uploading"),
  }),
}).make({
  init: ($) => {
    const initChannel = $.props.initialChannel?.trim() ?? "";
    const initMedia = $.props.initialMedia?.trim() ?? "";

    const initial = {
      aiLabelPresetBy: [],
      aiLabelSettled: [],
      assistantBusy: false,
      assistantError: null,
      assistantLanguage: $.props.locale === "fr" ? ("en" as const) : ("fr" as const),
      assistantMode: "rewrite" as const,
      assistantOpen: false,
      assistantPlatform: null,
      assistantQuotaRefusal: null,
      assistantSubject: "",
      assistantSuggestion: null,
      assistantTone: "professional" as const,
      channelMedia: {},
      channelOverrides: {},
      channelSearch: "",
      datePhrase: "",
      defaultSignatures: true,
      failure: null,
      mainMedia: initMedia !== "" ? [{ altText: "", mediaId: initMedia }] : [],
      nextLocalSeq: 1,
      openSelect: null,
      optionValues: {},
      parts: [],
      pendingSubmit: null,
      poll: null,
      recentWrites: [],
      scheduledAt: normalizeInitialDate($.props.initialDate),
      scheduleRefused: false,
      selectedChannels: initChannel !== "" ? [initChannel] : [],
      shortenLinks: false,
      showPreviews: false,
      submitting: false,
      text: "",
      title: "",
      uploads:
        initMedia !== ""
          ? [
              {
                altText: "",
                assetId: initMedia,
                contentType: "image/jpeg",
                error: null,
                fileName: initMedia,
                localId: "att_initial_0",
                status: "ready" as const,
                target: { _tag: "Main" as const },
              },
            ]
          : [],
    };

    // In modal mode `uiComposerDialog` (Kit `Dialog`) focuses `[autofocus]`
    // (`#post-text`) directly while recording the opener for focus restore.
    // On `/posts/new` (full-page mount), focus `#post-text` explicitly so SPA
    // navigation never leaves focus behind on the previous button.
    return $.props.presentation === "modal"
      ? initial
      : $.set(initial).run(HtmlCommand.focus(PostTextRef, (found) => found).pipe(Command.asNoop));
  },
  update: {
    AcceptedAssistantSuggestion: ($) => {
      if ($.model.assistantSuggestion === null) {
        return $.model;
      }

      const wasDirty = isComposerDirty($.model);
      const nextText = acceptedText($.model.text, $.model.assistantSuggestion);
      const nowDirty = isComposerDirty({ ...$.model, text: nextText });
      const tr = createTranslator($.props.locale);

      const next = $.evolve({
        assistantSuggestion: null,
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        text: nextText,
      }).run(
        ShowToastCommand.make({
          id: "assistant-suggestion-accepted",
          title: tr.t("Assistant.accepted"),
          type: "success",
        }).pipe(Command.asNoop),
      );

      return wasDirty === nowDirty
        ? next
        : next.emit(PostComposerEvent.DirtyChanged({ dirty: nowDirty }));
    },
    AddedPart: ($) => {
      if (roomForParts($.model.parts) === 0) {
        return $.model;
      }

      const wasDirty = isComposerDirty($.model);
      const key = `part_${String($.model.nextLocalSeq)}`;
      const nextParts = [...addPart($.model.parts, key)];
      const nowDirty = isComposerDirty({ ...$.model, parts: nextParts });
      const next = $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        nextLocalSeq: $.model.nextLocalSeq + 1,
        parts: nextParts,
      });

      return wasDirty === nowDirty
        ? next
        : next.emit(PostComposerEvent.DirtyChanged({ dirty: nowDirty }));
    },
    AddedPoll: ($) => {
      if ($.model.poll !== null) {
        return $.model;
      }

      const wasDirty = isComposerDirty($.model);
      const next = $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        poll: newPoll(),
      });

      return wasDirty ? next : next.emit(PostComposerEvent.DirtyChanged({ dirty: true }));
    },
    AddedPollChoice: ($) =>
      $.model.poll === null
        ? $.model
        : $.evolve({
            failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
            poll: addChoice($.model.poll),
          }),
    Allocated: ($, { action, postId, targets }) => {
      const pendingSubmit: typeof PendingSubmit.Type = {
        action,
        aiLabelSettled: $.model.aiLabelSettled,
        channelMedia: $.model.channelMedia,
        channelOverrides: $.model.channelOverrides,
        commandId: null,
        defaultSignatures: $.model.defaultSignatures,
        mainMedia: $.model.mainMedia,
        optionValues: $.model.optionValues,
        parts: $.model.parts,
        poll: $.model.poll,
        postId,
        scheduledAt: $.model.scheduledAt,
        shortenLinks: $.model.shortenLinks,
        targets,
        text: $.model.text,
        timeZone: browserTimeZone(),
        title: $.model.title,
      };

      return $.evolve({ pendingSubmit }).run(
        issueComposerCommand(pendingSubmit, $.props.workspaceId),
      );
    },
    AppliedDatePhrase: ($, { value }) =>
      $.evolve({
        datePhrase: "",
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        scheduledAt: value,
        scheduleRefused: false,
      }),
    AppliedSignatureText: ($, { signature }) => {
      const wasDirty = isComposerDirty($.model);
      const signed = withSignatureUnderLastPart(
        {
          overrides: $.model.channelOverrides,
          parts: $.model.parts,
          text: $.model.text,
        },
        undefined,
        signature,
      );
      const nextOverrides = { ...signed.overrides };
      const nextParts = [...signed.parts];
      const nowDirty = isComposerDirty({
        ...$.model,
        channelOverrides: nextOverrides,
        parts: nextParts,
        text: signed.text,
      });

      const next = $.evolve({
        channelOverrides: nextOverrides,
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        parts: nextParts,
        text: signed.text,
      });

      return wasDirty === nowDirty
        ? next
        : next.emit(PostComposerEvent.DirtyChanged({ dirty: nowDirty }));
    },
    AssistantFailed: ($, { reason, usageRefusal }) =>
      $.evolve({
        assistantBusy: false,
        assistantError: usageRefusal === null ? reason : null,
        assistantQuotaRefusal: usageRefusal,
      }),
    AssistantQuotaCapSavedAndRetry: ($) => {
      const inputText = $.model.assistantMode === "write" ? $.model.assistantSubject : $.model.text;

      return $.evolve({
        assistantBusy: true,
        assistantError: null,
        assistantQuotaRefusal: null,
        assistantSuggestion: null,
      }).run(
        RequestAssistantSuggestionCmd.make({
          language: $.model.assistantLanguage,
          mode: $.model.assistantMode,
          platform: $.model.assistantPlatform,
          showsMedia: $.model.mainMedia.length > 0,
          text: inputText,
          tone: $.model.assistantTone,
          workspaceId: $.props.workspaceId,
        }).pipe(
          Command.map((res) =>
            res._tag === "Suggested"
              ? ComposerMsg.AssistantSuggested({ suggestion: res.suggestion })
              : ComposerMsg.AssistantFailed({
                  reason: res.reason,
                  usageRefusal: res.usageRefusal,
                }),
          ),
        ),
      );
    },
    AssistantQuotaDialogClosed: ($) => $.evolve({ assistantQuotaRefusal: null }),
    AssistantSuggested: ($, { suggestion }) =>
      $.evolve({ assistantBusy: false, assistantError: null, assistantSuggestion: suggestion }),
    ChangedAssistantLanguage: ($, { language }) =>
      $.evolve({ assistantLanguage: language, openSelect: null }),
    ChangedAssistantMode: ($, { mode }) =>
      $.evolve({
        assistantError: null,
        assistantMode: mode,
        assistantSuggestion: null,
        openSelect: null,
      }),
    ChangedAssistantPlatform: ($, { platform }) =>
      $.evolve({ assistantPlatform: platform, openSelect: null }),
    ChangedAssistantSubject: ($, { subject }) => $.evolve({ assistantSubject: subject }),
    ChangedAssistantTone: ($, { tone }) => $.evolve({ assistantTone: tone, openSelect: null }),
    ChangedAttachmentAlt: ($, { channelId, mediaId, partKey, value }) => {
      const clearFailure = isUnknownComposerFailure($.model.failure) ? $.model.failure : null;

      if (channelId !== null) {
        const current = $.model.channelMedia[channelId] ?? [];

        return $.evolve({
          channelMedia: withChannelMedia(
            $.model.channelMedia,
            channelId,
            describe(current, mediaId, value),
          ),
          failure: clearFailure,
        });
      }

      if (partKey !== null) {
        const part = $.model.parts.find((p) => p.key === partKey);

        if (part === undefined) {
          return $.model;
        }

        return $.evolve({
          failure: clearFailure,
          parts: [
            ...updatePart($.model.parts, partKey, { media: describe(part.media, mediaId, value) }),
          ],
        });
      }

      return $.evolve({
        failure: clearFailure,
        mainMedia: [...describe($.model.mainMedia, mediaId, value)],
        uploads: $.model.uploads.map((att) =>
          att.assetId === mediaId ? { ...att, altText: value } : att,
        ),
      });
    },
    ChangedChannelOverride: ($, { channelId, value }) => {
      const wasDirty = isComposerDirty($.model);
      const nextOverrides = { ...$.model.channelOverrides, [channelId]: value };
      const nowDirty = isComposerDirty({ ...$.model, channelOverrides: nextOverrides });
      const next = $.evolve({
        channelOverrides: nextOverrides,
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
      });

      return wasDirty === nowDirty
        ? next
        : next.emit(PostComposerEvent.DirtyChanged({ dirty: nowDirty }));
    },
    ChangedChannelSearch: ($, { value }) => $.evolve({ channelSearch: value }),
    ChangedDatePhrase: ($, { value }) => $.evolve({ datePhrase: value }),
    ChangedOptionValue: ($, { channelId, name, platform, value }) => {
      const current = $.model.optionValues[channelId] ?? initialValues(platform);
      const nextValues = withValue(platform, current, name, value ?? undefined);
      const settled = labelledFor(
        { id: channelId, platform },
        $.model.optionValues,
        nextValues,
        new Set($.model.aiLabelSettled),
      );

      return $.evolve({
        aiLabelSettled: [...settled],
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        openSelect: null,
        optionValues: {
          ...$.model.optionValues,
          [channelId]: nextValues,
        },
      });
    },
    ChangedPartDelay: ($, { delaySeconds, key }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        openSelect: null,
        parts: [...updatePart($.model.parts, key, { delaySeconds })],
      }),
    ChangedPartOverride: ($, { channelId, key, value }) => {
      const part = $.model.parts.find((p) => p.key === key);

      if (part === undefined) {
        return $.model;
      }

      const exists = part.overrides.some((o) => o.channelId === channelId);
      const nextOverrides: readonly TextOverride[] = exists
        ? withPartOverride(part.overrides, channelId, value)
        : [...part.overrides, { channelId, text: value }];

      return $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        parts: [...updatePart($.model.parts, key, { overrides: nextOverrides })],
      });
    },
    ChangedPartText: ($, { key, value }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        parts: [...updatePart($.model.parts, key, { text: value })],
      }),
    ChangedPollChoice: ($, { index, value }) =>
      $.model.poll === null
        ? $.model
        : $.evolve({
            failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
            poll: changeChoice($.model.poll, index, value),
          }),
    ChangedPollDuration: ($, { durationMinutes }) =>
      $.model.poll === null
        ? $.evolve({ openSelect: null })
        : $.evolve({
            failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
            openSelect: null,
            poll: { ...$.model.poll, durationMinutes },
          }),
    ChangedScheduledAt: ($, { value }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        scheduledAt: value,
        scheduleRefused: false,
      }),
    ChangedText: ($, { value }) => {
      const wasDirty = isComposerDirty($.model);
      const nowDirty = isComposerDirty({ ...$.model, text: value });
      const next = $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        text: value,
      });

      return wasDirty === nowDirty
        ? next
        : next.emit(PostComposerEvent.DirtyChanged({ dirty: nowDirty }));
    },
    ChangedTitle: ($, { value }) => {
      const wasDirty = isComposerDirty($.model);
      const nowDirty = isComposerDirty({ ...$.model, title: value });
      const next = $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        title: value,
      });

      return wasDirty === nowDirty
        ? next
        : next.emit(PostComposerEvent.DirtyChanged({ dirty: nowDirty }));
    },
    ChoseMediaFiles: ($, { channelId, files, partKey }) => {
      if (files.length === 0) {
        return $.model;
      }

      const currentMedia =
        channelId !== null
          ? ($.model.channelMedia[channelId] ?? [])
          : partKey !== null
            ? ($.model.parts.find((p) => p.key === partKey)?.media ?? [])
            : $.model.mainMedia;

      const available = roomLeft(currentMedia);
      const accepted = files.slice(0, available);

      if (accepted.length === 0) {
        return $.model;
      }

      const target =
        channelId !== null
          ? { _tag: "Channel" as const, channelId }
          : partKey !== null
            ? { _tag: "Part" as const, partKey }
            : { _tag: "Main" as const };

      const baseSeq = $.model.nextLocalSeq;
      const entries = accepted.map((file, idx) => ({
        file,
        item: {
          altText: "",
          assetId: null,
          contentType: file.type || "application/octet-stream",
          error: null,
          fileName: file.name,
          localId: `att_${String(baseSeq + idx)}`,
          status: "uploading" as const,
          target,
        },
      }));

      const wasDirty = isComposerDirty($.model);
      const nextUploads = [...$.model.uploads, ...entries.map((e) => e.item)];
      const next = $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        nextLocalSeq: baseSeq + accepted.length,
        uploads: nextUploads,
      }).run(
        ...entries.map((e) =>
          UploadMediaFileCommand.make({
            file: e.file,
            workspaceId: $.props.workspaceId,
          }).pipe(
            Command.match({
              onFailure: (message) =>
                ComposerMsg.MediaUploadFailed({ localId: e.item.localId, message }),
              onSuccess: ({ assetId }) =>
                ComposerMsg.MediaUploaded({ assetId, localId: e.item.localId }),
            }),
          ),
        ),
      );

      return wasDirty ? next : next.emit(PostComposerEvent.DirtyChanged({ dirty: true }));
    },
    ClearedChannels: ($) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        selectedChannels: [],
      }),
    ClickedPublishNow: ($) => {
      if ($.model.submitting || $.model.uploads.some((att) => att.status === "uploading")) {
        return $.model;
      }

      if (
        $.model.pendingSubmit !== null &&
        $.model.pendingSubmit.commandId !== null &&
        matchesPendingSubmit("publishNow", $.model, $.model.pendingSubmit)
      ) {
        return $.evolve({ failure: null, submitting: true })
          .emit(PostComposerEvent.SubmittingChanged({ submitting: true }))
          .run(issueComposerCommand($.model.pendingSubmit, $.props.workspaceId));
      }

      const rosterAccounts = Option.match(AsyncResult.value($.queries.roster), {
        onNone: () => [],
        onSome: ({ state }) =>
          Option.match(state, {
            onNone: () => [],
            onSome: (s) =>
              Object.entries(s.accounts).flatMap(([id, info]) =>
                isPlatform(info.platform) ? [{ id, platform: info.platform }] : [],
              ),
          }),
      });
      const optsState = channelOptionsOf(
        rosterAccounts.filter((a) => $.model.selectedChannels.includes(a.id)),
        $.model.optionValues,
        undefined,
        new Set($.model.aiLabelSettled),
      );

      if (optsState.problems.length > 0) {
        return $.model;
      }

      const platformMap = new Map(rosterAccounts.map((a) => [a.id, a.platform]));

      return $.evolve({ failure: null, pendingSubmit: null, submitting: true })
        .emit(PostComposerEvent.SubmittingChanged({ submitting: true }))
        .run(
          allocatePostIdsCmd.make({
            action: "publishNow",
            channels: $.model.selectedChannels.map((socialAccountId) => ({
              platform: platformMap.get(socialAccountId) ?? null,
              socialAccountId,
            })),
          }),
        );
    },
    ClickedRemoveAttachment: ($, { channelId, localId, mediaId, partKey }) => {
      const wasDirty = isComposerDirty($.model);
      const clearFailure = isUnknownComposerFailure($.model.failure) ? $.model.failure : null;
      const nextUploads = $.model.uploads.filter(
        (att) =>
          (localId === null || att.localId !== localId) &&
          (mediaId === null || att.assetId !== mediaId),
      );

      if (mediaId === null) {
        const nowDirty = isComposerDirty({ ...$.model, uploads: nextUploads });
        const next = $.evolve({ failure: clearFailure, uploads: nextUploads });

        return wasDirty === nowDirty
          ? next
          : next.emit(PostComposerEvent.DirtyChanged({ dirty: nowDirty }));
      }

      if (channelId !== null) {
        const current = $.model.channelMedia[channelId] ?? [];
        const nextChannelMedia = withChannelMedia(
          $.model.channelMedia,
          channelId,
          detach(current, mediaId),
        );
        const nowDirty = isComposerDirty({
          ...$.model,
          channelMedia: nextChannelMedia,
          uploads: nextUploads,
        });
        const next = $.evolve({
          channelMedia: nextChannelMedia,
          failure: clearFailure,
          uploads: nextUploads,
        });

        return wasDirty === nowDirty
          ? next
          : next.emit(PostComposerEvent.DirtyChanged({ dirty: nowDirty }));
      }

      if (partKey !== null) {
        const part = $.model.parts.find((p) => p.key === partKey);

        if (part === undefined) {
          const nowDirty = isComposerDirty({ ...$.model, uploads: nextUploads });
          const next = $.evolve({ failure: clearFailure, uploads: nextUploads });

          return wasDirty === nowDirty
            ? next
            : next.emit(PostComposerEvent.DirtyChanged({ dirty: nowDirty }));
        }

        const nextParts = [
          ...updatePart($.model.parts, partKey, { media: detach(part.media, mediaId) }),
        ];
        const nowDirty = isComposerDirty({ ...$.model, parts: nextParts, uploads: nextUploads });
        const next = $.evolve({
          failure: clearFailure,
          parts: nextParts,
          uploads: nextUploads,
        });

        return wasDirty === nowDirty
          ? next
          : next.emit(PostComposerEvent.DirtyChanged({ dirty: nowDirty }));
      }

      const nextMainMedia = [...detach($.model.mainMedia, mediaId)];
      const nowDirty = isComposerDirty({
        ...$.model,
        mainMedia: nextMainMedia,
        uploads: nextUploads,
      });
      const next = $.evolve({
        failure: clearFailure,
        mainMedia: nextMainMedia,
        uploads: nextUploads,
      });

      return wasDirty === nowDirty
        ? next
        : next.emit(PostComposerEvent.DirtyChanged({ dirty: nowDirty }));
    },
    ClickedRetry: ($, { commandId }) => {
      if ($.model.submitting || $.model.pendingSubmit === null) {
        return $.model;
      }

      const retrySubmit: typeof PendingSubmit.Type = {
        ...$.model.pendingSubmit,
        commandId,
      };

      return $.evolve({ failure: null, pendingSubmit: retrySubmit, submitting: true })
        .emit(PostComposerEvent.SubmittingChanged({ submitting: true }))
        .run(issueComposerCommand(retrySubmit, $.props.workspaceId));
    },
    ClickedRunAssistant: ($) => {
      if ($.model.assistantBusy) {
        return $.model;
      }

      const inputText = $.model.assistantMode === "write" ? $.model.assistantSubject : $.model.text;

      return $.evolve({
        assistantBusy: true,
        assistantError: null,
        assistantSuggestion: null,
      }).run(
        RequestAssistantSuggestionCmd.make({
          language: $.model.assistantLanguage,
          mode: $.model.assistantMode,
          platform: $.model.assistantPlatform,
          showsMedia: $.model.mainMedia.length > 0,
          text: inputText,
          tone: $.model.assistantTone,
          workspaceId: $.props.workspaceId,
        }).pipe(
          Command.map((res) =>
            res._tag === "Suggested"
              ? ComposerMsg.AssistantSuggested({ suggestion: res.suggestion })
              : ComposerMsg.AssistantFailed({
                  reason: res.reason,
                  usageRefusal: res.usageRefusal,
                }),
          ),
        ),
      );
    },
    ClickedSaveDraft: ($) => {
      if ($.model.submitting || $.model.uploads.some((att) => att.status === "uploading")) {
        return $.model;
      }

      if (
        $.model.pendingSubmit !== null &&
        $.model.pendingSubmit.commandId !== null &&
        matchesPendingSubmit("draft", $.model, $.model.pendingSubmit)
      ) {
        return $.evolve({ failure: null, submitting: true })
          .emit(PostComposerEvent.SubmittingChanged({ submitting: true }))
          .run(issueComposerCommand($.model.pendingSubmit, $.props.workspaceId));
      }

      const rosterAccounts = Option.match(AsyncResult.value($.queries.roster), {
        onNone: () => [],
        onSome: ({ state }) =>
          Option.match(state, {
            onNone: () => [],
            onSome: (s) =>
              Object.entries(s.accounts).flatMap(([id, info]) =>
                isPlatform(info.platform) ? [{ id, platform: info.platform }] : [],
              ),
          }),
      });
      const platformMap = new Map(rosterAccounts.map((a) => [a.id, a.platform]));

      return $.evolve({ failure: null, pendingSubmit: null, submitting: true })
        .emit(PostComposerEvent.SubmittingChanged({ submitting: true }))
        .run(
          allocatePostIdsCmd.make({
            action: "draft",
            channels: $.model.selectedChannels.map((socialAccountId) => ({
              platform: platformMap.get(socialAccountId) ?? null,
              socialAccountId,
            })),
          }),
        );
    },
    ClickedSchedule: ($) => {
      if ($.model.submitting || $.model.uploads.some((att) => att.status === "uploading")) {
        return $.model;
      }

      if (Option.isNone(scheduledWhen($.model.scheduledAt))) {
        return $.evolve({ scheduleRefused: true });
      }

      if (
        $.model.pendingSubmit !== null &&
        $.model.pendingSubmit.commandId !== null &&
        matchesPendingSubmit("schedule", $.model, $.model.pendingSubmit)
      ) {
        return $.evolve({ failure: null, submitting: true })
          .emit(PostComposerEvent.SubmittingChanged({ submitting: true }))
          .run(issueComposerCommand($.model.pendingSubmit, $.props.workspaceId));
      }

      const rosterAccounts = Option.match(AsyncResult.value($.queries.roster), {
        onNone: () => [],
        onSome: ({ state }) =>
          Option.match(state, {
            onNone: () => [],
            onSome: (s) =>
              Object.entries(s.accounts).flatMap(([id, info]) =>
                isPlatform(info.platform) ? [{ id, platform: info.platform }] : [],
              ),
          }),
      });
      const optsState = channelOptionsOf(
        rosterAccounts.filter((a) => $.model.selectedChannels.includes(a.id)),
        $.model.optionValues,
        undefined,
        new Set($.model.aiLabelSettled),
      );

      if (optsState.problems.length > 0) {
        return $.model;
      }

      const platformMap = new Map(rosterAccounts.map((a) => [a.id, a.platform]));

      return $.evolve({ failure: null, pendingSubmit: null, submitting: true })
        .emit(PostComposerEvent.SubmittingChanged({ submitting: true }))
        .run(
          allocatePostIdsCmd.make({
            action: "schedule",
            channels: $.model.selectedChannels.map((socialAccountId) => ({
              platform: platformMap.get(socialAccountId) ?? null,
              socialAccountId,
            })),
          }),
        );
    },
    ClosedSelect: ($, { id }) =>
      $.model.openSelect === id ? $.evolve({ openSelect: null }) : $.model,
    CopiedOptionsToSiblings: ($, { fromChannelId, platform, targetIds }) => {
      const fromValues = $.model.optionValues[fromChannelId] ?? initialValues(platform);
      const nextOptionValues = { ...$.model.optionValues };

      for (const targetId of targetIds) {
        nextOptionValues[targetId] = copiedOptions(
          platform,
          fromValues,
          nextOptionValues[targetId],
        );
      }

      const tr = createTranslator($.props.locale);

      return $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        optionValues: nextOptionValues,
      }).run(
        ShowToastCommand.make({
          id: `options-copied-${fromChannelId}`,
          title: tr.t("Posts.Composer.optionsCopied", {
            count: targetIds.length,
            platform: tr.t("Posts.platform", { platform }),
          }),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    DiscardedAssistantSuggestion: ($) => $.evolve({ assistantSuggestion: null }),
    DroppedPartOverride: ($, { channelId, key }) => {
      const part = $.model.parts.find((p) => p.key === key);

      if (part === undefined) {
        return $.model;
      }

      return $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        parts: [
          ...updatePart($.model.parts, key, {
            overrides: withPartOverride(part.overrides, channelId, null),
          }),
        ],
      });
    },
    Failed: ($, { failure }) => {
      const doneSubmitting = $.model.submitting
        ? [PostComposerEvent.SubmittingChanged({ submitting: false })]
        : [];

      if (failure._tag === "TimedOut") {
        const committed = $.model.pendingSubmit;

        if (committed === null) {
          return $.evolve({
            failure,
            pendingSubmit: null,
            submitting: false,
          }).emit(...doneSubmitting);
        }

        // Committed, but its answer was lost: whether it waits for an
        // approval is unknown, so the toast tells what was asked.
        const committedMeta: Committed = {
          action: committed.action,
          awaitsApproval: false,
          scheduledAt: committed.scheduledAt,
          timeZone: committed.timeZone,
        };
        const tr = createTranslator($.props.locale);

        if ($.props.presentation === "modal") {
          return $.evolve({
            failure: null,
            pendingSubmit: null,
            submitting: false,
          }).emit(
            ...doneSubmitting,
            PostComposerEvent.Committed({
              postId: committed.postId,
              toastTitle: committedTitleOf(tr, committedMeta),
            }),
          );
        }

        return $.evolve({
          failure: null,
          pendingSubmit: null,
          submitting: false,
        })
          .emit(...doneSubmitting)
          .run(
            ...finishCommittedPost(
              $.props.locale,
              $.props.workspaceId,
              committed.postId,
              committedMeta,
            ),
          );
      }

      if (failure._tag === "Unknown" && $.model.pendingSubmit !== null) {
        return $.evolve({
          failure,
          pendingSubmit: {
            ...$.model.pendingSubmit,
            commandId: failure.commandId,
          },
          submitting: false,
        }).emit(...doneSubmitting);
      }

      return $.evolve({
        failure,
        pendingSubmit: null,
        submitting: false,
      }).emit(...doneSubmitting);
    },
    MediaUploaded: ($, { assetId, localId }) => {
      const item = $.model.uploads.find((att) => att.localId === localId);
      const nextUploads = $.model.uploads.map((att) =>
        att.localId === localId ? { ...att, assetId, error: null, status: "ready" as const } : att,
      );

      if (item === undefined) {
        return $.evolve({ uploads: nextUploads });
      }

      const stub = mediaStubOf(assetId, item.altText);

      if (item.target._tag === "Channel") {
        const current = $.model.channelMedia[item.target.channelId] ?? [];

        return $.evolve({
          channelMedia: withChannelMedia(
            $.model.channelMedia,
            item.target.channelId,
            attach(current, [stub]),
          ),
          uploads: nextUploads,
        });
      }

      if (item.target._tag === "Part") {
        const { partKey } = item.target;
        const part = $.model.parts.find((p) => p.key === partKey);

        if (part === undefined) {
          return $.evolve({ uploads: nextUploads });
        }

        return $.evolve({
          parts: [
            ...updatePart($.model.parts, partKey, {
              media: attach(part.media, [stub]),
            }),
          ],
          uploads: nextUploads,
        });
      }

      return $.evolve({
        mainMedia: [...attach($.model.mainMedia, [stub])],
        uploads: nextUploads,
      });
    },
    MediaUploadFailed: ($, { localId, message }) =>
      $.evolve({
        uploads: $.model.uploads.map((att) =>
          att.localId === localId ? { ...att, error: message, status: "failed" as const } : att,
        ),
      }),
    MovedAttachment: ($, { channelId, mediaId, offset, partKey }) => {
      const clearFailure = isUnknownComposerFailure($.model.failure) ? $.model.failure : null;

      if (channelId !== null) {
        const current = $.model.channelMedia[channelId] ?? [];

        return $.evolve({
          channelMedia: withChannelMedia(
            $.model.channelMedia,
            channelId,
            moveAttachment(current, mediaId, offset),
          ),
          failure: clearFailure,
        });
      }

      if (partKey !== null) {
        const part = $.model.parts.find((p) => p.key === partKey);

        if (part === undefined) {
          return $.model;
        }

        return $.evolve({
          failure: clearFailure,
          parts: [
            ...updatePart($.model.parts, partKey, {
              media: moveAttachment(part.media, mediaId, offset),
            }),
          ],
        });
      }

      return $.evolve({
        failure: clearFailure,
        mainMedia: [...moveAttachment($.model.mainMedia, mediaId, offset)],
      });
    },
    MovedPart: ($, { key, offset }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        parts: [...movePart($.model.parts, key, offset)],
      }),
    OpenedSelect: ($, { id }) => $.evolve({ openSelect: id }),
    RemovedPart: ($, { key }) => {
      const wasDirty = isComposerDirty($.model);
      const nextParts = [...removePart($.model.parts, key)];
      const nowDirty = isComposerDirty({ ...$.model, parts: nextParts });
      const next = $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        parts: nextParts,
      });

      return wasDirty === nowDirty
        ? next
        : next.emit(PostComposerEvent.DirtyChanged({ dirty: nowDirty }));
    },
    RemovedPoll: ($) => {
      const wasDirty = isComposerDirty($.model);
      const nowDirty = isComposerDirty({ ...$.model, poll: null });
      const next = $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        poll: null,
      });

      return wasDirty === nowDirty
        ? next
        : next.emit(PostComposerEvent.DirtyChanged({ dirty: nowDirty }));
    },
    RemovedPollChoice: ($, { index }) =>
      $.model.poll === null
        ? $.model
        : $.evolve({
            failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
            poll: removeChoice($.model.poll, index),
          }),
    ResetChannelOverride: ($, { channelId }) => {
      const wasDirty = isComposerDirty($.model);
      const rest = Object.fromEntries(
        Object.entries($.model.channelOverrides).filter(([id]) => id !== channelId),
      );
      const nowDirty = isComposerDirty({ ...$.model, channelOverrides: rest });
      const next = $.evolve({
        channelOverrides: rest,
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
      });

      return wasDirty === nowDirty
        ? next
        : next.emit(PostComposerEvent.DirtyChanged({ dirty: nowDirty }));
    },
    // Nothing was sent: the person's text and time stay as they are.
    ScheduleRefused: ($) => {
      const next = $.evolve({ scheduleRefused: true, submitting: false });

      return $.model.submitting
        ? next.emit(PostComposerEvent.SubmittingChanged({ submitting: false }))
        : next;
    },
    Saved: ($, { awaitsApproval, postId, writes }) => {
      const doneSubmitting = $.model.submitting
        ? [PostComposerEvent.SubmittingChanged({ submitting: false })]
        : [];
      const nextWrites: readonly Write[] = withWrites($.model.recentWrites, writes);
      // Read before it is cleared: the toast tells what was sent.
      const sent = $.model.pendingSubmit;
      const committedMeta: Committed = {
        action: sent?.action ?? "draft",
        awaitsApproval,
        scheduledAt: sent?.scheduledAt ?? "",
        timeZone: sent?.timeZone ?? browserTimeZone(),
      };
      const tr = createTranslator($.props.locale);

      if ($.props.presentation === "modal") {
        return $.evolve({
          failure: null,
          pendingSubmit: null,
          recentWrites: [...nextWrites],
          submitting: false,
        }).emit(
          ...doneSubmitting,
          PostComposerEvent.Committed({
            postId,
            toastTitle: committedTitleOf(tr, committedMeta),
          }),
        );
      }

      return $.evolve({
        failure: null,
        pendingSubmit: null,
        recentWrites: [...nextWrites],
        submitting: false,
      })
        .emit(...doneSubmitting)
        .run(...finishCommittedPost($.props.locale, $.props.workspaceId, postId, committedMeta));
    },
    SelectedAllChannels: ($, { ids }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        selectedChannels: [...ids],
      }),
    ToggledAssistant: ($) => $.evolve({ assistantOpen: !$.model.assistantOpen }),
    ToggledChannel: ($, { accountId, checked }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        selectedChannels: checked
          ? [...new Set([...$.model.selectedChannels, accountId])]
          : $.model.selectedChannels.filter((id) => id !== accountId),
      }),
    ToggledChannelOwnMedia: ($, { channelId, enabled }) => {
      const wasDirty = isComposerDirty($.model);
      const nextChannelMedia = withChannelMedia(
        $.model.channelMedia,
        channelId,
        enabled ? [] : undefined,
      );
      const nowDirty = isComposerDirty({ ...$.model, channelMedia: nextChannelMedia });
      const next = $.evolve({
        channelMedia: nextChannelMedia,
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
      });

      return wasDirty === nowDirty
        ? next
        : next.emit(PostComposerEvent.DirtyChanged({ dirty: nowDirty }));
    },
    ToggledDefaultSignatures: ($, { enabled }) =>
      $.evolve({
        defaultSignatures: enabled,
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
      }),
    ToggledPlatformGroup: ($, { ids }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        selectedChannels: [...ids],
      }),
    ToggledPollMultiple: ($, { multipleChoice }) =>
      $.model.poll === null
        ? $.model
        : $.evolve({
            failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
            poll: { ...$.model.poll, multipleChoice },
          }),
    ToggledPreviews: ($) => $.evolve({ showPreviews: !$.model.showPreviews }),
    ToggledShortenLinks: ($, { enabled }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        shortenLinks: enabled,
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    const channels = Option.match(AsyncResult.value(h.queries.roster), {
      onNone: () => [],
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => [],
          onSome: (s) =>
            Object.entries(s.accounts)
              .map(([socialAccountId, info]) => ({ ...info, socialAccountId }))
              .filter((a) => a.status === "active"),
        }),
    });

    const selectedChannelRows = channels.filter((ch) =>
      model.selectedChannels.includes(ch.socialAccountId),
    );
    const knownAccounts = postableAccounts(
      channels.map((ch) => ({
        id: ch.socialAccountId,
        login: ch.login ?? null,
        platform: ch.platform,
        status: ch.status,
      })),
    );
    const platformChannels = selectedChannelRows.flatMap((ch) =>
      isPlatform(ch.platform)
        ? [
            {
              handle: ch.handle ?? ch.platform,
              id: ch.socialAccountId,
              platform: ch.platform,
            },
          ]
        : [],
    );

    const socialChannels: readonly SocialChannel[] = channels.flatMap((ch) =>
      isPlatform(ch.platform)
        ? [
            {
              avatarUrl: ch.avatarUrl ?? null,
              displayName: ch.displayName ?? null,
              handle: ch.handle ?? ch.platform,
              id: ch.socialAccountId,
              label: ch.label ?? null,
              login: ch.login ?? null,
              platform: ch.platform,
              status:
                ch.status === "active"
                  ? ("active" as const)
                  : ch.status === "disabled"
                    ? ("disabled" as const)
                    : ("reconnectNeeded" as const),
            },
          ]
        : [],
    );

    const visibleChannels =
      model.channelSearch.trim() === ""
        ? socialChannels
        : socialChannels.filter((ch) =>
            answersSearch(
              ch,
              tr.t("Posts.platform", { platform: ch.platform }),
              model.channelSearch,
            ),
          );
    const channelGroups = platformGroupsOf(visibleChannels);
    const showChannelSearch = offersSearch(socialChannels);

    const uploadMetaByAsset = new Map(
      model.uploads
        .filter((u): u is typeof u & { readonly assetId: string } => u.assetId !== null)
        .map((u) => [u.assetId, u]),
    );

    const attachedMediaOf = (list: readonly MediaAttachment[]): readonly AttachedMedia[] =>
      list.map((att) => {
        const meta = uploadMetaByAsset.get(att.mediaId);
        const mediaObj = mediaStubOf(att.mediaId, att.altText);

        return {
          altText: att.altText,
          media: Option.some(
            meta === undefined
              ? mediaObj
              : {
                  ...mediaObj,
                  contentType: meta.contentType.startsWith("video/")
                    ? ("video/mp4" as const)
                    : ("image/jpeg" as const),
                  fileName: meta.fileName,
                  kind: meta.contentType.startsWith("video/")
                    ? ("video" as const)
                    : ("image" as const),
                },
          ),
          mediaId: att.mediaId,
        };
      });

    const mainAttachedMedia = attachedMediaOf(model.mainMedia);
    const mainMediaKinds = mediaKindsOf(mainAttachedMedia);
    const capabilities = capabilitiesOf({
      permissions: h.props.permissions ?? [
        "post:create",
        "post:update",
        "post:schedule",
        "post:delete",
      ],
      post: undefined,
      saved: false,
      userId: h.props.userId ?? "current-user",
    });

    const aiPreset = presetAiLabels({
      channels: platformChannels,
      labelled: new Set(model.aiLabelSettled),
      madeByAi: false,
      values: model.optionValues,
      writable: capabilities.canWrite,
    });
    const effectiveOptionValues = aiPreset.values;
    const channelOptionsState = channelOptionsOf(
      platformChannels,
      effectiveOptionValues,
      mainMediaKinds,
      aiPreset.labelled,
    );

    const postContent = toPostContent({
      channelMedia: model.channelMedia,
      channelOverrides: model.channelOverrides,
      mainMedia: model.mainMedia,
      parts: model.parts,
      poll: model.poll,
      selectedChannels: model.selectedChannels,
      text: model.text,
      title: model.title,
    });
    const domainContent = contentOfPost(postContent);
    const draftTargets = Object.fromEntries(
      model.selectedChannels.map((accountId) => {
        const opt = channelOptionsState.options[accountId];

        return [
          accountId,
          {
            ...(opt !== undefined ? { options: opt } : {}),
            socialAccountId: SocialAccountId.make(accountId),
            targetId: PostTargetId.make(`preview_${accountId}`),
          },
        ] as const;
      }),
    );
    const draftForRules: PublishingDraft = {
      accounts: model.selectedChannels,
      parts: domainContent.parts,
      poll: domainContent.poll,
      targets: draftTargets,
    };
    const textCounts = countsOf(draftForRules, knownAccounts);
    const knownFiles = readyFiles(
      mainAttachedMedia.flatMap((att) =>
        Option.match(att.media, {
          onNone: () => [],
          onSome: (m) => [
            {
              byteSize: m.byteSize,
              contentType: m.contentType,
              durationMs: m.durationMs,
              height: m.dimensions?.height ?? null,
              id: m.id,
              ready: m.status === "ready",
              width: m.dimensions?.width ?? null,
            },
          ],
        }),
      ),
    );
    const clientViolations = problemsOf(
      draftForRules,
      { files: knownFiles, socialAccounts: knownAccounts },
      () => "preview_tgt",
    );
    const previewAnswer = previewAnswerOf(
      {
        content: domainContent,
        targets: Object.values(draftTargets),
      },
      (channelId): Platform | undefined =>
        platformChannels.find((ch) => ch.id === channelId)?.platform,
      { violations: clientViolations },
    );

    const byChannel = {
      channelIds: model.selectedChannels,
      channelMedia: model.channelMedia,
      overrides: model.channelOverrides,
      text: postContent.text,
    };
    const waitingForTextChannels = mediaWaitingForText(byChannel);
    const unwritten = isUnwritten(byChannel, model.mainMedia);

    const allTexts = [
      postContent.text,
      ...Object.values(model.channelOverrides),
      ...model.parts.flatMap((part) => [part.text, ...part.overrides.map((o) => o.text)]),
    ];
    const badLinks = [...new Set(allTexts.flatMap((text) => suspiciousLinks(text)))];
    const shortLinksStats = shortenedCount(
      allTexts,
      platformChannels.map((ch) => ch.platform),
      { base: shortAddressesBase(), codeLength: 7 },
    );

    const mediaCountOn = (channelId: string): number =>
      (model.channelMedia[channelId] ?? model.mainMedia).length;
    const pollOk = pollFitsOn(
      platformChannels,
      model.poll ?? undefined,
      mediaCountOn,
      (channelId) => channelOptionsState.options[channelId],
    );
    const partsOk = partsFitOn(
      platformChannels,
      model.parts,
      (channelId) => channelOptionsState.options[channelId],
      (ch) => Option.getOrElse(takesParts(abilityOf([], ch.id)), () => true),
    );
    const overCountAccounts = new Set(textCounts.filter((c) => c.over).map((c) => c.account));
    const hasOptionProblems = channelOptionsState.problems.length > 0;
    const hasUploading = model.uploads.some((att) => att.status === "uploading");
    const hasScheduleTime = Option.isSome(scheduledWhen(model.scheduledAt));
    const showsScheduleProblem =
      model.scheduleRefused || (model.scheduledAt.trim() !== "" && !hasScheduleTime);
    const whenInput = uiInput(h, {
      ...scheduleBoundsOf(DateTime.nowUnsafe(), browserTimeZone()),
      ariaLabel: tr.t("Posts.Composer.scheduleLegend"),
      invalid: showsScheduleProblem,
      onUpdate: (value) => ComposerMsg.ChangedScheduledAt({ value }),
      size: "xs",
      type: "datetime-local",
      value: model.scheduledAt,
    });

    const labelOfChannel = (channelId: string): string => {
      const found = channels.find((ch) => ch.socialAccountId === channelId);

      return found?.handle ?? found?.platform ?? channelId;
    };

    const renderAttachmentRow = (
      att: MediaAttachment,
      index: number,
      total: number,
      scope: { readonly channelId: string | null; readonly partKey: string | null },
    ) => {
      const meta = uploadMetaByAsset.get(att.mediaId);
      const name = meta?.fileName || att.mediaId;
      const isImage = meta === undefined || meta.contentType.startsWith("image/");

      return h.div
        .key(`${scope.channelId ?? scope.partKey ?? "main"}-${att.mediaId}`)
        .class("hairline rounded-card flex flex-col gap-2 bg-surface-1 px-3 py-2.5 text-ui-xs")
        .children(
          h.div.class("flex items-center justify-between gap-2").children(
            h.div
              .class("flex min-w-0 items-center gap-2")
              .children(
                h.span
                  .class("truncate font-medium text-foreground")
                  .children(
                    name || `${tr.t("Media.library.kind", { kind: "image" })} ${String(index + 1)}`,
                  ),
                uiBadge(h, tr.t("Media.uploader.phase.done"), "outline"),
                isImage &&
                  lacksAltText(att) &&
                  uiBadge(h, tr.t("Media.uploader.altText"), "secondary"),
              ),
            h.div.class("flex shrink-0 items-center gap-1").children(
              index > 0 &&
                uiButton(h, {
                  ariaLabel: tr.t("Posts.Parts.moveEarlier", { position: index + 1 }),
                  onPress: ComposerMsg.MovedAttachment({
                    channelId: scope.channelId,
                    mediaId: att.mediaId,
                    offset: -1,
                    partKey: scope.partKey,
                  }),
                  size: "icon-xs",
                  variant: "ghost",
                }).children(icon(h, ArrowUp, "size-3")),
              index < total - 1 &&
                uiButton(h, {
                  ariaLabel: tr.t("Posts.Parts.moveLater", { position: index + 1 }),
                  onPress: ComposerMsg.MovedAttachment({
                    channelId: scope.channelId,
                    mediaId: att.mediaId,
                    offset: 1,
                    partKey: scope.partKey,
                  }),
                  size: "icon-xs",
                  variant: "ghost",
                }).children(icon(h, ArrowDown, "size-3")),
              uiButton(h, {
                ariaLabel: tr.t("Media.uploader.removeLabel", { name }),
                onPress: ComposerMsg.ClickedRemoveAttachment({
                  channelId: scope.channelId,
                  localId: meta?.localId ?? null,
                  mediaId: att.mediaId,
                  partKey: scope.partKey,
                }),
                size: "icon-xs",
                variant: "ghost",
              }).children(icon(h, X, "size-3")),
            ),
          ),
          isImage &&
            uiInput(h, {
              ariaLabel: tr.t("Media.uploader.altText"),
              onUpdate: (value) =>
                ComposerMsg.ChangedAttachmentAlt({
                  channelId: scope.channelId,
                  mediaId: att.mediaId,
                  partKey: scope.partKey,
                  value,
                }),
              placeholder: tr.t("Media.uploader.altTextHint"),
              type: "text",
              value: att.altText,
            }),
        );
    };

    const pendingOrFailedUploads = model.uploads.filter((u) => u.status !== "ready");
    const isModal = h.props.presentation === "modal";

    const content = h.div
      .class(
        isModal
          ? "flex w-full flex-col"
          : "mx-auto flex w-full max-w-(--composer-dialog-width) flex-col gap-4",
      )
      .children(
        h.div.class(isModal ? "flex flex-col gap-2 px-6 pt-2 empty:hidden" : "contents").children(
          model.failure !== null &&
            commandFailureAlert(h, model.failure, {
              locale: h.props.locale,
              onRetry: (commandId) => ComposerMsg.ClickedRetry({ commandId }),
              tr,
              workspaceId: h.props.workspaceId,
            }),
          badLinks.length > 0 &&
            h.div.class("flex flex-col gap-1.5").children(
              ...badLinks.map((link) =>
                uiAlert(h, {
                  description: tr.t("Posts.Links.suspicious", { link }),
                  variant: "default",
                }),
              ),
            ),
          waitingForTextChannels.length > 0 &&
            uiAlert(h, {
              description: tr.t("Posts.Composer.ownMediaBlocks", {
                handles: waitingForTextChannels.map(labelOfChannel).join(", "),
              }),
              variant: "destructive",
            }),
          hasOptionProblems &&
            uiAlert(h, {
              description: tr.t("Posts.Composer.fixOptionsFirst"),
              variant: "destructive",
            }),
          showsScheduleProblem &&
            uiAlert(h, {
              description: tr.t("Posts.Composer.invalidTime"),
              variant: "destructive",
            }),
          renderAiLabelsBanner(h, {
            channels: platformChannels,
            madeByAi: false,
            presetBy: new Set(model.aiLabelPresetBy),
            tr,
            values: effectiveOptionValues,
          }),
        ),
        h.div
          .attr("data-slot", "post-composer-card")
          .class(
            isModal
              ? "flex flex-col"
              : "rounded-composer border border-hairline bg-card shadow-panel flex flex-col overflow-hidden",
          )
          .children(
            // Borderless editorial title & body surface (DESIGN.md, Dialogs: Composer dialog)
            h.div.class("flex flex-col gap-2 px-6 pt-4 pb-3").children(
              h.label
                .attr("for", "post-title")
                .class("sr-only")
                .children(tr.t("Articles.editor.title")),
              uiInput(h, {
                className: "text-large font-semibold",
                id: "post-title",
                onUpdate: (value) => ComposerMsg.ChangedTitle({ value }),
                placeholder: tr.t("Articles.editor.title"),
                type: "text",
                value: model.title,
                variant: "plain",
              }),
              h.label
                .attr("for", "post-text")
                .class("sr-only")
                .children(tr.t("Posts.Composer.textLabel")),
              uiTextarea(h, {
                autoFocus: true,
                className: "min-h-36 resize-none text-regular leading-copy font-normal",
                id: "post-text",
                onUpdate: (value) => ComposerMsg.ChangedText({ value }),
                placeholder: tr.t("Posts.Composer.textPlaceholder"),
                rows: 6,
                value: model.text,
                variant: "plain",
              })
                .ref(PostTextRef)
                .on(
                  "paste",
                  (payload) => {
                    const pasted = pasteOf({
                      files: payload.files,
                      getData: (format) => (format === "text/plain" ? payload.text : ""),
                    });

                    return pasted._tag === "files"
                      ? ComposerMsg.ChoseMediaFiles({
                          channelId: null,
                          files: [...pasted.files],
                          partKey: null,
                        })
                      : undefined;
                  },
                  { preventDefault: true },
                ),
            ),
            // Channel selector pill bar (grouped by platform with search & select-all/clear)
            h.div.class("flex flex-col gap-2 px-6 pb-4").children(
              h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                h.p
                  .class("text-ui-xs font-medium text-ink-tertiary")
                  .children(tr.t("Posts.Composer.channelsLegend")),
                socialChannels.length > 0 &&
                  h.div.class("flex items-center gap-1").children(
                    uiButton(h, {
                      onPress: ComposerMsg.SelectedAllChannels({
                        ids: [...everyChannel(socialChannels, model.selectedChannels)],
                      }),
                      size: "xs",
                      variant: "ghost",
                    }).children(tr.t("Posts.Composer.selectAllChannels")),
                    model.selectedChannels.length > 0 &&
                      uiButton(h, {
                        onPress: ComposerMsg.ClearedChannels(),
                        size: "xs",
                        variant: "ghost",
                      }).children(tr.t("Posts.Composer.clearChannels")),
                  ),
              ),
              showChannelSearch &&
                uiSearchField(h, {
                  ariaLabel: tr.t("Posts.Composer.searchChannels"),
                  clearOnEscape: true,
                  name: "composer-channel-search",
                  onUpdate: (value) => ComposerMsg.ChangedChannelSearch({ value }),
                  placeholder: tr.t("Posts.Composer.searchChannels"),
                  value: model.channelSearch,
                }),
              socialChannels.length === 0
                ? h.p
                    .class("text-ui-xs text-ink-tertiary")
                    .children(tr.t("Posts.Composer.channelsEmpty"))
                : visibleChannels.length === 0
                  ? h.p
                      .class("text-ui-xs text-ink-tertiary")
                      .children(
                        tr.t("Posts.Composer.noChannelFound", { query: model.channelSearch }),
                      )
                  : h.div.class("flex flex-col gap-2").children(
                      ...channelGroups.map((group) => {
                        const choice = groupChoiceOf(group.channels, model.selectedChannels);
                        const chosenInGroup = group.channels.filter((ch) =>
                          model.selectedChannels.includes(ch.id),
                        ).length;

                        return h.div
                          .key(`group-${group.platform}`)
                          .class("flex flex-col gap-1.5")
                          .children(
                            group.channels.length > 1 &&
                              h.label
                                .class(
                                  "inline-flex cursor-pointer items-center gap-1.5 text-ui-xs text-ink-tertiary",
                                )
                                .children(
                                  uiCheckbox(h, {
                                    checked: choice === "all",
                                    id: `composer-group-${group.platform}`,
                                    onToggle: (checked) =>
                                      ComposerMsg.ToggledPlatformGroup({
                                        ids: [
                                          ...withGroup(
                                            socialChannels,
                                            model.selectedChannels,
                                            group.channels,
                                            checked,
                                          ),
                                        ],
                                      }),
                                  }),
                                  platformMark(h, group.platform, "size-3 shrink-0"),
                                  h.span(tr.t("Posts.platform", { platform: group.platform })),
                                  h.span(
                                    tr.t("Posts.Composer.groupChosen", {
                                      chosen: chosenInGroup,
                                      total: group.channels.length,
                                    }),
                                  ),
                                ),
                            h.div.class("flex flex-wrap gap-1.5").children(
                              ...group.channels.map((ch) => {
                                const checked = model.selectedChannels.includes(ch.id);

                                return h.label
                                  .key(ch.id)
                                  .class(
                                    checked
                                      ? "hairline inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-full bg-brand-tint px-2.5 py-1 text-ui-xs font-medium text-brand-text transition-colors duration-150"
                                      : "hairline inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-full bg-surface-2/75 px-2.5 py-1 text-ui-xs font-medium text-ink-muted transition-colors duration-150 hover:bg-surface-3 hover:text-foreground",
                                  )
                                  .children(
                                    uiCheckbox(h, {
                                      checked,
                                      id: `composer-channel-${ch.id}`,
                                      onToggle: (next) =>
                                        ComposerMsg.ToggledChannel({
                                          accountId: ch.id,
                                          checked: next,
                                        }),
                                    }),
                                    platformMark(h, ch.platform, "size-3.5 shrink-0"),
                                    h.span(ch.handle),
                                  );
                              }),
                            ),
                          );
                      }),
                    ),
              // Per-channel character counters & fit summary
              model.selectedChannels.length === 0
                ? h.p
                    .class("text-ui-xs text-ink-tertiary")
                    .children(tr.t("Posts.Composer.countersEmpty"))
                : h.div.class("flex flex-wrap items-center gap-1.5 pt-1").children(
                    ...textCounts
                      .filter((c) => c.part === 0)
                      .map((c) =>
                        uiBadge(
                          h,
                          c.maximum === null
                            ? `${labelOfChannel(c.account)}: ${tr.t("Posts.Composer.noLimit")}`
                            : `${labelOfChannel(c.account)}: ${tr.t("Posts.Composer.countShort", {
                                length: c.length,
                                maximum: c.maximum,
                                unit: c.unit,
                              })}`,
                          c.over ? "destructive" : "outline",
                        ),
                      ),
                    !unwritten &&
                      overCountAccounts.size > 0 &&
                      h.span
                        .class("text-ui-xs text-destructive")
                        .children(
                          tr.t("Posts.Composer.fitSummary", { count: overCountAccounts.size }),
                        ),
                  ),
            ),
            // Per-channel text & media overrides (when channels selected)
            selectedChannelRows.length > 0 &&
              h.div.class("hairline-t flex flex-col gap-3 px-6 py-3").children(
                h.p
                  .class("text-ui-xs font-medium text-ink-tertiary")
                  .children(tr.t("Posts.Composer.eachChannelTitle")),
                ...selectedChannelRows.map((ch) => {
                  const handle = ch.handle ?? ch.platform;
                  const ownText = model.channelOverrides[ch.socialAccountId] ?? "";
                  const hasOwnMedia = model.channelMedia[ch.socialAccountId] !== undefined;
                  const ownMedia = model.channelMedia[ch.socialAccountId] ?? [];

                  return h.div
                    .key(`channel-custom-${ch.socialAccountId}`)
                    .class(
                      "hairline rounded-card flex flex-col gap-2 bg-surface-1/70 p-3 text-ui-xs",
                    )
                    .children(
                      h.div.class("flex items-center justify-between gap-2").children(
                        h.div
                          .class("flex items-center gap-1.5 font-medium text-foreground")
                          .children(
                            platformMark(h, ch.platform, "size-3.5 shrink-0"),
                            h.span(handle),
                          ),
                        ownText !== "" &&
                          uiButton(h, {
                            onPress: ComposerMsg.ResetChannelOverride({
                              channelId: ch.socialAccountId,
                            }),
                            size: "xs",
                            variant: "ghost",
                          }).children(tr.t("Posts.Composer.resetOverride")),
                      ),
                      uiTextarea(h, {
                        ariaLabel: tr.t("Posts.Composer.overrideLabel", { handle }),
                        className: "min-h-14 text-ui-xs",
                        onUpdate: (value) =>
                          ComposerMsg.ChangedChannelOverride({
                            channelId: ch.socialAccountId,
                            value,
                          }),
                        placeholder: tr.t("Posts.Composer.overridePlaceholder"),
                        rows: 2,
                        value: ownText,
                      }),
                      h.label
                        .class("inline-flex cursor-pointer items-center gap-2 text-ink-muted")
                        .children(
                          uiCheckbox(h, {
                            checked: hasOwnMedia,
                            id: `own-media-${ch.socialAccountId}`,
                            onToggle: (enabled) =>
                              ComposerMsg.ToggledChannelOwnMedia({
                                channelId: ch.socialAccountId,
                                enabled,
                              }),
                          }),
                          h.span(tr.t("Posts.Composer.ownMedia", { handle })),
                        ),
                      hasOwnMedia &&
                        h.div.class("flex flex-col gap-2 pl-5").children(
                          h.p
                            .class("text-ink-tertiary")
                            .children(tr.t("Posts.Composer.ownMediaOn")),
                          ...ownMedia.map((att, index) =>
                            renderAttachmentRow(att, index, ownMedia.length, {
                              channelId: ch.socialAccountId,
                              partKey: null,
                            }),
                          ),
                          roomLeft(ownMedia) > 0 &&
                            h.label
                              .class(
                                "hairline inline-flex h-7 w-fit cursor-pointer items-center gap-1.5 rounded-full bg-surface-2/75 px-2.5 text-ui-xs font-medium text-ink-muted hover:bg-surface-3 hover:text-foreground",
                              )
                              .children(
                                icon(h, ImagePlus, "size-3.5"),
                                tr.t("Media.library.upload"),
                                uiFileInput(h, {
                                  accept: "image/*,video/*",
                                  multiple: true,
                                }).on("change", ({ files }) =>
                                  ComposerMsg.ChoseMediaFiles({
                                    channelId: ch.socialAccountId,
                                    files: [...files],
                                    partKey: null,
                                  }),
                                ),
                              ),
                        ),
                      isPlatform(ch.platform) &&
                        (() => {
                          const platform = ch.platform;
                          const chAttached = attachedMediaOf(
                            model.channelMedia[ch.socialAccountId] ?? model.mainMedia,
                          );
                          const siblingIds = platformChannels
                            .filter((s) => s.platform === platform && s.id !== ch.socialAccountId)
                            .map((s) => s.id);

                          return renderChannelOptionsSection(h, {
                            attachedMedia: chAttached,
                            channelId: ch.socialAccountId,
                            handle,
                            mediaKinds: mediaKindsOf(chAttached),
                            onChangeValue: (name, value) =>
                              ComposerMsg.ChangedOptionValue({
                                channelId: ch.socialAccountId,
                                name,
                                platform,
                                value: value ?? null,
                              }),
                            onCloseSelect: (id) => ComposerMsg.ClosedSelect({ id }),
                            ...(siblingIds.length > 0
                              ? {
                                  onCopyToSiblings: ComposerMsg.CopiedOptionsToSiblings({
                                    fromChannelId: ch.socialAccountId,
                                    platform,
                                    targetIds: siblingIds,
                                  }),
                                }
                              : {}),
                            onOpenSelect: (id) => ComposerMsg.OpenedSelect({ id }),
                            openSelect: model.openSelect,
                            platform,
                            siblingCount: siblingIds.length,
                            targetOptions: channelOptionsState.options[ch.socialAccountId],
                            tr,
                            values:
                              effectiveOptionValues[ch.socialAccountId] ?? initialValues(platform),
                          });
                        })(),
                    );
                }),
              ),
            // Main post media list & pending/failed uploads
            (model.mainMedia.length > 0 || pendingOrFailedUploads.length > 0) &&
              h.div.class("hairline-t flex flex-col gap-2 px-6 py-3").children(
                ...model.mainMedia.map((att, index) =>
                  renderAttachmentRow(att, index, model.mainMedia.length, {
                    channelId: null,
                    partKey: null,
                  }),
                ),
                ...pendingOrFailedUploads.map((att) =>
                  h.div
                    .key(att.localId)
                    .class(
                      "hairline rounded-card flex items-center justify-between gap-2 bg-surface-1 px-3 py-2 text-ui-xs",
                    )
                    .children(
                      h.div
                        .class("flex min-w-0 items-center gap-2")
                        .children(
                          h.span
                            .class("truncate font-medium text-foreground")
                            .children(att.fileName),
                          uiBadge(
                            h,
                            att.status === "uploading"
                              ? tr.t("Media.uploader.phase.sending")
                              : (att.error ?? tr.t("Media.uploader.phase.failed")),
                            att.status === "failed" ? "destructive" : "secondary",
                          ),
                        ),
                      uiButton(h, {
                        ariaLabel: tr.t("Media.uploader.removeLabel", { name: att.fileName }),
                        onPress: ComposerMsg.ClickedRemoveAttachment({
                          channelId: null,
                          localId: att.localId,
                          mediaId: null,
                          partKey: null,
                        }),
                        size: "icon-xs",
                        variant: "ghost",
                      }).children(icon(h, X, "size-3")),
                    ),
                ),
              ),
            // Multi-part thread / first-comment section
            model.parts.length > 0 &&
              h.div.class("hairline-t flex flex-col gap-3 px-6 py-3").children(
                h.div.class("flex items-center justify-between gap-2").children(
                  h.p
                    .class("text-ui-xs font-medium text-foreground")
                    .children(tr.t("Posts.Parts.legend")),
                  roomForParts(model.parts) > 0
                    ? uiButton(h, {
                        onPress: ComposerMsg.AddedPart(),
                        size: "xs",
                        variant: "outline",
                      }).children(icon(h, Plus, "size-3"), tr.t("Posts.Parts.add"))
                    : h.span
                        .class("text-ui-xs text-ink-tertiary")
                        .children(tr.t("Posts.Parts.full", { maximum: maxFollowUps })),
                ),
                ...platformChannels.map((ch) => {
                  const taken = partsTaken(ch.platform, model.parts.length);

                  if (taken._tag === "alone") {
                    return h.div.key(`part-note-${ch.id}`).children(
                      uiAlert(h, {
                        description: tr.t("Posts.Parts.alone", { channel: ch.handle }),
                        variant: "destructive",
                      }),
                    );
                  }

                  if (taken._tag === "tooMany") {
                    return h.div.key(`part-note-${ch.id}`).children(
                      uiAlert(h, {
                        description: tr.t("Posts.Parts.tooMany", {
                          channel: ch.handle,
                          maximum: taken.maximum,
                        }),
                        variant: "destructive",
                      }),
                    );
                  }

                  if (taken.kind === "comment") {
                    return h.div
                      .key(`part-note-${ch.id}`)
                      .class("text-ui-xs text-ink-tertiary")
                      .children(tr.t("Posts.Parts.comment", { channel: ch.handle }));
                  }

                  return false;
                }),
                !partsOk &&
                  model.parts.length > 0 &&
                  h.p
                    .class("text-ui-xs text-destructive")
                    .children(tr.t("Posts.Composer.fitSummary", { count: 1 })),
                ...model.parts.map((part, index) => {
                  const position = index + 2;

                  return h.div
                    .key(part.key)
                    .class("hairline rounded-card flex flex-col gap-2 bg-surface-1 p-3 text-ui-xs")
                    .children(
                      h.div.class("flex items-center justify-between gap-2").children(
                        h.span
                          .class("font-medium text-foreground")
                          .children(tr.t("Posts.Parts.partTitle", { position })),
                        h.div.class("flex items-center gap-1").children(
                          index > 0 &&
                            uiButton(h, {
                              ariaLabel: tr.t("Posts.Parts.moveEarlier", { position }),
                              onPress: ComposerMsg.MovedPart({ key: part.key, offset: -1 }),
                              size: "icon-xs",
                              variant: "ghost",
                            }).children(icon(h, ArrowUp, "size-3")),
                          index < model.parts.length - 1 &&
                            uiButton(h, {
                              ariaLabel: tr.t("Posts.Parts.moveLater", { position }),
                              onPress: ComposerMsg.MovedPart({ key: part.key, offset: 1 }),
                              size: "icon-xs",
                              variant: "ghost",
                            }).children(icon(h, ArrowDown, "size-3")),
                          uiButton(h, {
                            ariaLabel: tr.t("Posts.Parts.remove", { position }),
                            onPress: ComposerMsg.RemovedPart({ key: part.key }),
                            size: "icon-xs",
                            variant: "ghost",
                          }).children(icon(h, Trash2, "size-3")),
                        ),
                      ),
                      uiTextarea(h, {
                        ariaLabel: tr.t("Posts.Parts.textHint", { position }),
                        className: "min-h-16 text-ui-xs",
                        onUpdate: (value) => ComposerMsg.ChangedPartText({ key: part.key, value }),
                        placeholder: tr.t("Posts.Parts.textPlaceholder"),
                        rows: 3,
                        value: part.text,
                      }),
                      h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                        h.div.class("flex items-center gap-2").children(
                          h.span
                            .class("text-ink-tertiary")
                            .children(tr.t("Posts.Parts.delayLabel")),
                          uiSelect(h, {
                            ariaLabel: tr.t("Posts.Parts.delayLabel"),
                            items: delayChoices(part.delaySeconds).map((seconds) => ({
                              label: tr.t("Posts.Parts.delay", { seconds: String(seconds) }),
                              value: String(seconds),
                            })),
                            key: `composer-part-delay-${part.key}`,
                            onChange: (value) =>
                              ComposerMsg.ChangedPartDelay({
                                delaySeconds: Number(value) || 0,
                                key: part.key,
                              }),
                            onClose: () =>
                              ComposerMsg.ClosedSelect({ id: `part-delay:${part.key}` }),
                            onOpen: () =>
                              ComposerMsg.OpenedSelect({ id: `part-delay:${part.key}` }),
                            open: model.openSelect === `part-delay:${part.key}`,
                            size: "xs",
                            value: String(part.delaySeconds),
                            width: "fit",
                          }),
                        ),
                        roomLeft(part.media) > 0 &&
                          h.label
                            .class(
                              "hairline inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-surface-2/75 px-2.5 text-ui-xs font-medium text-ink-muted hover:bg-surface-3 hover:text-foreground",
                            )
                            .children(
                              icon(h, ImagePlus, "size-3.5"),
                              tr.t("Media.library.upload"),
                              uiFileInput(h, {
                                accept: "image/*,video/*",
                                multiple: true,
                              }).on("change", ({ files }) =>
                                ComposerMsg.ChoseMediaFiles({
                                  channelId: null,
                                  files: [...files],
                                  partKey: part.key,
                                }),
                              ),
                            ),
                      ),
                      part.media.length > 0 &&
                        h.div.class("flex flex-col gap-1.5").children(
                          ...part.media.map((att, mediaIdx) =>
                            renderAttachmentRow(att, mediaIdx, part.media.length, {
                              channelId: null,
                              partKey: part.key,
                            }),
                          ),
                        ),
                      part.overrides.length > 0 &&
                        h.div.class("flex flex-col gap-1.5 pt-1").children(
                          ...part.overrides.map((override) => {
                            const channelName = labelOfChannel(override.channelId);

                            return h.div
                              .key(`${part.key}-ov-${override.channelId}`)
                              .class("flex flex-col gap-1")
                              .children(
                                h.div.class("flex items-center justify-between gap-2").children(
                                  h.span.class("text-ink-tertiary").children(
                                    tr.t("Posts.Parts.ownText", {
                                      channel: channelName,
                                      position,
                                    }),
                                  ),
                                  uiButton(h, {
                                    onPress: ComposerMsg.DroppedPartOverride({
                                      channelId: override.channelId,
                                      key: part.key,
                                    }),
                                    size: "xs",
                                    variant: "ghost",
                                  }).children(
                                    tr.t("Posts.Parts.dropOwnText", { channel: channelName }),
                                  ),
                                ),
                                uiTextarea(h, {
                                  ariaLabel: tr.t("Posts.Parts.ownText", {
                                    channel: channelName,
                                    position,
                                  }),
                                  className: "min-h-12 text-ui-xs",
                                  onUpdate: (value) =>
                                    ComposerMsg.ChangedPartOverride({
                                      channelId: override.channelId,
                                      key: part.key,
                                      value,
                                    }),
                                  rows: 2,
                                  value: partTextOn(part, override.channelId),
                                }),
                              );
                          }),
                        ),
                    );
                }),
              ),
            // Poll section
            (() => {
              const activePoll = model.poll;

              if (activePoll === null) {
                return false;
              }

              return h.div.class("hairline-t flex flex-col gap-2.5 px-6 py-3 text-ui-xs").children(
                h.div.class("flex items-center justify-between gap-2").children(
                  h.span.class("font-medium text-foreground").children(tr.t("Posts.Poll.legend")),
                  uiButton(h, {
                    onPress: ComposerMsg.RemovedPoll(),
                    size: "xs",
                    variant: "ghost",
                  }).children(tr.t("Posts.Poll.remove")),
                ),
                h.p.class("text-ink-tertiary").children(tr.t("Posts.Poll.question")),
                ...activePoll.choices.map((choice, index) =>
                  h.div
                    .key(`poll-choice-${String(index)}`)
                    .class("flex items-center gap-2")
                    .children(
                      uiInput(h, {
                        ariaLabel: tr.t("Posts.Poll.choiceLabel", { position: index + 1 }),
                        onUpdate: (value) => ComposerMsg.ChangedPollChoice({ index, value }),
                        placeholder: tr.t("Posts.Poll.choicePlaceholder", { position: index + 1 }),
                        type: "text",
                        value: choice,
                      }),
                      activePoll.choices.length > 2 &&
                        uiButton(h, {
                          ariaLabel: tr.t("Posts.Poll.removeChoice", { position: index + 1 }),
                          onPress: ComposerMsg.RemovedPollChoice({ index }),
                          size: "icon-xs",
                          variant: "ghost",
                        }).children(icon(h, X, "size-3")),
                    ),
                ),
                h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                  activePoll.choices.length < 4 &&
                    uiButton(h, {
                      onPress: ComposerMsg.AddedPollChoice(),
                      size: "xs",
                      variant: "outline",
                    }).children(icon(h, Plus, "size-3"), tr.t("Posts.Poll.addChoice")),
                  h.div.class("flex items-center gap-2").children(
                    h.span.class("text-ink-tertiary").children(tr.t("Posts.Poll.durationLabel")),
                    uiSelect(h, {
                      ariaLabel: tr.t("Posts.Poll.durationLabel"),
                      items: durationChoices(activePoll.durationMinutes).map((minutes) => ({
                        label: tr.t("Posts.Poll.durationValue", { minutes: String(minutes) }),
                        value: String(minutes),
                      })),
                      key: "composer-poll-duration",
                      onChange: (value) =>
                        ComposerMsg.ChangedPollDuration({
                          durationMinutes: Number(value) || 1440,
                        }),
                      onClose: () => ComposerMsg.ClosedSelect({ id: "poll-duration" }),
                      onOpen: () => ComposerMsg.OpenedSelect({ id: "poll-duration" }),
                      open: model.openSelect === "poll-duration",
                      size: "xs",
                      value: String(activePoll.durationMinutes),
                      width: "fit",
                    }),
                  ),
                ),
                h.label
                  .class("inline-flex cursor-pointer items-center gap-2 text-ink-muted")
                  .children(
                    uiCheckbox(h, {
                      checked: activePoll.multipleChoice,
                      id: "composer-poll-multiple",
                      onToggle: (multipleChoice) =>
                        ComposerMsg.ToggledPollMultiple({ multipleChoice }),
                    }),
                    h.span(tr.t("Posts.Poll.multipleLabel")),
                  ),
                !pollOk &&
                  h.div.class("flex flex-col gap-1").children(
                    ...platformChannels.flatMap((ch) =>
                      pollProblemsOn(ch.platform, activePoll, mediaCountOn(ch.id)).map(
                        (problem, pIdx) => {
                          const description =
                            problem._tag === "notSupported"
                              ? tr.t("Posts.Poll.notSupported", { channel: ch.handle })
                              : problem._tag === "choiceCount"
                                ? tr.t("Posts.Poll.choiceCount", {
                                    channel: ch.handle,
                                    maximum: problem.maximum,
                                    minimum: problem.minimum,
                                  })
                                : problem._tag === "choiceLength"
                                  ? problem.length === 0
                                    ? tr.t("Posts.Poll.choiceEmpty", {
                                        channel: ch.handle,
                                        choice: problem.choice,
                                      })
                                    : tr.t("Posts.Poll.choiceTooLong", {
                                        channel: ch.handle,
                                        choice: problem.choice,
                                        length: problem.length,
                                        maximum: problem.maximum,
                                      })
                                  : problem._tag === "choiceRepeated"
                                    ? tr.t("Posts.Poll.choiceRepeated", {
                                        channel: ch.handle,
                                        choice: problem.choice,
                                      })
                                    : problem._tag === "duration"
                                      ? tr.t("Posts.Poll.duration", {
                                          channel: ch.handle,
                                          maximum: problem.maximum,
                                          minimum: problem.minimum,
                                        })
                                      : problem._tag === "multipleChoice"
                                        ? tr.t("Posts.Poll.multipleChoice", { channel: ch.handle })
                                        : tr.t("Posts.Poll.withMedia", { channel: ch.handle });

                          return h.p
                            .key(`poll-prob-${ch.id}-${String(pIdx)}`)
                            .class("text-ui-xs text-destructive")
                            .children(description);
                        },
                      ),
                    ),
                  ),
              );
            })(),
            // Writing assistant panel (explicit accept required — never auto-applies)
            model.assistantOpen &&
              renderAssistantPanel(h, {
                busy: model.assistantBusy,
                error: model.assistantError,
                language: model.assistantLanguage,
                locale: h.props.locale,
                mode: model.assistantMode,
                onAccept: ComposerMsg.AcceptedAssistantSuggestion(),
                onChangeLanguage: (language) => ComposerMsg.ChangedAssistantLanguage({ language }),
                onChangeMode: (mode) => ComposerMsg.ChangedAssistantMode({ mode }),
                onChangePlatform: (platform) => ComposerMsg.ChangedAssistantPlatform({ platform }),
                onChangeSubject: (subject) => ComposerMsg.ChangedAssistantSubject({ subject }),
                onChangeTone: (tone) => ComposerMsg.ChangedAssistantTone({ tone }),
                onCloseSelect: (id) => ComposerMsg.ClosedSelect({ id }),
                onDiscard: ComposerMsg.DiscardedAssistantSuggestion(),
                onOpenSelect: (id) => ComposerMsg.OpenedSelect({ id }),
                onRun: ComposerMsg.ClickedRunAssistant(),
                openSelect: model.openSelect,
                platform: model.assistantPlatform,
                selectedPlatforms: platformChannels.map((ch) => ch.platform),
                subject: model.assistantSubject,
                suggestion: model.assistantSuggestion,
                text: model.text,
                tone: model.assistantTone,
                tr,
                workspaceId: h.props.workspaceId,
              }),
            model.assistantQuotaRefusal !== null &&
              AiQuotaExhaustedDialog(h, {
                key: `composer-ai-exhausted-${h.props.workspaceId}`,
                onEmit: (event) =>
                  event._tag === "CapSavedAndRetry"
                    ? ComposerMsg.AssistantQuotaCapSavedAndRetry()
                    : ComposerMsg.AssistantQuotaDialogClosed(),
                props: {
                  locale: h.props.locale,
                  meter: "assistantRequests",
                  open: true,
                  reason: model.assistantQuotaRefusal,
                  workspaceId: h.props.workspaceId,
                },
              }),
            // Short links & default signatures + natural-language date phrase bar
            h.div.class("hairline-t flex flex-col gap-2 px-6 py-2.5 text-ui-xs").children(
              h.div.class("flex flex-wrap items-center gap-4").children(
                h.label
                  .class("inline-flex cursor-pointer items-center gap-2 text-ink-muted")
                  .children(
                    uiCheckbox(h, {
                      checked: model.shortenLinks,
                      id: "composer-shorten-links",
                      onToggle: (enabled) => ComposerMsg.ToggledShortenLinks({ enabled }),
                    }),
                    icon(h, Link2, "size-3.5"),
                    h.span(tr.t("ShortLinks.composer.label")),
                  ),
                h.label
                  .class("inline-flex cursor-pointer items-center gap-2 text-ink-muted")
                  .children(
                    uiCheckbox(h, {
                      checked: model.defaultSignatures,
                      id: "composer-default-signatures",
                      onToggle: (enabled) => ComposerMsg.ToggledDefaultSignatures({ enabled }),
                    }),
                    h.span(
                      tr.t("Signatures.addDefault", {
                        count: Math.max(1, model.selectedChannels.length),
                      }),
                    ),
                  ),
              ),
              h.p
                .class("pl-6 text-ink-tertiary")
                .children(
                  model.shortenLinks
                    ? tr.t("ShortLinks.composer.count", { count: shortLinksStats.links })
                    : tr.t("ShortLinks.composer.off"),
                ),
              model.shortenLinks &&
                shortLinksStats.keptAsWritten &&
                h.p
                  .class("pl-6 text-ink-tertiary")
                  .children(tr.t("ShortLinks.composer.keptAsWritten")),
              // Natural-language scheduling phrase input ("tomorrow 9am", "vendredi prochain 10h30")
              (() => {
                const tz = browserTimeZone();
                const nowUtc = DateTime.nowUnsafe();
                const nowClock = Option.getOrElse(wallClockOf(nowUtc, tz), () => ({
                  date: { day: 1, month: 1, year: 2026 },
                  time: { hour: 9, minute: 0 },
                }));
                const trimmedPhrase = model.datePhrase.trim();
                const parsedPhrase =
                  trimmedPhrase === ""
                    ? Option.none()
                    : readPhrase(
                        trimmedPhrase,
                        nowClock,
                        h.props.locale === "fr" ? "dayFirst" : "monthFirst",
                      );
                const resolvedPhrase = Option.flatMap(parsedPhrase, ({ date, time }) => {
                  const chosenTime = Option.orElse(time, () => startTimeOn(date, tz, nowUtc));

                  return Option.map(chosenTime, (t) => ({
                    ahead: isAhead(date, t, tz, nowUtc),
                    instant: instantOf({ date, time: t }, tz),
                    startAt: startAtOf(date, t),
                  }));
                });
                const where = whereItGoes(
                  socialChannels.filter((ch) => model.selectedChannels.includes(ch.id)),
                );
                const publishNowStatus = publishNowOf({
                  canReschedule: capabilities.canReschedule,
                  canSchedule: capabilities.canSchedule,
                  channels: where.publishing.length,
                  policyKnown: true,
                  publishable:
                    !hasOptionProblems &&
                    waitingForTextChannels.length === 0 &&
                    pollOk &&
                    partsOk &&
                    overCountAccounts.size === 0,
                  running: model.submitting,
                  status: capabilities.status,
                  willWait: capabilities.willWait,
                });

                return h.div.class("flex flex-col gap-1.5 pt-1").children(
                  h.div.class("flex flex-wrap items-center gap-2").children(
                    h.label
                      .attr("for", "composer-date-phrase")
                      .class("text-ink-tertiary")
                      .children(tr.t("Posts.Composer.phraseLabel")),
                    h.div.class("w-60").children(
                      uiInput(h, {
                        ariaLabel: tr.t("Posts.Composer.phraseLabel"),
                        id: "composer-date-phrase",
                        onUpdate: (value) => ComposerMsg.ChangedDatePhrase({ value }),
                        placeholder: tr.t("Posts.Composer.phrasePlaceholder"),
                        size: "xs",
                        type: "text",
                        value: model.datePhrase,
                      }),
                    ),
                    Option.match(resolvedPhrase, {
                      onNone: () => false,
                      onSome: (res) =>
                        res.ahead &&
                        uiButton(h, {
                          onPress: ComposerMsg.AppliedDatePhrase({ value: res.startAt }),
                          size: "xs",
                          variant: "outline",
                        }).children(res.startAt.replace("T", " ")),
                    }),
                  ),
                  trimmedPhrase !== "" &&
                    Option.match(resolvedPhrase, {
                      onNone: () =>
                        h.p
                          .class("text-ink-tertiary")
                          .children(tr.t("Posts.Composer.phraseUnread")),
                      onSome: (res) =>
                        res.ahead
                          ? h.p.class("text-ink-tertiary").children(
                              tr.t("Posts.Composer.phraseRead", {
                                at: res.startAt.replace("T", " "),
                                distance: tz,
                              }),
                            )
                          : h.p.class("text-destructive").children(
                              tr.t("Posts.Composer.phrasePast", {
                                at: res.startAt.replace("T", " "),
                              }),
                            ),
                    }),
                  where.skipped.length > 0 &&
                    publishNowStatus._tag === "offered" &&
                    h.p.class("text-ink-tertiary").children(
                      tr.t("Posts.Composer.publishNowSkipped", {
                        channels: where.skipped.join(", "),
                        count: where.skipped.length,
                      }),
                    ),
                );
              })(),
            ),
            // Sculpted footer toolbar: wraps cleanly on narrow mobile viewports so primary CTAs stay reachable
            h.div
              .class(
                "hairline-t flex flex-wrap items-center justify-between gap-2 bg-card px-4 py-2.5 sm:px-6",
              )
              .children(
                h.div.class("flex min-w-0 flex-wrap items-center gap-2").children(
                  roomLeft(model.mainMedia) > 0 &&
                    h.label
                      .attr("data-slot", "button")
                      .class(
                        "hairline inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-surface-2/75 px-2.5 text-ui-xs font-medium text-ink-muted transition-colors duration-150 hover:bg-surface-3 hover:text-foreground",
                      )
                      .children(
                        icon(h, ImagePlus, "size-3.5"),
                        tr.t("Media.library.upload"),
                        uiFileInput(h, {
                          accept: "image/*,video/*",
                          multiple: true,
                        }).on("change", ({ files }) =>
                          ComposerMsg.ChoseMediaFiles({
                            channelId: null,
                            files: [...files],
                            partKey: null,
                          }),
                        ),
                      ),
                  model.parts.length === 0 &&
                    uiButton(h, {
                      onPress: ComposerMsg.AddedPart(),
                      size: "xs",
                      variant: "ghost",
                    }).children(icon(h, Plus, "size-3.5"), tr.t("Posts.Parts.add")),
                  model.poll === null &&
                    uiButton(h, {
                      onPress: ComposerMsg.AddedPoll(),
                      size: "xs",
                      variant: "ghost",
                    }).children(icon(h, ListChecks, "size-3.5"), tr.t("Posts.Poll.add")),
                  uiButton(h, {
                    onPress: ComposerMsg.ToggledAssistant(),
                    pressed: model.assistantOpen,
                    size: "xs",
                    variant: "ghost",
                  }).children(icon(h, Sparkles, "size-3.5"), tr.t("Assistant.trigger")),
                  uiButton(h, {
                    onPress: ComposerMsg.ToggledPreviews(),
                    size: "xs",
                    variant: "ghost",
                  }).children(
                    icon(h, Eye, "size-3.5"),
                    model.showPreviews ? tr.t("Posts.Preview.close") : tr.t("Posts.Preview.open"),
                  ),
                  h.div
                    .class("w-40 shrink-0")
                    .children(
                      showsScheduleProblem
                        ? whenInput.attr("aria-describedby", scheduleProblemId)
                        : whenInput,
                    ),
                  showsScheduleProblem &&
                    h.span
                      .attr("id", scheduleProblemId)
                      .class("shrink-0 text-ui-xs text-destructive-text")
                      .children(tr.t("Posts.Composer.invalidTime")),
                ),
                h.div.class("flex shrink-0 flex-wrap items-center gap-1.5").children(
                  uiButton(h, {
                    disabled: model.submitting || hasUploading,
                    onPress: ComposerMsg.ClickedSaveDraft(),
                    size: "xs",
                    variant: "secondary",
                  }).children(tr.t("Posts.Composer.saveDraft")),
                  uiButton(h, {
                    disabled: model.submitting || hasUploading || !hasScheduleTime,
                    onPress: ComposerMsg.ClickedSchedule(),
                    size: "xs",
                    variant: "secondary",
                  }).children(tr.t("Posts.Composer.schedule")),
                  uiButton(h, {
                    disabled: model.submitting || hasUploading,
                    onPress: ComposerMsg.ClickedPublishNow(),
                    size: "xs",
                    variant: "brand",
                  }).children(icon(h, Send, "size-3.5"), tr.t("Posts.Composer.publishNow")),
                ),
              ),
            // Live per-channel plain-text previews
            model.showPreviews &&
              h.div.class("hairline-t flex flex-col gap-2 px-6 py-3").children(
                h.p
                  .class("text-ui-xs font-medium text-foreground")
                  .children(tr.t("Posts.Preview.title")),
                renderChannelPreviews(h, {
                  channels: previewAnswer.channels,
                  handleOf: labelOfChannel,
                  shortenLinks: model.shortenLinks,
                  tr,
                }),
              ),
          ),
      );

    return isModal ? content : h.div.class("w-full px-4 py-6 sm:px-6 sm:py-8").children(content);
  },
});
