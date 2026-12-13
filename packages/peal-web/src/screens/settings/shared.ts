import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { ExternalLink, Plus } from "lucide";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import {
  DenialTagSchema,
  extractDenialTagFromFailure,
  extractQueryDenialTag,
  isRejectionQueryCause,
  type DenialTag,
} from "#sync/refusals";
import { Button } from "#ui/button";
import { Card } from "#ui/card";
import { toastError, toastSuccess } from "#ui/toast";

/** Shared elevated Settings card surface (`bg-surface-subtle` with 0.5px hairlines). */
export const settingsCard = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: ReadonlyArray<View.Content<Msg, R>>
) =>
  Card(h, {
    class: "overflow-hidden bg-surface-subtle shadow-none divide-y-[0.5px] divide-hairline",
  }).children(...children);

export const settingsSection = <Msg, R = never>(
  h: Html.H<Msg>,
  heading: string,
  description: string | undefined,
  ...children: ReadonlyArray<View.Content<Msg, R>>
) =>
  h.section
    .class("flex flex-col gap-2.5")
    .children(
      h.div
        .class("flex flex-col gap-0.5")
        .children(
          h.h2
            .class("m-0 text-[15px] font-medium tracking-[-0.01em] text-ink-primary")
            .children(heading),
          description !== undefined &&
            h.p.class("m-0 text-xs text-ink-tertiary").children(description),
        ),
      ...children,
    );

/**
 * Calm 2-column settings row: label + optional hint on the left, interactive control on the right.
 */
export const settingsRow = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly hint?: string | undefined;
    readonly htmlFor?: string | undefined;
    readonly control: View.Content<Msg, R>;
  },
) =>
  h.div
    .class(
      "flex flex-col gap-2 px-4 py-3.5 tablet:flex-row tablet:items-center tablet:justify-between tablet:gap-4",
    )
    .children(
      h.div
        .class("flex min-w-0 flex-col gap-0.5")
        .children(
          options.htmlFor === undefined
            ? h.span.class("text-[13px] font-medium text-ink-primary").children(options.label)
            : h.label
                .attrs({ for: options.htmlFor })
                .class("text-[13px] font-medium text-ink-primary")
                .children(options.label),
          options.hint !== undefined &&
            h.span.class("text-xs text-ink-tertiary").children(options.hint),
        ),
      h.div.class("flex shrink-0 items-center gap-2").children(options.control),
    );

/**
 * Quiet resource management section matching the workspace settings pattern:
 * - Section header with optional `Docs ↗` link and right-aligned `+ New …` button when populated.
 * - Calm single-row empty card (`emptyText` on the left + `+ New …` button on the right) when empty.
 * - Zero permanent inline creation forms; creation always launches a clean `#ui/dialog`.
 */
export const settingsResourceSection = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly heading: string;
    readonly description?: string | undefined;
    readonly docsHref?: string | undefined;
    readonly actionLabel: string;
    readonly onAction: Msg;
    readonly actionDisabled?: boolean | undefined;
    readonly emptyText: string;
    readonly forbidden?: boolean | undefined;
    readonly isEmpty: boolean;
    readonly banner?: View.Content<Msg, R> | undefined;
    readonly children: ReadonlyArray<View.Content<Msg, R>>;
  },
) => {
  const newButton = Button(h, {
    variant: "pill",
    size: "pill",
    class: "shrink-0 text-ink-primary",
    props: { disabled: options.actionDisabled === true },
    onPress: options.onAction,
  }).children(icon(h, Plus, { class: "size-3 text-ink-tertiary" }), options.actionLabel);

  const renderCardBody = () => {
    if (options.forbidden === true) {
      return settingsCard(
        h,
        h.p
          .class("m-0 px-4 py-3.5 text-xs text-ink-secondary")
          .children(t("settings.error.permission")),
      );
    }
    if (options.isEmpty) {
      return settingsCard(
        h,
        h.div
          .class("flex flex-wrap items-center justify-between gap-3 px-4 py-3.5")
          .children(
            h.span.class("text-xs text-ink-tertiary").children(options.emptyText),
            newButton,
          ),
      );
    }
    return settingsCard(h, ...options.children);
  };

  return h.section.class("flex flex-col gap-2.5").children(
    h.div.class("flex flex-wrap items-end justify-between gap-2").children(
      h.div.class("flex min-w-0 flex-col gap-0.5").children(
        h.div.class("flex items-center gap-2").children(
          h.h2
            .class("m-0 text-[15px] font-medium tracking-[-0.01em] text-ink-primary")
            .children(options.heading),
          options.docsHref !== undefined &&
            h.a
              .attrs({
                href: options.docsHref,
                target: "_blank",
                rel: "noopener noreferrer",
              })
              .class(
                "inline-flex items-center gap-1 rounded-full border-[0.5px] border-hairline px-2 py-0.5 " +
                  "text-[11px] font-medium text-ink-tertiary no-underline transition-colors " +
                  "hover:border-control hover:text-ink-primary",
              )
              .children(t("settings.api.docsLink"), icon(h, ExternalLink, { class: "size-2.5" })),
        ),
        options.description !== undefined &&
          h.p.class("m-0 text-xs text-ink-tertiary").children(options.description),
      ),
      options.forbidden !== true && !options.isEmpty && newButton,
    ),
    options.banner,
    renderCardBody(),
  );
};

const SettingsRejectionTagSchema = Schema.Literals([
  "MissingPermission",
  "PersonRequired",
  "SecondFactorRequired",
  "LastOwner",
  "NoRoom",
]);
type SettingsRejectionTag = typeof SettingsRejectionTagSchema.Type;

const SettingsFailureSchema = Schema.Union([
  Schema.TaggedStruct("Denied", {}),
  Schema.TaggedStruct("Rejected", {
    rejection: Schema.Struct({ _tag: SettingsRejectionTagSchema }),
  }),
]);

const decodeSettingsFailure = Schema.decodeUnknownOption(SettingsFailureSchema);

const settingsRejectionMessages = {
  MissingPermission: t("settings.error.permission"),
  PersonRequired: t("settings.error.permission"),
  SecondFactorRequired: t("settings.general.twoStepOwnerNeeded"),
  LastOwner: t("settings.members.lastOwner"),
  NoRoom: t("settings.members.noRoom"),
} satisfies Record<SettingsRejectionTag, string>;

export const formatSettingsError = <E>(failure: E): string => {
  if (extractDenialTagFromFailure(failure) === "SecondStepRequired") {
    return t("common.secondStepRequired");
  }
  const decoded = decodeSettingsFailure(failure);
  if (Option.isNone(decoded)) {
    return t("settings.error.action");
  }
  return Match.valueTags(decoded.value, {
    Denied: () => t("settings.error.permission"),
    Rejected: ({ rejection }) => settingsRejectionMessages[rejection._tag],
  });
};

export const isMissingPermissionResult = (
  result: AsyncResult.AsyncResult<unknown, unknown>,
): boolean =>
  AsyncResult.isFailure(result) && isRejectionQueryCause(result.cause, "MissingPermission");

export const queryDenialMsg = <M>(
  result: AsyncResult.AsyncResult<unknown, unknown>,
  make: (tag: DenialTag) => M,
): M | undefined => {
  if (!AsyncResult.isFailure(result)) {
    return undefined;
  }
  const denial = extractQueryDenialTag(result.cause);
  return denial === null ? undefined : make(denial);
};

export interface SettledOutcome {
  readonly ok: boolean;
  readonly status: string | null;
  readonly error: string | null;
  readonly denial: DenialTag | null;
}

export const matchSettingsCommand = <A, E, R, K extends Command.Kind, M>(
  cmd: Command.Unmatched<A, E, R, K>,
  toMsg: (outcome: SettledOutcome) => M,
  successStatus: string = t("settings.saved"),
) =>
  cmd.pipe(
    Command.match({
      onSuccess: () =>
        toMsg({
          ok: true,
          status: successStatus,
          error: null,
          denial: null,
        }),
      onFailure: (failure) =>
        toMsg({
          ok: false,
          status: null,
          error: formatSettingsError(failure),
          denial: extractDenialTagFromFailure(failure),
        }),
    }),
  );

export const SettingsTabEvents = UiSchema.TaggedEnum({
  WorkspaceUpdated: {},
  DenialDetected: { tag: DenialTagSchema },
});

export const SettledFields = {
  ok: Schema.Boolean,
  status: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  denial: Schema.NullOr(DenialTagSchema),
};

export const outcomeToastMessage = (outcome: SettledOutcome) => {
  if (outcome.denial !== null) {
    return null;
  }
  if (outcome.ok && outcome.status !== null) {
    return toastSuccess("settings-saved", outcome.status);
  }
  if (!outcome.ok && outcome.error !== null) {
    return toastError("settings-error", outcome.error);
  }
  return null;
};
