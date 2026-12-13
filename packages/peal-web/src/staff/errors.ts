import { Cause, Exit, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { Html } from "effect/ui/html";
import { uiAlert, uiButton, uiLinkButton } from "peal-ui/effect/primitives";
import { refusalOf, refusalOfResult } from "#api/refusals.ts";
import { StaffRefused } from "#api/staff.ts";
import type { StaffFailure } from "#api/staff.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import type { AnyCommandFailure, AnyReadFailure } from "#api/ui-errors.ts";
import type { Translator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";
import type { Locale } from "#routes.ts";

/** Why a staff action failed, as the Staff.errors catalogue explains it. */
export const StaffErrorKeySchema = Schema.Literals([
  "answeredAlready",
  "banned",
  "creditProblemGone",
  "expired",
  "gone",
  "invalidPeriod",
  "linkGone",
  "notBanned",
  "notBillingWorkspace",
  "notOfficer",
  "notStaff",
  "self",
  "staff",
  "twoStepRequired",
  "unknown",
]);

export type StaffErrorKey = typeof StaffErrorKeySchema.Type;

// The models' refusals, by tag, as the staff's HTTP calls answer them
// (`StaffRefused`): the session's first (nobody signed in, or not staff,
// or staff without the second step the server asks of them), then each
// model's own.
const reasons: ReadonlyMap<string, StaffErrorKey> = new Map([
  ["Unauthorized", "notStaff"],
  ["StaffOnly", "notStaff"],
  ["SecondStepRequired", "twoStepRequired"],
  ["NotOfficer", "notOfficer"],
  ["LinkNotFound", "linkGone"],
  ["NotBillingWorkspace", "notBillingWorkspace"],
  ["CreditProblemNotFound", "creditProblemGone"],
  ["RequestAlreadyAnswered", "answeredAlready"],
  ["InvalidPeriod", "invalidPeriod"],
  // The server's own refusals of an action on an account (its staff routes).
  ["UserNotFound", "gone"],
  ["OwnAccount", "self"],
  ["StaffAccount", "staff"],
  ["AccountBanned", "banned"],
  ["AccountNotBanned", "notBanned"],
  ["BanEnded", "expired"],
]);

const decodeRefused = Schema.decodeUnknownOption(
  Schema.TaggedStruct("StaffRefused", { tag: Schema.String }),
);

/** The catalogue key of a refusal's tag; anything else is unknown. */
export const staffErrorKeyOfTag = (tag: string): StaffErrorKey => reasons.get(tag) ?? "unknown";

/**
 * The catalogue key that explains how a staff action ended, or none if it
 * worked. Anything but the models' own refusals, such as the server being
 * down, is unknown.
 */
export const staffErrorKey = <A, E>(exit: Exit.Exit<A, E>): Option.Option<StaffErrorKey> =>
  Exit.isSuccess(exit)
    ? Option.none()
    : exit.cause.pipe(
        Cause.findErrorOption,
        Option.flatMap(decodeRefused),
        Option.map(({ tag }) => staffErrorKeyOfTag(tag)),
        Option.getOrElse((): StaffErrorKey => "unknown"),
        Option.some,
      );

/** Localized copy from the `Staff.errors.*` catalogue for a classified staff error key. */
export const wordStaffErrorKey = (key: StaffErrorKey, tr: Translator): string =>
  tr.t(`Staff.errors.${key}`);

/**
 * Localized copy for any refusal tag in the Staff Console:
 * 1. Staff-specific catalogue (`Staff.errors.*`) via `staffErrorKeyOfTag`
 * 2. Shared domain refusals (`Refusals.*`) via `#api/refusals.ts` (`refusalOf`)
 * 3. `Staff.errors.unknown`
 */
export const wordStaffTag = (tag: string, tr: Translator): string => {
  const key = staffErrorKeyOfTag(tag);

  if (key !== "unknown") {
    return wordStaffErrorKey(key, tr);
  }

  const refusal = refusalOf(Cause.fail({ _tag: tag }));

  if (refusal._tag === "Refused" && refusal.key !== "generic") {
    return tr.t(`Refusals.${refusal.key}`);
  }

  return tr.t("Staff.errors.unknown");
};

/** Classify an HTTP `StaffFailure` (`StaffRefused | StaffUnreachable`) into key + raw tag. */
export const classifyStaffFailure = (
  failure: StaffFailure,
): { readonly key: StaffErrorKey; readonly tag: string | null } => {
  const key = failure.pipe(
    Exit.fail,
    staffErrorKey,
    Option.getOrElse((): StaffErrorKey => "unknown"),
  );

  return {
    key,
    tag: Schema.is(StaffRefused)(failure) ? failure.tag : null,
  };
};

/** Localized copy for an HTTP `StaffFailure` (`StaffRefused | StaffUnreachable`). */
export const wordStaffFailure = (failure: StaffFailure, tr: Translator): string => {
  const { key, tag } = classifyStaffFailure(failure);

  if (key !== "unknown") {
    return wordStaffErrorKey(key, tr);
  }

  return tag === null ? wordStaffErrorKey("unknown", tr) : wordStaffTag(tag, tr);
};

/**
 * Renders a staff command failure alert via `commandFailureAlert`, using
 * `Staff.errors.*` wording first while preserving Retry (`commandId`), Sign-in,
 * and 2FA recovery actions.
 */
export const staffCommandFailureAlert = <Msg>(
  h: Html.H<Msg>,
  failure: AnyCommandFailure,
  options: {
    readonly locale: Locale;
    readonly onRetry?: ((commandId: string) => Msg) | undefined;
    readonly tr: Translator;
    readonly workspaceId?: string | undefined;
  },
) =>
  commandFailureAlert(h, failure, {
    ...options,
    wordTag: wordStaffTag,
  });

/**
 * Renders a staff Domain read failure alert via `readFailureAlert`, using
 * `Staff.errors.*` wording first while falling back to `#api/refusals.ts`.
 */
export const staffReadFailureAlert = <Msg, A, E extends AnyReadFailure>(
  h: Html.H<Msg>,
  resultOrFailure: AsyncResult.AsyncResult<A, E> | AnyReadFailure | undefined,
  options: {
    readonly fallbackKey?: string | undefined;
    readonly locale: Locale;
    readonly onRetry?: Msg | undefined;
    readonly tr: Translator;
    readonly workspaceId?: string | undefined;
  },
) => {
  const failure =
    resultOrFailure !== undefined && "_tag" in resultOrFailure && "waiting" in resultOrFailure
      ? readFailureOf(resultOrFailure)
      : resultOrFailure;

  return readFailureAlert(h, failure, {
    ...options,
    fallbackKey: options.fallbackKey ?? "Staff.errors.unknown",
    wordTag: wordStaffTag,
  });
};

/** Structural shape of a classified HTTP staff query error. */
export interface StaffHttpErrorLike {
  readonly errorKey: StaffErrorKey;
  readonly message: string;
  readonly tag: string | null;
}

/**
 * Renders an alert for a failed HTTP staff query (`StaffHealthQuery`,
 * `StaffUsersQuery`, `StaffUserDetailQuery`, `StaffRateLimitsQuery`),
 * resolving localized copy through `#staff/errors.ts` + `#api/refusals.ts`
 * with Sign-in and optional Retry recovery actions.
 */
export const staffHttpErrorAlert = <Msg, A, E extends StaffHttpErrorLike>(
  h: Html.H<Msg>,
  result: AsyncResult.AsyncResult<A, E>,
  options: {
    readonly locale: Locale;
    readonly onRetry?: Msg | undefined;
    readonly tr: Translator;
  },
) => {
  const { locale, onRetry, tr } = options;
  const err = AsyncResult.isFailure(result)
    ? result.cause.pipe(Cause.findErrorOption, Option.getOrUndefined)
    : undefined;
  const key: StaffErrorKey = err?.errorKey ?? "unknown";
  const refusal = refusalOfResult(result);
  const description =
    key !== "unknown"
      ? wordStaffErrorKey(key, tr)
      : err !== undefined && err.tag !== null
        ? wordStaffTag(err.tag, tr)
        : Option.match(refusal, {
            onNone: () => wordStaffErrorKey("unknown", tr),
            onSome: (found) =>
              found._tag === "Refused" && found.key !== "generic"
                ? tr.t(`Refusals.${found.key}`)
                : wordStaffErrorKey("unknown", tr),
          });

  return staffActionErrorAlert(
    h,
    { errorKey: key, tag: err?.tag ?? null },
    {
      description,
      locale,
      onRetry,
      tr,
    },
  );
};

/**
 * Renders an alert for an HTTP staff action error (`StaffRefused` /
 * `StaffUnreachable` stored in component state), offering Sign-in recovery
 * when the staff session ended (`notStaff`).
 */
export const staffActionErrorAlert = <Msg>(
  h: Html.H<Msg>,
  failure: { readonly errorKey: StaffErrorKey; readonly tag?: string | null | undefined },
  options: {
    readonly description?: string | undefined;
    readonly locale: Locale;
    readonly onRetry?: Msg | undefined;
    readonly tr: Translator;
  },
) => {
  const { locale, onRetry, tr } = options;
  const description =
    options.description ??
    (failure.errorKey !== "unknown"
      ? wordStaffErrorKey(failure.errorKey, tr)
      : failure.tag !== undefined && failure.tag !== null
        ? wordStaffTag(failure.tag, tr)
        : wordStaffErrorKey("unknown", tr));
  const needsSignIn = failure.errorKey === "notStaff";

  return h.div.class("flex flex-col gap-2").children(
    uiAlert(h, { description, variant: "destructive" }),
    (needsSignIn || onRetry !== undefined) &&
      h.div.class("flex flex-wrap justify-end gap-2").children(
        needsSignIn &&
          uiLinkButton(h, {
            href: localizePath("/login", locale),
            size: "xs",
            variant: "outline",
          }).children(tr.t("UserMenu.signIn")),
        onRetry !== undefined &&
          uiButton(h, {
            onPress: onRetry,
            size: "xs",
            variant: "outline",
          }).children(tr.t("ChannelsPage.retry")),
      ),
  );
};
