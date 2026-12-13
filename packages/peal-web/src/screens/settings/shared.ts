import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema, type View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { t } from "#lib/i18n";
import {
  DenialTagSchema,
  extractDenialTagFromFailure,
  extractQueryDenialTag,
  isRejectionQueryCause,
  type DenialTag,
} from "#sync/refusals";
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
