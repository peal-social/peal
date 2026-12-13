import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Plus, Trash2 } from "lucide";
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
  settingsSection,
  SettingsTabEvents,
} from "#screens/settings/shared";
import { PublishingUI, SocialAccountsUI } from "#sync/domain";
import { DenialTagSchema } from "#sync/refusals";
import { Badge } from "#ui/badge";
import { Button } from "#ui/button";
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
// Main Settings > Publishing tab
// ---------------------------------------------------------------------------

const PublishingTabMsg = UiSchema.TaggedEnum({
  SetSelectOpen: { key: Schema.String, open: Schema.Boolean },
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
      const base = $.evolve({
        busy: false,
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

    return h.div.class("flex flex-col gap-6").children(
      // 1. Approvals
      settingsSection(
        h,
        t("settings.publishing.approvalsHeading"),
        undefined,
        settingsCard(
          h,
          h.div
            .class(
              "flex flex-col gap-2.5 px-4 py-3.5 tablet:flex-row tablet:items-center tablet:justify-between tablet:gap-4",
            )
            .children(
              h.div
                .class("flex min-w-0 flex-col gap-0.5")
                .children(
                  h.span
                    .class("text-[13px] font-medium text-ink-primary")
                    .children(t("settings.publishing.approvalsLabel")),
                  h.span
                    .class("text-xs text-ink-tertiary")
                    .children(t("settings.publishing.approvalsHint")),
                ),
              Select(h, {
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
            ),
        ),
      ),

      // 2. Labels (Tags)
      settingsSection(
        h,
        t("settings.publishing.tagsHeading"),
        undefined,
        settingsCard(
          h,
          h.form
            .attrs({ novalidate: "" })
            .class("flex flex-wrap items-center gap-2 px-4 py-3")
            .on("submit", PublishingTabMsg.SubmittedTag(), { preventDefault: true })
            .children(
              h.div.class("min-w-[160px] flex-1").children(
                Input(h, {
                  element: h.input.attrs({
                    type: "text",
                    placeholder: t("settings.publishing.tagNamePlaceholder"),
                    "aria-label": t("settings.publishing.tagNamePlaceholder"),
                  }),
                  props: { value: model.tagName, disabled: model.busy },
                  onUpdate: ({ value }) => PublishingTabMsg.TagNameChanged({ value }),
                }),
              ),
              Select(h, {
                key: "settings-tag-colour",
                props: {
                  open: model.openSelect === "tag-colour",
                  value: model.tagColour,
                  disabled: model.busy,
                  side: "bottom",
                  align: "end",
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
                  h.div.class("inline-flex shrink-0").children(
                    SelectTrigger(h, select, {
                      label: "Label colour",
                      class: "min-w-[96px] capitalize",
                    }),
                    select.mounted &&
                      SelectPositioner(h, select).children(
                        SelectPopup(h, select, { label: "Label colour" }).children(
                          ...TAG_COLOURS.map((colour) =>
                            SelectItem(h, select, { value: colour, label: colour }),
                          ),
                        ),
                      ),
                  ),
              }),
              Button(h, {
                variant: "default",
                size: "default",
                props: { type: "submit", disabled: model.busy },
              }).children(icon(h, Plus, { class: "size-3.5" }), t("settings.publishing.tagAdd")),
            ),
          ...(tagIds.length === 0
            ? [
                h.p
                  .class("m-0 px-4 py-3 text-xs text-ink-tertiary")
                  .children(t("settings.publishing.tagsEmpty")),
              ]
            : tagIds.map((id) =>
                TagRow(h, {
                  key: `settings-tag-${id}`,
                  props: { tagId: TagId.make(id), busy: model.busy },
                  onEmit: {
                    Removed: ({ id: removedId }) => PublishingTabMsg.RemovedTag({ id: removedId }),
                  },
                }),
              )),
        ),
      ),

      // 3. Publishing queues
      settingsSection(
        h,
        t("settings.publishing.queuesHeading"),
        undefined,
        settingsCard(
          h,
          h.form
            .attrs({ novalidate: "" })
            .class("flex flex-wrap items-center gap-2 px-4 py-3")
            .on("submit", PublishingTabMsg.SubmittedQueue(), { preventDefault: true })
            .children(
              h.div.class("min-w-[180px] flex-1").children(
                Input(h, {
                  element: h.input.attrs({
                    type: "text",
                    placeholder: t("settings.publishing.queueNamePlaceholder"),
                    "aria-label": t("settings.publishing.queueNamePlaceholder"),
                  }),
                  props: { value: model.queueName, disabled: model.busy },
                  onUpdate: ({ value }) => PublishingTabMsg.QueueNameChanged({ value }),
                }),
              ),
              Button(h, {
                variant: "default",
                size: "default",
                props: { type: "submit", disabled: model.busy },
              }).children(icon(h, Plus, { class: "size-3.5" }), t("settings.publishing.queueAdd")),
            ),
          ...(queueIds.length === 0
            ? [
                h.p
                  .class("m-0 px-4 py-3 text-xs text-ink-tertiary")
                  .children(t("settings.publishing.queuesEmpty")),
              ]
            : queueIds.map((id) =>
                QueueRow(h, {
                  key: `settings-queue-${id}`,
                  props: {
                    queueId: QueueId.make(id),
                    isDefault: defaultQueueId === id,
                    busy: model.busy,
                  },
                  onEmit: {
                    Removed: ({ id: removedId }) =>
                      PublishingTabMsg.RemovedQueue({ id: removedId }),
                  },
                }),
              )),
        ),
      ),

      // 4. Signatures
      settingsSection(
        h,
        t("settings.publishing.signaturesHeading"),
        undefined,
        settingsCard(
          h,
          h.form
            .attrs({ novalidate: "" })
            .class("flex flex-col gap-2 px-4 py-3")
            .on("submit", PublishingTabMsg.SubmittedSignature(), { preventDefault: true })
            .children(
              h.div.class("flex flex-wrap items-center gap-2").children(
                h.div.class("min-w-[160px] flex-1").children(
                  Input(h, {
                    element: h.input.attrs({
                      type: "text",
                      placeholder: t("settings.publishing.signatureNamePlaceholder"),
                      "aria-label": t("settings.publishing.signatureNamePlaceholder"),
                    }),
                    props: { value: model.signatureName, disabled: model.busy },
                    onUpdate: ({ value }) => PublishingTabMsg.SignatureNameChanged({ value }),
                  }),
                ),
                h.div.class("min-w-[200px] flex-[2]").children(
                  Input(h, {
                    element: h.input.attrs({
                      type: "text",
                      placeholder: t("settings.publishing.signatureBodyPlaceholder"),
                      "aria-label": t("settings.publishing.signatureBodyPlaceholder"),
                    }),
                    props: { value: model.signatureText, disabled: model.busy },
                    onUpdate: ({ value }) => PublishingTabMsg.SignatureTextChanged({ value }),
                  }),
                ),
                Button(h, {
                  variant: "default",
                  size: "default",
                  props: { type: "submit", disabled: model.busy },
                }).children(
                  icon(h, Plus, { class: "size-3.5" }),
                  t("settings.publishing.signatureAdd"),
                ),
              ),
            ),
          ...(signatureIds.length === 0
            ? [
                h.p
                  .class("m-0 px-4 py-3 text-xs text-ink-tertiary")
                  .children(t("settings.publishing.signaturesEmpty")),
              ]
            : signatureIds.map((id) =>
                SignatureRow(h, {
                  key: `settings-signature-${id}`,
                  props: {
                    signatureId: SignatureId.make(id),
                    isDefault: defaultSigSet.has(id),
                    busy: model.busy,
                  },
                  onEmit: {
                    Removed: ({ id: removedId }) =>
                      PublishingTabMsg.RemovedSignature({ id: removedId }),
                  },
                }),
              )),
        ),
      ),

      // 5. Connection sets
      settingsSection(
        h,
        t("settings.publishing.setsHeading"),
        undefined,
        settingsCard(
          h,
          h.form
            .attrs({ novalidate: "" })
            .class("flex flex-col gap-2.5 px-4 py-3")
            .on("submit", PublishingTabMsg.SubmittedSet(), { preventDefault: true })
            .children(
              h.div.class("flex flex-wrap items-center gap-2").children(
                h.div.class("min-w-[180px] flex-1").children(
                  Input(h, {
                    element: h.input.attrs({
                      type: "text",
                      placeholder: t("settings.publishing.setNamePlaceholder"),
                      "aria-label": t("settings.publishing.setNamePlaceholder"),
                    }),
                    props: { value: model.setName, disabled: model.busy },
                    onUpdate: ({ value }) => PublishingTabMsg.SetNameChanged({ value }),
                  }),
                ),
                Button(h, {
                  variant: "default",
                  size: "default",
                  props: {
                    type: "submit",
                    disabled: model.busy || activeAccounts.length === 0,
                  },
                }).children(icon(h, Plus, { class: "size-3.5" }), t("settings.publishing.setAdd")),
              ),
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
            ),
          ...(setIds.length === 0
            ? [
                h.p
                  .class("m-0 px-4 py-3 text-xs text-ink-tertiary")
                  .children(t("settings.publishing.setsEmpty")),
              ]
            : setIds.map((id) =>
                SetRow(h, {
                  key: `settings-set-${id}`,
                  props: { setId: SocialAccountSetId.make(id), busy: model.busy },
                  onEmit: {
                    Removed: ({ id: removedId }) => PublishingTabMsg.RemovedSet({ id: removedId }),
                  },
                }),
              )),
        ),
      ),
    );
  },
});
