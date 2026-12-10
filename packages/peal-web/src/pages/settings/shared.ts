import { DateTime, Effect, Exit, Option, Redacted, Schema } from "effect";
import { Command } from "effect/ui";
import { Html } from "effect/ui/html";
import { Email } from "peal-domain-access/Invitation/Invitation.id";
import { Colour } from "peal-domain-publishing/Tag/CreateTag.command";
import { Role } from "peal-domain-shared/Role";
import { uiAlert } from "peal-ui/effect/primitives";
import { commandFailureAlert } from "#api/ui-errors.ts";
import type { AnyCommandFailure } from "#api/ui-errors.ts";
import type { Translator } from "#i18n/translator.ts";
import type { Locale } from "#routes.ts";
import { apiErrorKey, settingsErrorKey } from "#settings/errors.ts";

export const LocaleSchema = Schema.Literals(["en", "fr"]);

export const decodeRole = Schema.decodeUnknownOption(Role);
export const decodeEmail = Schema.decodeUnknownOption(Email);
export const decodeColour = Schema.decodeUnknownOption(Colour);

export const formatMediumDate = (locale: "en" | "fr", value: DateTime.Utc): string =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
  }).format(DateTime.toDateUtc(value));

export const settingsCommandFailureAlert = <Msg>(
  h: Html.H<Msg>,
  failure: AnyCommandFailure,
  options: {
    readonly locale: Locale;
    readonly tr: Translator;
    readonly onRetry?: ((commandId: string) => Msg) | undefined;
    readonly workspaceId?: string | undefined;
  },
) => {
  if (failure._tag === "Rejected") {
    const key = apiErrorKey(Exit.fail(failure.rejection));

    if (Option.isSome(key) && key.value !== "unknown") {
      return uiAlert(h, {
        description: options.tr.t(`Settings.errors.${key.value}`),
        variant: "destructive",
      });
    }
  }

  return commandFailureAlert(h, failure, options);
};

export const wordSettingsAuthError = (
  error: { readonly code: string; readonly message: string; readonly status?: number | undefined },
  tr: Translator,
): string => {
  const key = settingsErrorKey({ code: error.code, status: error.status ?? 0 });

  return key !== "unknown" ? tr.t(`Settings.errors.${key}`) : error.message;
};

export const copySecretCmd = Command.make(
  "Settings/CopySecret",
  {
    args: Schema.Struct({
      secret: Schema.Redacted(Schema.String),
    }),
  },
  ({ secret }) =>
    Effect.promise(async () => {
      try {
        await globalThis.navigator.clipboard.writeText(Redacted.value(secret));

        return true;
      } catch {
        return false;
      }
    }),
);
