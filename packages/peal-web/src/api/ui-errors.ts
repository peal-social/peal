import { Cause, Option } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { Html } from "effect/ui/html";
import { uiAlert, uiButton, uiLinkButton } from "peal-ui/effect/primitives";
import { wordedRefusals } from "#api/refusals.ts";
import type { Translator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";
import type { Locale } from "#routes.ts";

const wordedSet: ReadonlySet<string> = new Set(wordedRefusals);

/** Structural shape of any `@alchemy.run/domain/EffectUI` command failure. */
export type AnyCommandFailure =
  | {
      readonly _tag: "Rejected";
      readonly commandId: string;
      readonly rejection: { readonly _tag: string };
    }
  | {
      readonly _tag: "Denied";
      readonly commandId: string;
      readonly error: { readonly _tag: string };
    }
  | { readonly _tag: "Unknown"; readonly commandId: string }
  | {
      readonly _tag: "TimedOut";
      readonly commandId: string;
      readonly receipt: { readonly stream: string; readonly version: number };
    };

/** Structural shape of any `@alchemy.run/domain/EffectUI` query or view read failure. */
export type AnyReadFailure =
  | { readonly _tag: "Rejected"; readonly rejection: { readonly _tag: string } }
  | { readonly _tag: "Denied"; readonly error: { readonly _tag: string } }
  | { readonly _tag: "TimedOut" }
  | { readonly _tag: "Unknown" };

/** Look up a domain rejection or denial tag in the `Refusals` i18n catalogue. */
export const wordRefusalTag = (tag: string, tr: Translator): string => {
  const key = wordedSet.has(tag) ? `Refusals.${tag}` : "Refusals.generic";

  return tr.t(key);
};

/** Optional custom tag wording resolver (e.g. Staff.errors.* before Refusals.*). */
export type TagWorder = (tag: string, tr: Translator) => string;

/** Human-readable copy for any `@alchemy.run/domain/EffectUI` command failure. */
export const wordCommandFailure = (
  failure: AnyCommandFailure,
  tr: Translator,
  wordTag: TagWorder = wordRefusalTag,
): string => {
  switch (failure._tag) {
    case "Rejected": {
      return wordTag(failure.rejection._tag, tr);
    }

    case "Denied": {
      return wordTag(failure.error._tag, tr);
    }

    case "Unknown": {
      return tr.t("Refusals.unknown");
    }

    case "TimedOut": {
      return tr.t("Refusals.unknown");
    }
  }
};

/** Human-readable copy for any `@alchemy.run/domain/EffectUI` read failure. */
export const wordReadFailure = (
  failure: AnyReadFailure | undefined,
  tr: Translator,
  fallbackKey?: string,
  wordTag: TagWorder = wordRefusalTag,
): string => {
  if (failure === undefined) {
    return fallbackKey === undefined ? tr.t("Refusals.generic") : tr.t(fallbackKey);
  }

  switch (failure._tag) {
    case "Rejected": {
      return wordTag(failure.rejection._tag, tr);
    }

    case "Denied": {
      return wordTag(failure.error._tag, tr);
    }

    case "TimedOut":
    case "Unknown": {
      return fallbackKey === undefined ? tr.t("Refusals.generic") : tr.t(fallbackKey);
    }
  }
};

/** Extract the typed `ViewFailure` / `QueryFailure` from a failed `AsyncResult`. */
export const readFailureOf = <A, E extends AnyReadFailure>(
  result: AsyncResult.AsyncResult<A, E>,
): E | undefined =>
  AsyncResult.isFailure(result)
    ? result.cause.pipe(Cause.findErrorOption, Option.getOrUndefined)
    : undefined;

/** Whether a command or read failure is a refusal caused by session/2FA state. */
export const denialKindOf = (
  failure: AnyCommandFailure | AnyReadFailure | undefined,
): "none" | "signIn" | "twoStep" => {
  if (failure === undefined) {
    return "none";
  }

  if (failure._tag === "Rejected") {
    return failure.rejection._tag === "StaffOnly" ? "signIn" : "none";
  }

  if (failure._tag !== "Denied") {
    return "none";
  }

  if (
    failure.error._tag === "SecondStepRequired" ||
    failure.error._tag === "SecondFactorRequired"
  ) {
    return "twoStep";
  }

  if (
    failure.error._tag === "NotSignedIn" ||
    failure.error._tag === "Unauthorized" ||
    failure.error._tag === "StaffOnly"
  ) {
    return "signIn";
  }

  return "none";
};

/**
 * Renders an alert for a typed Domain command failure:
 * - `Rejected`: worded via `Refusals.<tag>` (or custom `wordTag`)
 * - `Denied`: worded + inline sign-in / 2FA recovery link/action
 * - `Unknown`: worded + Retry button resending the exact `failure.commandId`
 * - `TimedOut`: informs the user the write committed (never offers a duplicate write)
 */
export const commandFailureAlert = <Msg>(
  h: Html.H<Msg>,
  failure: AnyCommandFailure,
  options: {
    readonly locale: Locale;
    readonly tr: Translator;
    readonly onRetry?: ((commandId: string) => Msg) | undefined;
    readonly wordTag?: TagWorder | undefined;
    readonly workspaceId?: string | undefined;
  },
) => {
  const { locale, onRetry, tr, wordTag, workspaceId } = options;
  const description = wordCommandFailure(failure, tr, wordTag);
  const denial = denialKindOf(failure);

  return h.div.class("flex flex-col gap-2").children(
    uiAlert(h, { description, variant: "destructive" }),
    failure._tag === "Unknown" &&
      onRetry !== undefined &&
      h.div.class("flex justify-end").children(
        uiButton(h, {
          onPress: onRetry(failure.commandId),
          size: "xs",
          variant: "outline",
        }).children(tr.t("ChannelsPage.retry")),
      ),
    denial === "signIn" &&
      h.div.class("flex justify-end").children(
        uiLinkButton(h, {
          href: localizePath("/login", locale),
          size: "xs",
          variant: "outline",
        }).children(tr.t("UserMenu.signIn")),
      ),
    denial === "twoStep" &&
      workspaceId !== undefined &&
      h.div.class("flex justify-end").children(
        uiLinkButton(h, {
          href: localizePath(`/${workspaceId}/settings/account/security`, locale),
          size: "xs",
          variant: "outline",
        }).children(tr.t("WorkspaceShell.pages.accountSecurity")),
      ),
  );
};

/**
 * Renders an alert for a failed View or Query read, including `Denied` recovery
 * (Sign in / 2FA settings + optional reconnect/invalidate button).
 */
export const readFailureAlert = <Msg>(
  h: Html.H<Msg>,
  failure: AnyReadFailure | undefined,
  options: {
    readonly fallbackKey?: string | undefined;
    readonly locale: Locale;
    readonly onRetry?: Msg | undefined;
    readonly tr: Translator;
    readonly wordTag?: TagWorder | undefined;
    readonly workspaceId?: string | undefined;
  },
) => {
  const { fallbackKey, locale, onRetry, tr, wordTag, workspaceId } = options;
  const description = wordReadFailure(failure, tr, fallbackKey, wordTag);
  const denial = denialKindOf(failure);

  return h.div.class("flex flex-col gap-2").children(
    uiAlert(h, { description, variant: "destructive" }),
    h.div.class("flex flex-wrap justify-end gap-2").children(
      denial === "signIn" &&
        uiLinkButton(h, {
          href: localizePath("/login", locale),
          size: "xs",
          variant: "outline",
        }).children(tr.t("UserMenu.signIn")),
      denial === "twoStep" &&
        workspaceId !== undefined &&
        uiLinkButton(h, {
          href: localizePath(`/${workspaceId}/settings/account/security`, locale),
          size: "xs",
          variant: "outline",
        }).children(tr.t("WorkspaceShell.pages.accountSecurity")),
      onRetry !== undefined &&
        uiButton(h, {
          onPress: onRetry,
          size: "xs",
          variant: "outline",
        }).children(tr.t("ChannelsPage.retry")),
    ),
  );
};
