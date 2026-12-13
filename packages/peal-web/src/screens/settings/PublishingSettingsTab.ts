import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Plus, Trash2, X } from "lucide";
import { Approvals as ApprovalsChoice } from "peal-domain-publishing/Approval/ChooseApprovals.command";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { SocialAccountSetId } from "peal-domain-publishing/Set/SocialAccountSet.id";
import { SignatureId } from "peal-domain-publishing/Signature/Signature.id";
import { Colour as TagColour } from "peal-domain-publishing/Tag/CreateTag.command";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { TimeZone } from "peal-domain-shared/TimeZone";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { cn } from "#lib/cn";
import { t, type MessageKey } from "#lib/i18n";
import { icon } from "#lib/icons";
import {
  matchSettingsCommand,
  outcomeToastMessage,
  queryDenialMsg,
  SettledFields,
  settingsCard,
  settingsResourceSection,
  settingsRow,
  settingsSection,
  SettingsTabEvents,
} from "#screens/settings/shared";
import { PublishingUI, SocialAccountsUI } from "#sync/domain";
import { DenialTagSchema } from "#sync/refusals";
import { Badge } from "#ui/badge";
import { Button } from "#ui/button";
import {
  Dialog,
  DialogBackdrop,
  DialogDescription,
  DialogFooter,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { Input } from "#ui/input";
import { Select, SelectItem, SelectPopup, SelectPositioner, SelectTrigger } from "#ui/select";
import { ToastProvider, toastError } from "#ui/toast";

const TAG_COLOURS: ReadonlyArray<TagColour> = [
  "gray",
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
];

const tagSwatchClass: Readonly<Record<TagColour, string>> = {
  gray: "bg-ink-tertiary",
  red: "bg-danger",
  orange: "bg-warning",
  amber: "bg-warning",
  green: "bg-success",
  teal: "bg-info",
  blue: "bg-brand",
  purple: "bg-brand",
  pink: "bg-danger",
};

const approvalLabelKey: Readonly<Record<ApprovalsChoice, MessageKey>> = {
  never: "settings.publishing.approvals.never",
  contributorsAndApplications: "settings.publishing.approvals.contributorsAndApplications",
  always: "settings.publishing.approvals.always",
};

const NewPublishingIdCommand = Command.make(
  "peal/settings/NewPublishingId",
  { args: { prefix: Schema.String } },
  ({ prefix }) => Effect.sync(() => `${prefix}_${SecureRandom.uuidV4Unsafe().replaceAll("-", "")}`),
);

const DEFAULT_QUEUE_WEEK = [
  { day: "monday" as const, time: { hour: 9, minute: 0 } },
  { day: "wednesday" as const, time: { hour: 9, minute: 0 } },
  { day: "friday" as const, time: { hour: 9, minute: 0 } },
];

const defaultTimeZone = (): TimeZone => {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const decoded = Schema.decodeOption(TimeZone)(resolved);
    if (Option.isSome(decoded)) {
      return decoded.value;
    }
  } catch {
    // Fall back to UTC below.
  }
  return TimeZone.make("UTC");
};

// ---------------------------------------------------------------------------
// Reactive item row components (each watches its own Publishing card view)
// ---------------------------------------------------------------------------

const ItemRemoveEvents = UiSchema.TaggedEnum({
  Removed: { id: Schema.String },
});

const TagRow = Html.component({
  name: "SettingsTagRow",
  restore: false,
  props: Schema.Struct({ tagId: TagId, busy: Schema.Boolean }),
  model: Schema.Null,
  message: UiSchema.TaggedEnum({ RemoveClicked: {} }),
  events: ItemRemoveEvents,
  queries: {
    card: {
      query: PublishingUI.TagCard,
      args: ({ props }) => ({ key: props.tagId }),
      restore: false,
    },
  },
}).make({
  init: () => null,
  update: {
    RemoveClicked: ($) => $.emit(ItemRemoveEvents.Removed({ id: $.props.tagId })),
  },
  view: (h) => {
    const snap = Option.getOrUndefined(AsyncResult.value(h.queries.card));
    const state = snap === undefined ? undefined : Option.getOrUndefined(snap.state);
    if (state === undefined || state._tag !== "Kept") {
      return h.div
        .class("flex items-center justify-between px-4 py-2.5 text-xs text-ink-tertiary")
        .children(t("common.loading"));
    }
    return h.div.class("flex items-center justify-between gap-3 px-4 py-2.5").children(
      h.div
        .class("flex min-w-0 items-center gap-2")
        .children(
          h.span
            .attr("aria-hidden", "true")
            .class(cn("size-2 shrink-0 rounded-full", tagSwatchClass[state.colour])),
          h.span.class("truncate text-[13px] text-ink-primary").children(state.name),
        ),
      Button(h, {
        variant: "ghost",
        size: "sm",
        props: { disabled: h.props.busy },
        onPress: { _tag: "RemoveClicked" },
      })
        .attr("aria-label", `${t("settings.publishing.remove")} ${state.name}`)
        .children(icon(h, Trash2, { class: "size-3 text-ink-tertiary" })),
    );
  },
});

const QueueRow = Html.component({
  name: "SettingsQueueRow",
  restore: false,
  props: Schema.Struct({
    queueId: QueueId,
    isDefault: Schema.Boolean,
    busy: Schema.Boolean,
  }),
  model: Schema.Null,
  message: UiSchema.TaggedEnum({ RemoveClicked: {} }),
  events: ItemRemoveEvents,
  queries: {
    timetable: {
      query: PublishingUI.Timetable,
      args: ({ props }) => ({ key: props.queueId }),
      restore: false,
    },
  },
}).make({
  init: () => null,
  update: {
    RemoveClicked: ($) => $.emit(ItemRemoveEvents.Removed({ id: $.props.queueId })),
  },
  view: (h) => {
    const snap = Option.getOrUndefined(AsyncResult.value(h.queries.timetable));
    const state = snap === undefined ? undefined : Option.getOrUndefined(snap.state);
    if (state === undefined || state._tag !== "Kept") {
      return h.div
        .class("flex items-center justify-between px-4 py-2.5 text-xs text-ink-tertiary")
        .children(t("common.loading"));
    }
    return h.div.class("flex items-center justify-between gap-3 px-4 py-2.5").children(
      h.div.class("min-w-0").children(
        h.div
          .class("flex items-center gap-2")
          .children(
            h.span.class("truncate text-[13px] font-medium text-ink-primary").children(state.name),
            h.props.isDefault && Badge(h, { variant: "neutral" }).children("Default"),
          ),
        h.p.class("m-0 text-xs text-ink-tertiary").children(
          t("settings.publishing.queueSlots", {
            count: state.week.length,
            timezone: state.timeZone,
          }),
        ),
      ),
      Button(h, {
        variant: "ghost",
        size: "sm",
        props: { disabled: h.props.busy },
        onPress: { _tag: "RemoveClicked" },
      })
        .attr("aria-label", `${t("settings.publishing.remove")} ${state.name}`)
        .children(icon(h, Trash2, { class: "size-3 text-ink-tertiary" })),
    );
  },
});

const SignatureRow = Html.component({
  name: "SettingsSignatureRow",
  restore: false,
  props: Schema.Struct({
    signatureId: SignatureId,
    isDefault: Schema.Boolean,
    busy: Schema.Boolean,
  }),
  model: Schema.Null,
  message: UiSchema.TaggedEnum({ RemoveClicked: {} }),
  events: ItemRemoveEvents,
  queries: {
    card: {
      query: PublishingUI.SignatureCard,
      args: ({ props }) => ({ key: props.signatureId }),
      restore: false,
    },
  },
}).make({
  init: () => null,
  update: {
    RemoveClicked: ($) => $.emit(ItemRemoveEvents.Removed({ id: $.props.signatureId })),
  },
  view: (h) => {
    const snap = Option.getOrUndefined(AsyncResult.value(h.queries.card));
    const state = snap === undefined ? undefined : Option.getOrUndefined(snap.state);
    if (state === undefined || state._tag !== "Kept") {
      return h.div
        .class("flex items-center justify-between px-4 py-2.5 text-xs text-ink-tertiary")
        .children(t("common.loading"));
    }
    return h.div.class("flex items-center justify-between gap-3 px-4 py-2.5").children(
      h.div
        .class("min-w-0")
        .children(
          h.div
            .class("flex items-center gap-2")
            .children(
              h.span
                .class("truncate text-[13px] font-medium text-ink-primary")
                .children(state.name),
              h.props.isDefault && Badge(h, { variant: "neutral" }).children("Default"),
            ),
          h.p.class("m-0 truncate text-xs text-ink-tertiary").children(state.text),
        ),
      Button(h, {
        variant: "ghost",
        size: "sm",
        props: { disabled: h.props.busy },
        onPress: { _tag: "RemoveClicked" },
      })
        .attr("aria-label", `${t("settings.publishing.remove")} ${state.name}`)
        .children(icon(h, Trash2, { class: "size-3 text-ink-tertiary" })),
    );
  },
});

const SetRow = Html.component({
  name: "SettingsSetRow",
  restore: false,
  props: Schema.Struct({ setId: SocialAccountSetId, busy: Schema.Boolean }),
  model: Schema.Null,
  message: UiSchema.TaggedEnum({ RemoveClicked: {} }),
  events: ItemRemoveEvents,
  queries: {
    card: {
      query: PublishingUI.SetCard,
      args: ({ props }) => ({ key: props.setId }),
      restore: false,
    },
  },
}).make({
  init: () => null,
  update: {
    RemoveClicked: ($) => $.emit(ItemRemoveEvents.Removed({ id: $.props.setId })),
  },
  view: (h) => {
    const snap = Option.getOrUndefined(AsyncResult.value(h.queries.card));
    const state = snap === undefined ? undefined : Option.getOrUndefined(snap.state);
    if (state === undefined || state._tag !== "Kept") {
      return h.div
        .class("flex items-center justify-between px-4 py-2.5 text-xs text-ink-tertiary")
        .children(t("common.loading"));
    }
    return h.div.class("flex items-center justify-between gap-3 px-4 py-2.5").children(
      h.div
        .class("min-w-0")
        .children(
          h.span
            .class("block truncate text-[13px] font-medium text-ink-primary")
            .children(state.name),
          h.p
            .class("m-0 text-xs text-ink-tertiary")
            .children(
              t("settings.publishing.setMembersCount", { count: state.socialAccountIds.length }),
            ),
        ),
      Button(h, {
        variant: "ghost",
        size: "sm",
        props: { disabled: h.props.busy },
        onPress: { _tag: "RemoveClicked" },
      })
        .attr("aria-label", `${t("settings.publishing.remove")} ${state.name}`)
        .children(icon(h, Trash2, { class: "size-3 text-ink-tertiary" })),
    );
  },
});

// ---------------------------------------------------------------------------
// Main Settings > Publishing tab (calm cards + modal creation dialogs)
// ---------------------------------------------------------------------------

const PublishingDialogKindSchema = Schema.Literals(["none", "tag", "queue", "signature", "set"]);
type PublishingDialogKind = typeof PublishingDialogKindSchema.Type;

const PublishingTabMsg = UiSchema.TaggedEnum({
  SetSelectOpen: { key: Schema.String, open: Schema.Boolean },
  OpenedDialog: { dialog: PublishingDialogKindSchema },
  ClosedDialog: {},
  ChosenApprovals: { approvals: ApprovalsChoice },
  TagNameChanged: { value: Schema.String },
  TagColourChanged: { colour: TagColour },
  SubmittedTag: {},
  PreparedTagId: { id: Schema.String, name: Schema.String, colour: TagColour },
  RemovedTag: { id: Schema.String },
  QueueNameChanged: { value: Schema.String },
  SubmittedQueue: {},
  PreparedQueueId: { id: Schema.String, name: Schema.String },
  RemovedQueue: { id: Schema.String },
  SignatureNameChanged: { value: Schema.String },
  SignatureTextChanged: { value: Schema.String },
  SubmittedSignature: {},
  PreparedSignatureId: { id: Schema.String, name: Schema.String, text: Schema.String },
  RemovedSignature: { id: Schema.String },
  SetNameChanged: { value: Schema.String },
  ToggledSetAccount: { accountId: Schema.String },
  SubmittedSet: {},
  PreparedSetId: {
    id: Schema.String,
    name: Schema.String,
    accountIds: Schema.Array(Schema.String),
  },
  RemovedSet: { id: Schema.String },
  MutationSettled: {
    ...SettledFields,
    kind: Schema.Literals(["approvals", "tag", "queue", "signature", "set"]),
  },
  DetectedDenial: { tag: DenialTagSchema },
});

export const PublishingSettingsTab = Html.component({
  name: "PublishingSettingsTab",
  restore: false,
  props: Schema.Struct({ workspaceId: WorkspaceId }),
  model: Schema.Struct({
    openSelect: Schema.NullOr(Schema.String),
    activeDialog: PublishingDialogKindSchema,
    busy: Schema.Boolean,
    tagName: Schema.String,
    tagColour: TagColour,
    queueName: Schema.String,
    signatureName: Schema.String,
    signatureText: Schema.String,
    setName: Schema.String,
    setAccountIds: Schema.Array(Schema.String),
  }),
  message: PublishingTabMsg,
  events: SettingsTabEvents,
  queries: {
    approvals: {
      query: PublishingUI.Approvals,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) =>
        queryDenialMsg(result, (tag) => PublishingTabMsg.DetectedDenial({ tag })),
    },
    shelf: {
      query: PublishingUI.Shelf,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) =>
        queryDenialMsg(result, (tag) => PublishingTabMsg.DetectedDenial({ tag })),
    },
    roster: {
      query: SocialAccountsUI.Roster,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) =>
        queryDenialMsg(result, (tag) => PublishingTabMsg.DetectedDenial({ tag })),
    },
  },
}).make({
  init: () => ({
    openSelect: null,
    activeDialog: "none",
    busy: false,
    tagName: "",
    tagColour: "blue",
    queueName: "",
    signatureName: "",
    signatureText: "",
    setName: "",
    setAccountIds: [],
  }),
  update: {
    SetSelectOpen: ($, { key, open }) => {
      if (open) {
        return $.evolve({ openSelect: key });
      }
      return $.model.openSelect === key ? $.evolve({ openSelect: null }) : $.model;
    },

    OpenedDialog: ($, { dialog }) =>
      $.evolve({
        activeDialog: dialog,
        openSelect: null,
        tagName: "",
        tagColour: "blue",
        queueName: "",
        signatureName: "",
        signatureText: "",
        setName: "",
        setAccountIds: [],
      }),

    ClosedDialog: ($) =>
      $.model.busy ? $.model : $.evolve({ activeDialog: "none", openSelect: null }),

    ChosenApprovals: ($, { approvals }) =>
      $.model.busy
        ? $.model
        : $.evolve({ busy: true, openSelect: null }).run(
            matchSettingsCommand(
              PublishingUI.ChooseApprovals.make({
                input: { workspaceId: $.props.workspaceId, approvals },
              }),
              (outcome) => PublishingTabMsg.MutationSettled({ ...outcome, kind: "approvals" }),
            ),
          ),

    TagNameChanged: ($, { value }) => $.evolve({ tagName: value }),

    TagColourChanged: ($, { colour }) => $.evolve({ tagColour: colour, openSelect: null }),

    SubmittedTag: ($) => {
      const name = $.model.tagName.trim();
      if ($.model.busy) return $.model;
      if (name === "") {
        return $.send(
          ToastProvider,
          toastError("settings-error", t("settings.publishing.tagInvalid")),
        );
      }
      return $.evolve({ busy: true }).run(
        NewPublishingIdCommand.make({ prefix: "tag" }).pipe(
          Command.map((id) =>
            PublishingTabMsg.PreparedTagId({ id, name, colour: $.model.tagColour }),
          ),
        ),
      );
    },

    PreparedTagId: ($, { id, name, colour }) =>
      $.run(
        matchSettingsCommand(
          PublishingUI.CreateTag.make({
            input: { tagId: TagId.make(id), workspaceId: $.props.workspaceId, name, colour },
          }),
          (outcome) => PublishingTabMsg.MutationSettled({ ...outcome, kind: "tag" }),
        ),
      ),

    RemovedTag: ($, { id }) =>
      $.model.busy
        ? $.model
        : $.evolve({ busy: true }).run(
            matchSettingsCommand(
              PublishingUI.RemoveTag.make({ input: { tagId: TagId.make(id) } }),
              (outcome) => PublishingTabMsg.MutationSettled({ ...outcome, kind: "tag" }),
            ),
          ),

    QueueNameChanged: ($, { value }) => $.evolve({ queueName: value }),

    SubmittedQueue: ($) => {
      const name = $.model.queueName.trim();
      if ($.model.busy) return $.model;
      if (name === "") {
        return $.send(
          ToastProvider,
          toastError("settings-error", t("settings.publishing.queueInvalid")),
        );
      }
      return $.evolve({ busy: true }).run(
        NewPublishingIdCommand.make({ prefix: "que" }).pipe(
          Command.map((id) => PublishingTabMsg.PreparedQueueId({ id, name })),
        ),
      );
    },

    PreparedQueueId: ($, { id, name }) =>
      $.run(
        matchSettingsCommand(
          PublishingUI.CreateQueue.make({
            input: {
              queueId: QueueId.make(id),
              workspaceId: $.props.workspaceId,
              name,
              isDefault: false,
              week: DEFAULT_QUEUE_WEEK,
              timeZone: defaultTimeZone(),
              socialAccountIds: [],
            },
          }),
          (outcome) => PublishingTabMsg.MutationSettled({ ...outcome, kind: "queue" }),
        ),
      ),

    RemovedQueue: ($, { id }) =>
      $.model.busy
        ? $.model
        : $.evolve({ busy: true }).run(
            matchSettingsCommand(
              PublishingUI.RemoveQueue.make({ input: { queueId: QueueId.make(id) } }),
              (outcome) => PublishingTabMsg.MutationSettled({ ...outcome, kind: "queue" }),
            ),
          ),

    SignatureNameChanged: ($, { value }) => $.evolve({ signatureName: value }),

    SignatureTextChanged: ($, { value }) => $.evolve({ signatureText: value }),

    SubmittedSignature: ($) => {
      const name = $.model.signatureName.trim();
      const text = $.model.signatureText.trim();
      if ($.model.busy) return $.model;
      if (name === "" || text === "") {
        return $.send(
          ToastProvider,
          toastError("settings-error", t("settings.publishing.signatureInvalid")),
        );
      }
      return $.evolve({ busy: true }).run(
        NewPublishingIdCommand.make({ prefix: "sig" }).pipe(
          Command.map((id) => PublishingTabMsg.PreparedSignatureId({ id, name, text })),
        ),
      );
    },

    PreparedSignatureId: ($, { id, name, text }) =>
      $.run(
        matchSettingsCommand(
          PublishingUI.CreateSignature.make({
            input: {
              signatureId: SignatureId.make(id),
              workspaceId: $.props.workspaceId,
              name,
              text,
              scope: { _tag: "workspace" },
              isDefault: false,
            },
          }),
          (outcome) => PublishingTabMsg.MutationSettled({ ...outcome, kind: "signature" }),
        ),
      ),

    RemovedSignature: ($, { id }) =>
      $.model.busy
        ? $.model
        : $.evolve({ busy: true }).run(
            matchSettingsCommand(
              PublishingUI.RemoveSignature.make({
                input: { signatureId: SignatureId.make(id) },
              }),
              (outcome) => PublishingTabMsg.MutationSettled({ ...outcome, kind: "signature" }),
            ),
          ),

    SetNameChanged: ($, { value }) => $.evolve({ setName: value }),

    ToggledSetAccount: ($, { accountId }) =>
      $.evolve({
        setAccountIds: (ids) =>
          ids.includes(accountId) ? ids.filter((each) => each !== accountId) : [...ids, accountId],
      }),

    SubmittedSet: ($) => {
      const name = $.model.setName.trim();
      if ($.model.busy) return $.model;
      if (name === "" || $.model.setAccountIds.length === 0) {
        return $.send(
          ToastProvider,
          toastError("settings-error", t("settings.publishing.setInvalid")),
        );
      }
      return $.evolve({ busy: true }).run(
        NewPublishingIdCommand.make({ prefix: "set" }).pipe(
          Command.map((id) =>
            PublishingTabMsg.PreparedSetId({ id, name, accountIds: $.model.setAccountIds }),
          ),
        ),
      );
    },

    PreparedSetId: ($, { id, name, accountIds }) =>
      $.run(
        matchSettingsCommand(
          PublishingUI.CreateSocialAccountSet.make({
            input: {
              setId: SocialAccountSetId.make(id),
              workspaceId: $.props.workspaceId,
              name,
              socialAccountIds: accountIds.map((each) => SocialAccountId.make(each)),
              options: [],
            },
          }),
          (outcome) => PublishingTabMsg.MutationSettled({ ...outcome, kind: "set" }),
        ),
      ),

    RemovedSet: ($, { id }) =>
      $.model.busy
        ? $.model
        : $.evolve({ busy: true }).run(
            matchSettingsCommand(
              PublishingUI.RemoveSocialAccountSet.make({
                input: { setId: SocialAccountSetId.make(id) },
              }),
              (outcome) => PublishingTabMsg.MutationSettled({ ...outcome, kind: "set" }),
            ),
          ),

    MutationSettled: ($, { kind, ok, status, error, denial }) => {
      const closedDialog =
        ok && $.model.activeDialog === kind ? ("none" as const) : $.model.activeDialog;
      const base = $.evolve({
        busy: false,
        activeDialog: closedDialog,
        tagName: kind === "tag" && ok ? "" : $.model.tagName,
        queueName: kind === "queue" && ok ? "" : $.model.queueName,
        signatureName: kind === "signature" && ok ? "" : $.model.signatureName,
        signatureText: kind === "signature" && ok ? "" : $.model.signatureText,
        setName: kind === "set" && ok ? "" : $.model.setName,
        setAccountIds: kind === "set" && ok ? [] : $.model.setAccountIds,
      });
      const toastMsg = outcomeToastMessage({ ok, status, error, denial });
      const withToast = toastMsg === null ? base : base.send(ToastProvider, toastMsg);
      return denial !== null
        ? withToast.emit(SettingsTabEvents.DenialDetected({ tag: denial }))
        : withToast;
    },

    DetectedDenial: ($, { tag }) => $.emit(SettingsTabEvents.DenialDetected({ tag })),
  },
  view: (h, model) => {
    const approvalsSnap = Option.getOrUndefined(AsyncResult.value(h.queries.approvals));
    const approvalsState =
      approvalsSnap === undefined ? undefined : Option.getOrUndefined(approvalsSnap.state);
    const currentApprovals: ApprovalsChoice = approvalsState?.approvals ?? "never";

    const shelfSnap = Option.getOrUndefined(AsyncResult.value(h.queries.shelf));
    const shelf = shelfSnap === undefined ? undefined : Option.getOrUndefined(shelfSnap.state);
    const tagIds = shelf?.tag ?? [];
    const queueIds = shelf?.queue ?? [];
    const signatureIds = shelf?.signature ?? [];
    const setIds = shelf?.set ?? [];
    const defaultQueueId = shelf?.defaultQueue ?? null;
    const defaultSigSet = new Set(
      (shelf?.defaultSignatures ?? []).map((entry) => entry.signatureId),
    );

    const rosterSnap = Option.getOrUndefined(AsyncResult.value(h.queries.roster));
    const rosterState =
      rosterSnap === undefined ? undefined : Option.getOrUndefined(rosterSnap.state);
    const activeAccounts = Object.entries(rosterState?.accounts ?? {}).filter(
      ([, entry]) => entry.status === "active" || entry.status === "reconnectNeeded",
    );

    const dialogMeta: Readonly<
      Record<
        Exclude<PublishingDialogKind, "none">,
        { readonly title: MessageKey; readonly description: MessageKey }
      >
    > = {
      tag: {
        title: "settings.publishing.newLabelTitle",
        description: "settings.publishing.newLabelDescription",
      },
      queue: {
        title: "settings.publishing.newQueueTitle",
        description: "settings.publishing.newQueueDescription",
      },
      signature: {
        title: "settings.publishing.newSignatureTitle",
        description: "settings.publishing.newSignatureDescription",
      },
      set: {
        title: "settings.publishing.newSetTitle",
        description: "settings.publishing.newSetDescription",
      },
    };

    const renderDialogBody = (kind: Exclude<PublishingDialogKind, "none">) => {
      if (kind === "tag") {
        return h.form
          .attrs({ novalidate: "" })
          .class("flex flex-col gap-4 px-5 py-4")
          .on("submit", PublishingTabMsg.SubmittedTag(), { preventDefault: true })
          .children(
            Input(h, {
              element: h.input.attrs({
                type: "text",
                placeholder: t("settings.publishing.tagNamePlaceholder"),
                "aria-label": t("settings.publishing.tagNamePlaceholder"),
                autofocus: "",
              }),
              props: { value: model.tagName, disabled: model.busy },
              onUpdate: ({ value }) => PublishingTabMsg.TagNameChanged({ value }),
            }),
            Select(h, {
              key: "settings-tag-colour",
              props: {
                open: model.openSelect === "tag-colour",
                value: model.tagColour,
                disabled: model.busy,
                side: "bottom",
                align: "start",
                sideOffset: 4,
                items: TAG_COLOURS.map((colour) => ({ value: colour, label: colour })),
              },
              onEmit: {
                RequestedOpen: () =>
                  PublishingTabMsg.SetSelectOpen({ key: "tag-colour", open: true }),
                RequestedClose: () =>
                  PublishingTabMsg.SetSelectOpen({ key: "tag-colour", open: false }),
                Picked: ({ value }) => {
                  const decoded = Schema.decodeUnknownOption(TagColour)(value);
                  return Option.isSome(decoded)
                    ? PublishingTabMsg.TagColourChanged({ colour: decoded.value })
                    : undefined;
                },
                Settled: () => undefined,
              },
              view: (select) =>
                h.div.class("inline-flex").children(
                  SelectTrigger(h, select, {
                    label: t("settings.publishing.tagsHeading"),
                    class: "w-full capitalize",
                  }),
                  select.mounted &&
                    SelectPositioner(h, select).children(
                      SelectPopup(h, select, {
                        label: t("settings.publishing.tagsHeading"),
                      }).children(
                        ...TAG_COLOURS.map((colour) =>
                          SelectItem(h, select, { value: colour, label: colour }),
                        ),
                      ),
                    ),
                ),
            }),
            DialogFooter(h, { class: "mt-1" }).children(
              Button(h, {
                variant: "ghost",
                size: "default",
                props: { disabled: model.busy },
                onPress: PublishingTabMsg.ClosedDialog(),
              }).children(t("common.cancel")),
              Button(h, {
                variant: "default",
                size: "default",
                loading: model.busy,
                props: { type: "submit" },
              }).children(icon(h, Plus, { class: "size-3.5" }), t("settings.publishing.tagAdd")),
            ),
          );
      }

      if (kind === "queue") {
        return h.form
          .attrs({ novalidate: "" })
          .class("flex flex-col gap-4 px-5 py-4")
          .on("submit", PublishingTabMsg.SubmittedQueue(), { preventDefault: true })
          .children(
            Input(h, {
              element: h.input.attrs({
                type: "text",
                placeholder: t("settings.publishing.queueNamePlaceholder"),
                "aria-label": t("settings.publishing.queueNamePlaceholder"),
                autofocus: "",
              }),
              props: { value: model.queueName, disabled: model.busy },
              onUpdate: ({ value }) => PublishingTabMsg.QueueNameChanged({ value }),
            }),
            DialogFooter(h, { class: "mt-1" }).children(
              Button(h, {
                variant: "ghost",
                size: "default",
                props: { disabled: model.busy },
                onPress: PublishingTabMsg.ClosedDialog(),
              }).children(t("common.cancel")),
              Button(h, {
                variant: "default",
                size: "default",
                loading: model.busy,
                props: { type: "submit" },
              }).children(icon(h, Plus, { class: "size-3.5" }), t("settings.publishing.queueAdd")),
            ),
          );
      }

      if (kind === "signature") {
        return h.form
          .attrs({ novalidate: "" })
          .class("flex flex-col gap-3.5 px-5 py-4")
          .on("submit", PublishingTabMsg.SubmittedSignature(), { preventDefault: true })
          .children(
            Input(h, {
              element: h.input.attrs({
                type: "text",
                placeholder: t("settings.publishing.signatureNamePlaceholder"),
                "aria-label": t("settings.publishing.signatureNamePlaceholder"),
                autofocus: "",
              }),
              props: { value: model.signatureName, disabled: model.busy },
              onUpdate: ({ value }) => PublishingTabMsg.SignatureNameChanged({ value }),
            }),
            Input(h, {
              element: h.input.attrs({
                type: "text",
                placeholder: t("settings.publishing.signatureBodyPlaceholder"),
                "aria-label": t("settings.publishing.signatureBodyPlaceholder"),
              }),
              props: { value: model.signatureText, disabled: model.busy },
              onUpdate: ({ value }) => PublishingTabMsg.SignatureTextChanged({ value }),
            }),
            DialogFooter(h, { class: "mt-1" }).children(
              Button(h, {
                variant: "ghost",
                size: "default",
                props: { disabled: model.busy },
                onPress: PublishingTabMsg.ClosedDialog(),
              }).children(t("common.cancel")),
              Button(h, {
                variant: "default",
                size: "default",
                loading: model.busy,
                props: { type: "submit" },
              }).children(
                icon(h, Plus, { class: "size-3.5" }),
                t("settings.publishing.signatureAdd"),
              ),
            ),
          );
      }

      return h.form
        .attrs({ novalidate: "" })
        .class("flex flex-col gap-4 px-5 py-4")
        .on("submit", PublishingTabMsg.SubmittedSet(), { preventDefault: true })
        .children(
          Input(h, {
            element: h.input.attrs({
              type: "text",
              placeholder: t("settings.publishing.setNamePlaceholder"),
              "aria-label": t("settings.publishing.setNamePlaceholder"),
              autofocus: "",
            }),
            props: { value: model.setName, disabled: model.busy },
            onUpdate: ({ value }) => PublishingTabMsg.SetNameChanged({ value }),
          }),
          activeAccounts.length === 0
            ? h.p
                .class("m-0 text-xs text-ink-tertiary")
                .children(t("settings.publishing.setNoConnections"))
            : h.div.class("flex flex-wrap items-center gap-1.5").children(
                ...activeAccounts.map(([accountId, entry]) => {
                  const selected = model.setAccountIds.includes(accountId);
                  const accountLabel =
                    entry.status === "pending"
                      ? entry.platform
                      : (entry.handle ?? entry.displayName ?? entry.platform);
                  return Button(h, {
                    variant: selected ? "pill-active" : "pill",
                    size: "pill-compact",
                    props: { disabled: model.busy },
                    onPress: PublishingTabMsg.ToggledSetAccount({ accountId }),
                  })
                    .key(`set-acct-${accountId}`)
                    .attr("aria-pressed", selected ? "true" : "false")
                    .children(accountLabel);
                }),
              ),
          DialogFooter(h, { class: "mt-1" }).children(
            Button(h, {
              variant: "ghost",
              size: "default",
              props: { disabled: model.busy },
              onPress: PublishingTabMsg.ClosedDialog(),
            }).children(t("common.cancel")),
            Button(h, {
              variant: "default",
              size: "default",
              loading: model.busy,
              props: { type: "submit", disabled: model.busy || activeAccounts.length === 0 },
            }).children(icon(h, Plus, { class: "size-3.5" }), t("settings.publishing.setAdd")),
          ),
        );
    };

    return h.div.class("flex flex-col gap-7").children(
      // 1. Approvals
      settingsSection(
        h,
        t("settings.publishing.approvalsHeading"),
        undefined,
        settingsCard(
          h,
          settingsRow(h, {
            label: t("settings.publishing.approvalsLabel"),
            hint: t("settings.publishing.approvalsHint"),
            control: Select(h, {
              key: "settings-approvals-select",
              props: {
                open: model.openSelect === "approvals",
                value: currentApprovals,
                disabled: model.busy,
                side: "bottom",
                align: "end",
                sideOffset: 4,
                items: (["never", "contributorsAndApplications", "always"] as const).map(
                  (value) => ({ value, label: t(approvalLabelKey[value]) }),
                ),
              },
              onEmit: {
                RequestedOpen: () =>
                  PublishingTabMsg.SetSelectOpen({ key: "approvals", open: true }),
                RequestedClose: () =>
                  PublishingTabMsg.SetSelectOpen({ key: "approvals", open: false }),
                Picked: ({ value }) => {
                  const decoded = Schema.decodeUnknownOption(ApprovalsChoice)(value);
                  return Option.isSome(decoded)
                    ? PublishingTabMsg.ChosenApprovals({ approvals: decoded.value })
                    : undefined;
                },
                Settled: () => undefined,
              },
              view: (select) =>
                h.div.class("inline-flex shrink-0").children(
                  SelectTrigger(h, select, {
                    label: t("settings.publishing.approvalsLabel"),
                    class: "min-w-[210px]",
                  }),
                  select.mounted &&
                    SelectPositioner(h, select).children(
                      SelectPopup(h, select, {
                        label: t("settings.publishing.approvalsLabel"),
                      }).children(
                        ...(["never", "contributorsAndApplications", "always"] as const).map(
                          (value) =>
                            SelectItem(h, select, {
                              value,
                              label: t(approvalLabelKey[value]),
                            }),
                        ),
                      ),
                    ),
                ),
            }),
          }),
        ),
      ),

      // 2. Labels
      settingsResourceSection(h, {
        heading: t("settings.publishing.tagsHeading"),
        actionLabel: t("settings.publishing.newLabelButton"),
        onAction: PublishingTabMsg.OpenedDialog({ dialog: "tag" }),
        actionDisabled: model.busy,
        emptyText: t("settings.publishing.tagsEmpty"),
        isEmpty: tagIds.length === 0,
        children: tagIds.map((id) =>
          TagRow(h, {
            key: `settings-tag-${id}`,
            props: { tagId: TagId.make(id), busy: model.busy },
            onEmit: {
              Removed: ({ id: removedId }) => PublishingTabMsg.RemovedTag({ id: removedId }),
            },
          }),
        ),
      }),

      // 3. Publishing queues
      settingsResourceSection(h, {
        heading: t("settings.publishing.queuesHeading"),
        actionLabel: t("settings.publishing.newQueueButton"),
        onAction: PublishingTabMsg.OpenedDialog({ dialog: "queue" }),
        actionDisabled: model.busy,
        emptyText: t("settings.publishing.queuesEmpty"),
        isEmpty: queueIds.length === 0,
        children: queueIds.map((id) =>
          QueueRow(h, {
            key: `settings-queue-${id}`,
            props: {
              queueId: QueueId.make(id),
              isDefault: defaultQueueId === id,
              busy: model.busy,
            },
            onEmit: {
              Removed: ({ id: removedId }) => PublishingTabMsg.RemovedQueue({ id: removedId }),
            },
          }),
        ),
      }),

      // 4. Signatures
      settingsResourceSection(h, {
        heading: t("settings.publishing.signaturesHeading"),
        actionLabel: t("settings.publishing.newSignatureButton"),
        onAction: PublishingTabMsg.OpenedDialog({ dialog: "signature" }),
        actionDisabled: model.busy,
        emptyText: t("settings.publishing.signaturesEmpty"),
        isEmpty: signatureIds.length === 0,
        children: signatureIds.map((id) =>
          SignatureRow(h, {
            key: `settings-signature-${id}`,
            props: {
              signatureId: SignatureId.make(id),
              isDefault: defaultSigSet.has(id),
              busy: model.busy,
            },
            onEmit: {
              Removed: ({ id: removedId }) => PublishingTabMsg.RemovedSignature({ id: removedId }),
            },
          }),
        ),
      }),

      // 5. Connection sets
      settingsResourceSection(h, {
        heading: t("settings.publishing.setsHeading"),
        actionLabel: t("settings.publishing.newSetButton"),
        onAction: PublishingTabMsg.OpenedDialog({ dialog: "set" }),
        actionDisabled: model.busy,
        emptyText: t("settings.publishing.setsEmpty"),
        isEmpty: setIds.length === 0,
        children: setIds.map((id) =>
          SetRow(h, {
            key: `settings-set-${id}`,
            props: { setId: SocialAccountSetId.make(id), busy: model.busy },
            onEmit: {
              Removed: ({ id: removedId }) => PublishingTabMsg.RemovedSet({ id: removedId }),
            },
          }),
        ),
      }),

      // Single shared creation Dialog
      Dialog(h, {
        key: "publishing-create-dialog",
        props: { open: model.activeDialog !== "none" },
        onEmit: {
          RequestedOpen: () => undefined,
          RequestedClose: () => PublishingTabMsg.ClosedDialog(),
          Settled: () => undefined,
        },
        view: (dialog) => {
          const kind = model.activeDialog;
          if (kind === "none") {
            return h.span.attr("aria-hidden", "true").class("hidden");
          }
          const meta = dialogMeta[kind];
          return (
            DialogPortal(h, dialog)?.children(
              DialogBackdrop(h, dialog),
              DialogViewport(h, dialog).children(
                DialogPopup(h, dialog, { class: "max-w-[440px] p-0" }).children(
                  h.div
                    .class(
                      "flex items-center justify-between gap-2 border-b-[0.5px] border-hairline px-5 py-3.5",
                    )
                    .children(
                      h.div
                        .class("min-w-0")
                        .children(
                          DialogTitle(h, dialog).children(t(meta.title)),
                          DialogDescription(h, dialog, { class: "mt-0.5 text-xs" }).children(
                            t(meta.description),
                          ),
                        ),
                      dialog
                        .close(Button(h, { variant: "pill-ghost", size: "icon-xs" }))
                        .attr("aria-label", t("common.close"))
                        .children(icon(h, X, { class: "size-3.5" })),
                    ),
                  renderDialogBody(kind),
                ),
              ),
            ) ?? h.span.attr("aria-hidden", "true").class("hidden")
          );
        },
      }),
    );
  },
});
